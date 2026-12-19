import assert from "node:assert/strict";
import { test } from "node:test";
import { setupServer } from "msw/node";
import { createServer } from "vite";
import { createFinanceRawHandlers } from "../../src/mocks/finance-raw-handlers.ts";
import { cardSource, bankSource } from "../../../../services/finance/test/fixtures/finance-raw.ts";
test("PDF mock status is metadata only; owner/session attempts and deletion fence reused Raw writes", async (t) => {
  let user = {
    id: crypto.randomUUID(),
    email: "synthetic@example.invalid",
    role: "member",
    approvalStatus: "approved",
  };
  const server = setupServer(
    ...createFinanceRawHandlers(
      () => user,
      (p) => p === "synthetic-account-password",
    ),
  );
  server.listen({ onUnhandledRequest: "error" });
  t.after(() => server.close());
  const call = (path, body) =>
      fetch("http://localhost/api/finance/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          "x-expected-user": user.id,
          "x-finance-request": "1",
          origin: "http://localhost",
          "content-type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    begin = async (purpose, revision) => {
      const response = await call("pdf-password/attempts", {
        attemptId: crypto.randomUUID(),
        purpose,
        expectedRevision: revision,
        accountPassword: "synthetic-account-password",
      });
      assert.equal(response.status, 200);
      return { attemptId: (await response.json()).attemptId, expectedRevision: revision };
    };
  const save = await begin("save", 0),
    secret = "SYNTHETIC_PDF_PASSWORD_WEB";
  const stored = await call("pdf-password/save", { ...save, secret, unlocked: true });
  assert.equal(stored.status, 200);
  assert.equal(JSON.stringify(await stored.json()).includes(secret), false);
  const use = await begin("use", 1);
  assert.equal((await (await call("pdf-password/reveal", use)).json()).secret, secret);
  assert.equal((await call("pdf-password/reveal", use)).status, 409);
  const deletion = await begin("delete", 1);
  assert.equal((await (await call("pdf-password/delete", deletion)).json()).stored, false);
  assert.equal(
    (
      await call("raw/imports", {
        batchId: crypto.randomUUID(),
        document: bankSource(),
        pdfPasswordRevision: 1,
        pdfPasswordAttemptId: use.attemptId,
      })
    ).status,
    409,
  );
  user = { ...user, id: crypto.randomUUID(), role: "admin" };
  assert.equal((await (await call("pdf-password/status")).json()).stored, false);
  assert.equal((await call("pdf-password/reveal", use)).status, 409);
});
test("late reveal never reaches parsing or protected cache after session transition", async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => vite.close());
  const { QueryClient } = await import("@tanstack/react-query"),
    client = new QueryClient();
  t.after(() => client.clear());
  const { importWithPdfPassword } = await vite.ssrLoadModule(
      "/src/features/finance-raw-import/import-with-pdf-password.ts",
    ),
    { clearProtectedQueries, isProtectedQueryKey } = await vite.ssrLoadModule(
      "/src/features/auth/clear-protected-queries.ts",
    ),
    { pdfPasswordKeys } = await vite.ssrLoadModule("/src/entities/finance-pdf-password/queries.ts");
  const owner = crypto.randomUUID(),
    id = crypto.randomUUID(),
    key = pdfPasswordKeys.status(owner, 0);
  assert.equal(isProtectedQueryKey(key), true);
  let release, started;
  const began = new Promise((r) => (started = r)),
    native = globalThis.fetch;
  let rawWrites = 0;
  globalThis.fetch = async (url) => {
    const path = String(url);
    if (path.includes("/status"))
      return new Response(
        JSON.stringify({
          stored: true,
          revision: 1,
          updatedAt: null,
          available: true,
          canUse: true,
          reauthRequired: false,
        }),
        { headers: { "content-type": "application/json" } },
      );
    if (path.includes("/attempts"))
      return new Response(
        JSON.stringify({
          attemptId: id,
          revision: 1,
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          expiresInMs: 600000,
        }),
        { headers: { "content-type": "application/json" } },
      );
    if (path.includes("/reveal")) {
      started();
      return new Promise((r) => (release = r));
    }
    rawWrites++;
    throw Error("No late parsing or writes allowed");
  };
  t.after(() => (globalThis.fetch = native));
  const job = importWithPdfPassword(
    client,
    owner,
    0,
    [new File(["%PDF-synthetic"], "synthetic.pdf")],
    "",
    "",
    true,
    false,
    new AbortController().signal,
  );
  await began;
  clearProtectedQueries(client);
  release(
    new Response(JSON.stringify({ secret: "SYNTHETIC_LATE_SECRET", revision: 1 }), {
      headers: { "content-type": "application/json" },
    }),
  );
  await assert.rejects(job);
  assert.equal(rawWrites, 0);
  assert.equal(client.getQueryData(key), undefined);
  assert.equal(
    JSON.stringify(client.getQueryCache().getAll()).includes("SYNTHETIC_LATE_SECRET"),
    false,
  );
  assert.equal(client.getMutationCache().getAll().length, 0);
});
test("card workers never receive a PDF password", async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => vite.close());
  const { parseRawFile } = await vite.ssrLoadModule(
      "/src/features/finance-raw-import/parse-file.ts",
    ),
    native = globalThis.Worker,
    document = cardSource();
  let received;
  globalThis.Worker = class {
    postMessage(data) {
      received = data.password;
      queueMicrotask(() => this.onmessage({ data: { ok: true, document } }));
    }
    terminate() {}
  };
  t.after(() => (globalThis.Worker = native));
  assert.deepEqual(
    await parseRawFile(
      new File(["PK-synthetic"], "synthetic.xlsx"),
      "SYNTHETIC_UNUSED_PDF_PASSWORD",
      new AbortController().signal,
    ),
    document,
  );
  assert.equal(received, "");
});
