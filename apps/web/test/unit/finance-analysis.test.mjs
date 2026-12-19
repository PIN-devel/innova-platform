import assert from "node:assert/strict";
import { test } from "node:test";
import { setupServer } from "msw/node";
import { createServer } from "vite";
import { createFinanceRawHandlers } from "../../src/mocks/finance-raw-handlers.ts";
import { cardSource } from "../../../../services/finance/test/fixtures/finance-raw.ts";
test("analysis mock reads effective user split with same totals, averages and protected access", async (t) => {
  let user = {
    id: crypto.randomUUID(),
    email: "synthetic@example.invalid",
    role: "member",
    approvalStatus: "approved",
  };
  const server = setupServer(...createFinanceRawHandlers(() => user));
  server.listen({ onUnhandledRequest: "error" });
  t.after(() => server.close());
  const headers = () => ({
      "x-expected-user": user.id,
      "x-finance-request": "1",
      origin: "http://localhost",
      "content-type": "application/json",
    }),
    call = (path, body) =>
      fetch("http://localhost/api/finance/" + path, {
        headers: headers(),
        method: body ? "POST" : "GET",
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
  const raw = await (
    await call("raw/imports", { batchId: crypto.randomUUID(), document: cardSource() })
  ).json();
  await call("business/process", { rawFileId: raw.file.id });
  const initial = await (await call("business/classification")).json(),
    category = crypto.randomUUID();
  let view = await (
    await call("business/classification", {
      operationId: crypto.randomUUID(),
      expectedRevision: 0,
      change: { type: "category-add", id: category, name: "식비" },
    })
  ).json();
  const edit = {
    ...initial.transactions[0].effective,
    allocations: [
      { categoryId: category, amount: "200" },
      { categoryId: "unclassified", amount: "400" },
    ],
  };
  view = await (
    await call("business/classification", {
      operationId: crypto.randomUUID(),
      expectedRevision: view.revision,
      change: { type: "edit", edit },
    })
  ).json();
  const response = await call("business/analysis?month=2026-01"),
    analysis = await response.json();
  assert.equal(analysis.total, "600");
  assert.equal(analysis.stats.transactionCount, 1);
  assert.equal(analysis.categories.find((c) => c.id === category).averagePurchase, "200");
  assert.equal(analysis.categories.find((c) => c.id === category).shareBasisPoints, 3333);
  assert.equal(response.headers.get("cache-control"), "no-store");
  user = { ...user, id: crypto.randomUUID(), role: "admin" };
  assert.equal((await (await call("business/analysis?month=2026-01")).json()).total, null);
});
test("analysis cache key includes month and is removed at session boundary", async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => vite.close());
  const { QueryClient } = await import("@tanstack/react-query"),
    client = new QueryClient();
  t.after(() => client.clear());
  const { analysisKeys } = await vite.ssrLoadModule("/src/entities/finance-analysis/queries.ts"),
    { clearProtectedQueries, isProtectedQueryKey } = await vite.ssrLoadModule(
      "/src/features/auth/clear-protected-queries.ts",
    );
  const owner = crypto.randomUUID(),
    key = analysisKeys.month(owner, 0, "2026-01");
  assert.notDeepEqual(key, analysisKeys.month(owner, 0, "2026-02"));
  assert.equal(isProtectedQueryKey(key), true);
  client.setQueryData(key, { synthetic: true });
  clearProtectedQueries(client);
  assert.equal(client.getQueryData(key), undefined);
});
