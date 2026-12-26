import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { createMemoryRouter } from "react-router";
import { QueryObserver } from "@tanstack/react-query";
import { createServer } from "vite";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { handlers, resetAuthMock } from "../../src/mocks/handlers.ts";

const server = setupServer(...handlers);
const nativeFetch = globalThis.fetch;
const admin = {
  id: "00000000-0000-4000-8000-000000000010",
  email: "admin@example.com",
  role: "admin",
  approvalStatus: "approved",
};
const member = {
  ...admin,
  id: "00000000-0000-4000-8000-000000000011",
  email: "member@example.com",
  role: "member",
  approvalStatus: "pending",
};
const routers = [];
const clients = [];
let vite;
let createAppRoutes;
let createQueryClient;
let authenticate;
let getSessionVersion;
let atlasGraphQuery;
let pendingUsersQuery;
let authKeys;
let safeReturnTo;
const requests = [];

before(async () => {
  server.listen({ onUnhandledRequest: "error" });
  const intercepted = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, "http://localhost");
    requests.push(`${init?.method ?? "GET"} ${url.pathname}`);
    return intercepted(url, init);
  };
  vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  ({ createAppRoutes } = await vite.ssrLoadModule("/src/app/router.tsx"));
  ({ createQueryClient } = await vite.ssrLoadModule("/src/app/query-client.ts"));
  ({ authenticate } = await vite.ssrLoadModule("/src/features/auth/commands.ts"));
  ({ getSessionVersion } = await vite.ssrLoadModule("/src/entities/auth/session-version.ts"));
  ({ atlasGraphQuery } = await vite.ssrLoadModule("/src/entities/atlas/queries.ts"));
  ({ pendingUsersQuery } = await vite.ssrLoadModule("/src/entities/admin-users/queries.ts"));
  ({ authKeys } = await vite.ssrLoadModule("/src/entities/auth/queries.ts"));
  ({ safeReturnTo } = await vite.ssrLoadModule("/src/features/auth/route-session.ts"));
});

after(async () => {
  await vite?.close();
  server.close();
  globalThis.fetch = nativeFetch;
});

beforeEach(() => {
  resetAuthMock([
    { user: admin, password: "password123" },
    { user: member, password: "password123" },
  ]);
  requests.length = 0;
});

afterEach(() => {
  routers.splice(0).forEach((r) => r.dispose());
  clients.splice(0).forEach((c) => c.clear());
  server.resetHandlers();
});

function client() {
  const c = createQueryClient();
  clients.push(c);
  return c;
}

function count(path, method = "GET") {
  return requests.filter((r) => r === `${method} ${path}`).length;
}

async function settled(
  router,
  predicate = (s) => s.initialized && s.navigation.state === "idle" && s.revalidation === "idle",
) {
  if (predicate(router.state)) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error("Router did not settle"));
    }, 4000);
    const unsubscribe = router.subscribe((state) => {
      if (predicate(state)) {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      }
    });
  });
}

async function router(c, path = "/") {
  const r = createMemoryRouter(createAppRoutes(c), { initialEntries: [path] });
  routers.push(r);
  await settled(r);
  return r;
}

async function signIn(c, user = admin) {
  await authenticate(c, "login", { email: user.email, password: "password123" });
}

function form(fields) {
  const f = new FormData();
  Object.entries(fields).forEach(([k, v]) => f.set(k, v));
  return f;
}

test("middleware guards direct entry for every role/approval combination before protected loaders", async () => {
  for (const [user, atlasPath, adminPath] of [
    [null, "/login", "/login"],
    [member, "/approval-pending", "/approval-pending"],
    [{ ...member, approvalStatus: "approved" }, "/atlas", "/atlas"],
    [{ ...admin, approvalStatus: "pending" }, "/approval-pending", "/admin/users"],
    [admin, "/atlas", "/admin/users"],
    [{ ...admin, approvalStatus: "rejected" }, "/signup-rejected", "/signup-rejected"],
  ]) {
    resetAuthMock(user ? [{ user, password: "password123" }] : []);
    const c = client();
    if (user) await signIn(c, user);
    for (const [path, expected] of [
      ["/atlas", atlasPath],
      ["/admin/users", adminPath],
    ]) {
      const before = requests.length;
      const r = await router(c, path);
      assert.equal(
        r.state.location.pathname,
        expected,
        `${user?.role}/${user?.approvalStatus} ${path}`,
      );
      assert.equal(r.state.errors, null);
      if (expected !== path) {
        assert.equal(
          requests
            .slice(before)
            .filter((x) => x.includes("/api/admin/") || x.includes("/api/atlas/")).length,
          0,
        );
      }
    }
  }
});

test("atlas loader/cache avoids duplicate GETs and respects freshness and invalidation", async () => {
  const c = client();
  await signIn(c);
  requests.length = 0;
  const r = await router(c, "/atlas");
  assert.equal(count("/api/auth/me"), 1);
  assert.equal(count("/api/atlas/graph"), 1);
  assert.equal(r.state.loaderData.atlas, null);

  const options = atlasGraphQuery(admin.id, getSessionVersion(c));
  const observer = new QueryObserver(c, { ...options, enabled: false });
  const stop = observer.subscribe(() => {});
  assert.equal(observer.getCurrentResult().isSuccess, true);
  assert.equal(observer.getCurrentResult().data.nodes.length, 28);
  stop();

  await r.navigate("/");
  await r.navigate("/atlas");
  assert.equal(count("/api/atlas/graph"), 1);

  await c.invalidateQueries({ queryKey: options.queryKey, refetchType: "none" });
  await r.revalidate();
  assert.equal(count("/api/atlas/graph"), 2);
});

test("safeReturnTo rejects retired /exam and untrusted URLs in favor of /atlas", () => {
  for (const value of [
    "//evil.test",
    "/\\evil.test",
    "https://evil.test",
    "/login",
    "/signup-rejected",
    "/exam",
    "/%2f%2fevil.test",
    "/motifin/unknown?month=2026-02",
  ]) {
    assert.equal(safeReturnTo(value), "/atlas", value);
  }
  assert.equal(safeReturnTo("/atlas"), "/atlas");
  for (const route of ["import", "review", "spending", "analysis", "schedule", "security"]) {
    const target = `/motifin/${route}?month=2026-02`;
    assert.equal(safeReturnTo(target), target);
  }
});

test("action commits approval before failed refresh; failed POST keeps pending user", async () => {
  const c = client();
  await signIn(c);
  const r = await router(c, "/admin/users");
  server.use(
    http.get("*/api/admin/users/pending", () =>
      HttpResponse.json({ error: { code: "INTERNAL_ERROR", message: "offline" } }, { status: 500 }),
    ),
  );
  await r.navigate("/admin/users", {
    formMethod: "post",
    formData: form({ intent: "approve", id: member.id }),
  });
  assert.equal(count(`/api/admin/users/${member.id}/approve`, "POST"), 1);
  assert.deepEqual(c.getQueryData(pendingUsersQuery(getSessionVersion(c)).queryKey), []);
  assert.equal(r.state.errors, null);
  assert.equal(r.state.actionData.admin.ok, true);
});

test("late protected atlas GET after account transition cannot refill a new session", async () => {
  const c = client();
  await signIn(c);
  const r = await router(c);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  server.use(
    http.get("*/api/atlas/graph", async () => {
      started.resolve();
      await release.promise;
      return HttpResponse.json({ nodes: [], edges: [] });
    }),
  );
  const oldEpoch = getSessionVersion(c);
  const navigation = r.navigate("/atlas");
  await started.promise;
  const { cacheAuthenticatedUser } = await vite.ssrLoadModule(
    "/src/features/auth/clear-protected-queries.ts",
  );
  cacheAuthenticatedUser(c, { ...member, approvalStatus: "approved" });
  release.resolve();
  await navigation;
  assert.equal(c.getQueryData(atlasGraphQuery(admin.id, oldEpoch).queryKey), undefined);
  assert.equal(c.getQueryData(authKeys.me).id, member.id);
});
