import assert from "node:assert/strict";
import { test } from "node:test";
import { setupServer } from "msw/node";
import { createServer } from "vite";
import { createFinanceRawHandlers } from "../../src/mocks/finance-raw-handlers.ts";
import { bankSource, cardSource } from "../../../../services/finance/test/fixtures/finance-raw.ts";
test("reverse-printed same-second bank rows keep the same balances through mock import, processing and review", async (t) => {
  const user = {
    id: crypto.randomUUID(),
    email: "synthetic@example.invalid",
    role: "member",
    approvalStatus: "approved",
  };
  const server = setupServer(...createFinanceRawHandlers(() => user));
  server.listen({ onUnhandledRequest: "error" });
  t.after(() => server.close());
  const headers = {
    "x-expected-user": user.id,
    "x-finance-request": "1",
    origin: "http://localhost",
    "content-type": "application/json",
  };
  const call = (path, body) =>
    fetch("http://localhost/api/finance/" + path, {
      headers,
      method: body ? "POST" : "GET",
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const document = bankSource({ reverse: true });
  for (const row of document.rows) row.cells[0].value = "2026.01.10 09:00:00";
  const raw = await (await call("raw/imports", { batchId: crypto.randomUUID(), document })).json();
  const processed = await (await call("business/process", { rawFileId: raw.file.id })).json();
  assert.equal(processed.document.state, "accepted");
  const view = await (await call("business/review?month=2026-01")).json();
  assert.equal(view.current.bank.state, "reported-month");
  assert.equal(view.current.bank.opening, "1000");
  assert.equal(view.current.bank.closing, "2500");
  assert.equal(view.current.bank.change, "1500");
});
test("monthly review mock shares exact bank/card aggregation and owner boundaries", async (t) => {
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
  for (const document of [bankSource(), cardSource()]) {
    const raw = await (
      await call("raw/imports", { batchId: crypto.randomUUID(), document })
    ).json();
    await call("business/process", { rawFileId: raw.file.id });
  }
  const response = await call("business/review?month=2026-01"),
    view = await response.json();
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(view.current.bank.closing, "2500");
  assert.equal(view.current.card.observedTotal, "600");
  assert.equal(view.current.card.coverage, "unknown");
  assert.equal(view.bankEvidence.length, 3);
  assert.equal((await call("business/review?month=2026-13")).status, 400);
  user = { ...user, id: crypto.randomUUID(), role: "admin" };
  assert.equal(
    (await (await call("business/review?month=2026-01")).json()).sourceDocumentIds.length,
    0,
  );
});
test("review query includes month/actor and a late result cannot enter the next session", async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => vite.close());
  const { QueryClient } = await import("@tanstack/react-query"),
    client = new QueryClient();
  t.after(() => client.clear());
  const { reviewKeys, reviewQuery } = await vite.ssrLoadModule(
      "/src/entities/finance-review/queries.ts",
    ),
    { clearProtectedQueries, isProtectedQueryKey } = await vite.ssrLoadModule(
      "/src/features/auth/clear-protected-queries.ts",
    );
  const owner = crypto.randomUUID(),
    first = reviewQuery(client, owner, 0, "2026-01"),
    second = reviewQuery(client, owner, 0, "2026-02");
  assert.notDeepEqual(first.queryKey, second.queryKey);
  assert.equal(isProtectedQueryKey(first.queryKey), true);
  let release;
  const native = globalThis.fetch;
  globalThis.fetch = () => new Promise((r) => (release = r));
  t.after(() => (globalThis.fetch = native));
  const loading = client.query(first).catch((e) => e);
  clearProtectedQueries(client);
  release(new Response("{}", { headers: { "content-type": "application/json" } }));
  await loading;
  assert.equal(client.getQueryData(reviewKeys.month(owner, 0, "2026-01")), undefined);
});
