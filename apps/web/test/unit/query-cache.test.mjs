import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { createServer } from "vite";
import { handlers, resetAuthMock } from "../../src/mocks/handlers.ts";

const server = setupServer(...handlers);
const nativeFetch = globalThis.fetch;
const clients = [];
const requests = { atlas: 0, admin: 0 };
let vite;
let atlasKeys;
let atlasGraphQuery;
let addCustomAtlasNodeCommand;
let saveAtlasNodeCommand;
let adminUserKeys;
let pendingUsersQuery;
let invalidatePendingUsers;
let approveUser;
let rejectUser;
let authKeys;
let currentUserQuery;
let login;
let logout;
let cacheAuthenticatedUser;
let clearProtectedQueries;
let clearSessionCache;
let createQueryClient;
let decideUser;
let getSessionVersion;

const adminA = {
  id: "00000000-0000-4000-8000-000000000010",
  email: "admin-a@example.com",
  approvalStatus: "approved",
  role: "admin",
};
const adminB = {
  id: "00000000-0000-4000-8000-000000000011",
  email: "admin-b@example.com",
  approvalStatus: "approved",
  role: "admin",
};
const memberA = {
  id: "00000000-0000-4000-8000-000000000012",
  email: "member-a@example.com",
  approvalStatus: "pending",
  role: "member",
};
const memberB = {
  id: "00000000-0000-4000-8000-000000000013",
  email: "member-b@example.com",
  approvalStatus: "pending",
  role: "member",
};

before(async () => {
  server.listen({ onUnhandledRequest: "error" });
  const interceptedFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, "http://localhost");
    const method = init?.method ?? "GET";
    if (method === "GET" && url.pathname === "/api/atlas/graph") requests.atlas++;
    if (method === "GET" && url.pathname === "/api/admin/users/pending") requests.admin++;
    return interceptedFetch(url.toString(), init);
  };
  vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  ({ atlasKeys, atlasGraphQuery } = await vite.ssrLoadModule("/src/entities/atlas/queries.ts"));
  ({ addCustomAtlasNodeCommand, saveAtlasNodeCommand } = await vite.ssrLoadModule(
    "/src/features/atlas/commands.ts",
  ));
  ({ adminUserKeys, pendingUsersQuery } = await vite.ssrLoadModule(
    "/src/entities/admin-users/queries.ts",
  ));
  ({ approveUser, rejectUser } = await vite.ssrLoadModule("/src/entities/admin-users/api.ts"));
  invalidatePendingUsers = (client) => client.invalidateQueries({ queryKey: adminUserKeys.all });
  ({ authKeys, currentUserQuery } = await vite.ssrLoadModule("/src/entities/auth/queries.ts"));
  ({ login, logout } = await vite.ssrLoadModule("/src/entities/auth/api.ts"));
  ({ cacheAuthenticatedUser, clearProtectedQueries, clearSessionCache } = await vite.ssrLoadModule(
    "/src/features/auth/clear-protected-queries.ts",
  ));
  const appQueries = await vite.ssrLoadModule("/src/app/query-client.ts");
  createQueryClient = appQueries.createQueryClient;
  ({ decideUser } = await vite.ssrLoadModule("/src/features/admin-users/commands.ts"));
  ({ getSessionVersion } = await vite.ssrLoadModule("/src/entities/auth/session-version.ts"));
});

after(async () => {
  await vite?.close();
  server.close();
  globalThis.fetch = nativeFetch;
});

beforeEach(() => {
  resetAuthMock([
    { user: adminA, password: "password123" },
    { user: adminB, password: "password123" },
    { user: memberA, password: "password123" },
    { user: memberB, password: "password123" },
  ]);
  requests.atlas = 0;
  requests.admin = 0;
});

afterEach(() => {
  for (const client of clients.splice(0)) client.clear();
  server.resetHandlers();
});

function makeClient() {
  const client = createQueryClient();
  clients.push(client);
  return client;
}

test("auth revalidation clears protected atlas and admin data on expiry, account change, and permission change", async () => {
  for (const next of [
    null,
    adminB,
    { ...adminA, role: "member" },
    { ...adminA, approvalStatus: "rejected" },
  ]) {
    const client = makeClient();
    cacheAuthenticatedUser(client, adminA);
    const epoch = getSessionVersion(client);
    client.setQueryData(adminUserKeys.pending(epoch), [memberA]);
    client.setQueryData(atlasKeys.graph(adminA.id, epoch), { nodes: [], edges: [] });
    server.use(
      http.get("*/api/auth/me", () =>
        next
          ? HttpResponse.json({ user: next })
          : HttpResponse.json(
              { error: { code: "UNAUTHORIZED", message: "Expired" } },
              { status: 401 },
            ),
      ),
    );
    await client.fetchQuery(currentUserQuery());
    assert.equal(client.getQueryData(adminUserKeys.pending(epoch)), undefined);
    assert.equal(client.getQueryData(atlasKeys.graph(adminA.id, epoch)), undefined);
  }
});

test("unchanged auth revalidation preserves fresh atlas graph data", async () => {
  const client = makeClient();
  cacheAuthenticatedUser(client, await login({ email: adminA.email, password: "password123" }));
  const epoch = getSessionVersion(client);
  const graph = await client.fetchQuery(atlasGraphQuery(adminA.id, epoch));
  await client.fetchQuery(currentUserQuery());
  assert.deepEqual(client.getQueryData(atlasKeys.graph(adminA.id, epoch)), graph);
  await client.fetchQuery(atlasGraphQuery(adminA.id, epoch));
  assert.equal(requests.atlas, 1);
});

test("atlas commands patch cache on success and discard late responses after logout", async () => {
  const client = makeClient();
  cacheAuthenticatedUser(client, await login({ email: adminA.email, password: "password123" }));
  const epoch = getSessionVersion(client);
  const graph = await client.fetchQuery(atlasGraphQuery(adminA.id, epoch));
  assert.equal(graph.nodes.length, 28);

  const created = await addCustomAtlasNodeCommand(
    client,
    adminA.id,
    epoch,
    {
      parentTopicId: "l2-code-module-design",
      title: "DDD Aggregate",
      keywords: ["루트"],
      decisionBoundary: "일관성 경계를 어디까지 묶을 것인가?",
      tags: ["tradeoff"],
      theorySummary: null,
      references: [],
    },
    new AbortController().signal,
  );
  assert.equal(client.getQueryData(atlasKeys.graph(adminA.id, epoch)).nodes.length, 29);

  await saveAtlasNodeCommand(
    client,
    adminA.id,
    epoch,
    created.node.id,
    {
      theorySummary: "합성 요약",
      theorySource: "manual",
      status: "theory_ready",
      expectedRevision: 1,
    },
    new AbortController().signal,
  );
  const updatedNode = client
    .getQueryData(atlasKeys.graph(adminA.id, epoch))
    .nodes.find((n) => n.id === created.node.id);
  assert.equal(updatedNode.status, "theory_ready");
  assert.equal(updatedNode.revision, 2);

  // Late response after session clear is discarded
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  server.use(
    http.put("*/api/atlas/nodes/:nodeId", async () => {
      started.resolve();
      await release.promise;
      return HttpResponse.json({ ...updatedNode, revision: 3 });
    }),
  );
  const pending = saveAtlasNodeCommand(
    client,
    adminA.id,
    epoch,
    created.node.id,
    { theorySummary: "late", expectedRevision: 2 },
    new AbortController().signal,
  ).then(
    () => "saved",
    () => "cancelled",
  );
  await started.promise;
  clearSessionCache(client);
  release.resolve();
  assert.equal(await pending, "cancelled");
  assert.equal(client.getQueryData(atlasKeys.graph(adminA.id, epoch)), undefined);
});

test("logout, session invalidation, and login as another user discard protected cache", async () => {
  const client = makeClient();
  cacheAuthenticatedUser(client, await login({ email: adminA.email, password: "password123" }));
  const epochA = getSessionVersion(client);
  await client.fetchQuery(atlasGraphQuery(adminA.id, epochA));
  client.setQueryData(adminUserKeys.pending(epochA), [{ id: memberA.id, email: memberA.email }]);

  cacheAuthenticatedUser(client, await login({ email: adminB.email, password: "password123" }));
  assert.equal(client.getQueryData(atlasKeys.graph(adminA.id, epochA)), undefined);
  assert.equal(client.getQueryData(adminUserKeys.pending(epochA)), undefined);

  clearProtectedQueries(client);
  await logout();
  clearSessionCache(client);
  assert.equal(client.getQueryData(authKeys.me), null);
});

test("admin list remains immediately stale and approval/rejection updates cache", async () => {
  await login({ email: adminA.email, password: "password123" });
  const client = makeClient();
  const epoch = getSessionVersion(client);
  const first = await client.fetchQuery(pendingUsersQuery(epoch));
  assert.equal(first.length, 2);
  await approveUser(memberA.id);
  await invalidatePendingUsers(client);
  const second = await client.fetchQuery(pendingUsersQuery(epoch));
  assert.equal(second.length, 1);
  await decideUser(client, "reject", memberB.id);
  await rejectUser(memberB.id).catch(() => {});
  assert.equal(client.getQueryData(adminUserKeys.pending(epoch)).length, 0);
});
