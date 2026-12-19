import assert from "node:assert/strict";
import { test } from "node:test";
import { setupServer } from "msw/node";
import { createServer } from "vite";
import { createFinanceRawHandlers } from "../../src/mocks/finance-raw-handlers.ts";
test("schedule mocks handle recurrence, exact month-end dates, revision conflict and actor isolation", async (t) => {
  let user = {
    id: crypto.randomUUID(),
    email: "synthetic@example.invalid",
    role: "member",
    approvalStatus: "approved",
  };
  const server = setupServer(...createFinanceRawHandlers(() => user));
  server.listen({ onUnhandledRequest: "error" });
  t.after(() => server.close());
  const call = (month, body) =>
    fetch("http://localhost/api/finance/business/schedule?month=" + month, {
      headers: {
        "x-expected-user": user.id,
        "x-finance-request": "1",
        origin: "http://localhost",
        "content-type": "application/json",
      },
      method: body ? "POST" : "GET",
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const id = crypto.randomUUID(),
    terms = {
      fromMonth: "2026-01",
      active: true,
      title: "합성 반복비",
      day: 31,
      amount: null,
      direction: "expense",
      method: "bank",
      certainty: "estimate",
      repeat: "monthly",
      note: "",
    },
    command = {
      operationId: crypto.randomUUID(),
      expectedRevision: 0,
      change: { type: "plan", id, terms },
    };
  const saved = await (await call("2026-02", command)).json();
  assert.equal(saved.occurrences[0].date, "2026-02-28");
  assert.equal(saved.summary.bankOut, null);
  assert.equal((await (await call("2026-02", command)).json()).revision, 1);
  assert.equal(
    (await call("2026-02", { ...command, operationId: crypto.randomUUID() })).status,
    409,
  );
  user = { ...user, id: crypto.randomUUID(), role: "admin" };
  assert.equal((await (await call("2026-02")).json()).plans.length, 0);
  user = { ...user, approvalStatus: "pending" };
  assert.equal((await call("2026-02")).status, 403);
});
test("schedule writes keep committed cache on readback failure and protect new-session cache", async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => vite.close());
  const { QueryClient } = await import("@tanstack/react-query"),
    client = new QueryClient();
  t.after(() => client.clear());
  const { saveSchedule } = await vite.ssrLoadModule(
      "/src/features/finance-schedule/save-schedule.ts",
    ),
    { scheduleKeys } = await vite.ssrLoadModule("/src/entities/finance-schedule/queries.ts"),
    { clearProtectedQueries, isProtectedQueryKey } = await vite.ssrLoadModule(
      "/src/features/auth/clear-protected-queries.ts",
    );
  const owner = crypto.randomUUID(),
    key = scheduleKeys.month(owner, 0, "2026-01"),
    view = {
      revision: 1,
      computedAt: "2026-10-27T00:00:00Z",
      month: "2026-01",
      plans: [],
      occurrences: [],
      bills: [],
      evidence: [],
      summary: { bankIncome: "0", bankOut: "0", cardUse: "0", unknownCount: 0, pointsExcluded: 0 },
      findings: [],
    },
    command = {
      operationId: crypto.randomUUID(),
      expectedRevision: 0,
      change: {
        type: "plan",
        id: crypto.randomUUID(),
        terms: {
          fromMonth: "2026-01",
          active: true,
          title: "합성",
          day: 1,
          amount: null,
          direction: "expense",
          method: "bank",
          certainty: "estimate",
          repeat: "monthly",
          note: "",
        },
      },
    };
  const native = globalThis.fetch;
  t.after(() => (globalThis.fetch = native));
  let calls = 0;
  globalThis.fetch = async () => {
    if (calls++) throw Error("synthetic readback failure");
    return new Response(JSON.stringify(view), { headers: { "content-type": "application/json" } });
  };
  assert.deepEqual(
    await saveSchedule(client, owner, 0, "2026-01", command, new AbortController().signal),
    { revision: 1, verified: false },
  );
  assert.equal(client.getQueryData(key).revision, 1);
  assert.equal(isProtectedQueryKey(key), true);
  let release, started;
  const began = new Promise((r) => (started = r));
  globalThis.fetch = () => {
    started();
    return new Promise((r) => (release = r));
  };
  const pending = saveSchedule(client, owner, 0, "2026-01", command, new AbortController().signal);
  await began;
  clearProtectedQueries(client);
  release(new Response(JSON.stringify(view), { headers: { "content-type": "application/json" } }));
  await assert.rejects(pending);
  assert.equal(client.getQueryData(key), undefined);
});
