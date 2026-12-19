import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID, createHash } from "node:crypto";
import { createPgliteDatabase } from "./fixtures/pglite.js";
import { createPdfPasswordCipher } from "../src/finance-pdf-crypto.js";
import {
  createPdfPasswordRepository,
  type PdfSecretContext,
} from "../src/db/finance-pdf-password.js";
import { createFinanceRawRepository } from "../src/db/finance-raw.js";
import { createRawCipher } from "../src/finance-raw-crypto.js";
import { buildApp } from "../src/app.js";
import { AppError, createApplicationLogger } from "@innova/auth-kit";
import { createUserLookup, type UserLookup } from "../src/db/users.js";
import { bankSource } from "./fixtures/finance-raw.js";
const keys = JSON.stringify({ v1: "cd".repeat(32), v2: "ef".repeat(32) }),
  secret = "SYNTHETIC_PDF_PASSWORD_63";
async function fixture() {
  const { pg, db } = await createPgliteDatabase(),
    owner = randomUUID(),
    other = randomUUID(),
    admin = randomUUID();
  let now = new Date();
  const clock = () => now,
    cipher = createPdfPasswordCipher(keys, "v1"),
    repo = createPdfPasswordRepository(db, cipher, clock),
    raw = createFinanceRawRepository(db, createRawCipher("ab".repeat(32))),
    context = (id = owner): PdfSecretContext => ({
      owner: id,
      sessionHash: createHash("sha256").update(id).digest("hex"),
      authTime: Math.floor(now.getTime() / 1000),
    }),
    begin = async (purpose: "save" | "use" | "delete" | "rotate", revision: number, id = owner) => {
      const ctx = context(id),
        a = await repo.begin(
          ctx,
          { attemptId: randomUUID(), purpose, expectedRevision: revision },
          async () => {
            throw Error("Recent signed authentication must not prompt twice");
          },
        );
      return { ctx, input: { attemptId: a.attemptId, expectedRevision: a.revision } };
    };
  return {
    pg,
    db,
    owner,
    other,
    admin,
    clock,
    repo,
    raw,
    cipher,
    context,
    begin,
    advance: (ms = 301000) => {
      now = new Date(now.getTime() + ms);
    },
  };
}
test("PDF cipher verifies owner/id/revision, key/tag/version/nonce and supports old-key reads", () => {
  const c = createPdfPasswordCipher(keys, "v1"),
    id = randomUUID(),
    sealed = c.seal("owner", id, 1, secret);
  assert.equal(c.open("owner", id, 1, sealed.payload, sealed.keyVersion, sealed.nonce), secret);
  for (const [owner, ref, revision] of [
    ["other", id, 1],
    ["owner", randomUUID(), 1],
    ["owner", id, 2],
  ] as const)
    assert.throws(() => c.open(owner, ref, revision, sealed.payload, "v1", sealed.nonce));
  const tampered = JSON.parse(sealed.payload);
  tampered.tag = "0".repeat(32);
  assert.throws(() => c.open("owner", id, 1, JSON.stringify(tampered), "v1", sealed.nonce));
  const upgraded = createPdfPasswordCipher(keys, "v2");
  assert.equal(upgraded.open("owner", id, 1, sealed.payload, "v1", sealed.nonce), secret);
  assert.throws(() =>
    createPdfPasswordCipher(JSON.stringify({ v2: "ef".repeat(32) }), "v2").open(
      "owner",
      id,
      1,
      sealed.payload,
      "v1",
      sealed.nonce,
    ),
  );
  assert.throws(() => c.open("owner", id, 1, sealed.payload, "unknown", sealed.nonce));
  assert.throws(() => createPdfPasswordCipher("invalid", "v1"));
});
test("PDF state is encrypted; status never reveals and a short owner/session attempt returns secret only once", async (t) => {
  const f = await fixture();
  t.after(() => f.pg.close());
  const save = await f.begin("save", 0);
  const stored = await f.repo.save(save.ctx, save.input, secret);
  assert.equal(stored.stored, true);
  assert.equal(stored.revision, 1);
  assert.equal(JSON.stringify(stored).includes(secret), false);
  assert.equal((await f.repo.save(save.ctx, save.input, secret)).revision, 1);
  await assert.rejects(f.repo.save(save.ctx, save.input, secret + "changed"));
  const use = await f.begin("use", 1);
  assert.equal((await f.repo.reveal(use.ctx, use.input)).secret, secret);
  await assert.rejects(f.repo.reveal(use.ctx, use.input));
  const rows = await f.pg.query("select * from finance_pdf_secrets");
  assert.equal(JSON.stringify(rows).includes(secret), false);
  assert.equal((await f.repo.status(f.context(f.other))).stored, false);
  const another = await f.begin("use", 1);
  await assert.rejects(
    f.repo.reveal({ ...another.ctx, sessionHash: "different-session" }, another.input),
  );
  await assert.rejects(f.repo.reveal(f.context(f.admin), another.input));
});
test("delete serializes with reveal, stays idempotent and stale/expired PDF leases cannot write Raw", async (t) => {
  const f = await fixture();
  t.after(() => f.pg.close());
  const save = await f.begin("save", 0);
  await f.repo.save(save.ctx, save.input, secret);
  const use = await f.begin("use", 1);
  await f.repo.reveal(use.ctx, use.input);
  const input = {
    batchId: randomUUID(),
    document: bankSource(),
    pdfPasswordRevision: 1,
    pdfPasswordAttemptId: use.input.attemptId,
  };
  const saved = await f.raw.import(f.owner, input, { sessionHash: use.ctx.sessionHash });
  assert.equal(saved.duplicate, false);
  await assert.rejects(
    f.raw.import(
      f.owner,
      { ...input, batchId: randomUUID() },
      { sessionHash: "different-session" },
    ),
  );
  const deletion = await f.begin("delete", 1);
  const deleted = await f.repo.remove(deletion.ctx, deletion.input);
  assert.equal(deleted.stored, false);
  assert.equal((await f.repo.remove(deletion.ctx, deletion.input)).stored, false);
  await assert.rejects(f.raw.import(f.owner, input, { sessionHash: use.ctx.sessionHash }));
  assert.equal(
    (await f.raw.import(f.owner, { batchId: randomUUID(), document: input.document })).duplicate,
    true,
  );
  f.advance();
  const again = await f.begin("save", 2);
  await f.repo.save(again.ctx, again.input, secret);
  const late = await f.begin("use", 3);
  await f.repo.reveal(late.ctx, late.input);
  await f.pg.query(
    "update finance_pdf_secret_attempts set expires_at=now()-interval '1 minute' where owner_id=$1 and id=$2",
    [f.owner, late.input.attemptId],
  );
  await assert.rejects(
    f.raw.import(
      f.owner,
      {
        batchId: randomUUID(),
        document: bankSource(),
        pdfPasswordRevision: 3,
        pdfPasswordAttemptId: late.input.attemptId,
      },
      { sessionHash: late.ctx.sessionHash },
    ),
  );
});
test("PDF attempts rate-limit across parallel calls and stale authentication requires account verification", async (t) => {
  const f = await fixture();
  t.after(() => f.pg.close());
  const c = { ...f.context(), authTime: undefined };
  const outcomes = await Promise.allSettled(
    Array.from({ length: 8 }, () =>
      f.repo.begin(
        c,
        {
          attemptId: randomUUID(),
          purpose: "save",
          expectedRevision: 0,
          accountPassword: "synthetic-wrong",
        },
        async () => false,
      ),
    ),
  );
  assert.equal(outcomes.filter((x) => x.status === "fulfilled").length, 0);
  const [row] = (
    await f.pg.query<{ rate_count: number }>(
      "select rate_count from finance_pdf_secrets where owner_id=$1",
      [f.owner],
    )
  ).rows;
  assert.equal(row!.rate_count, 5);
  assert.ok(outcomes.some((x) => x.status === "rejected" && x.reason.statusCode === 429));
  f.advance();
  let checked = false;
  const a = await f.repo.begin(
    c,
    {
      attemptId: randomUUID(),
      purpose: "save",
      expectedRevision: 0,
      accountPassword: "synthetic-correct",
    },
    async (p) => {
      checked = p === "synthetic-correct";
      return checked;
    },
  );
  assert.equal(checked, true);
  assert.equal(a.revision, 0);
});
test("rotation authenticates old data and nonce reservations prevent reuse across owners; missing key permits deletion", async (t) => {
  const f = await fixture();
  t.after(() => f.pg.close());
  const save = await f.begin("save", 0);
  await f.repo.save(save.ctx, save.input, secret);
  const newer = createPdfPasswordRepository(f.db, createPdfPasswordCipher(keys, "v2"), f.clock),
    start = await newer.begin(
      f.context(),
      { attemptId: randomUUID(), purpose: "rotate", expectedRevision: 1 },
      async () => false,
    ),
    input = { attemptId: start.attemptId, expectedRevision: 1 };
  assert.equal((await newer.rotate(f.context(), input)).revision, 2);
  const [row] = (
    await f.pg.query<{ key_version: string }>(
      "select key_version from finance_pdf_secrets where owner_id=$1",
      [f.owner],
    )
  ).rows;
  assert.equal(row!.key_version, "v2");
  const [nonces] = (
    await f.pg.query<{ count: number }>(
      "select count(*)::int as count from finance_pdf_secret_nonces",
    )
  ).rows;
  assert.equal(nonces!.count, 2);
  const missing = createPdfPasswordRepository(f.db, undefined, f.clock);
  assert.equal((await missing.status(f.context())).stored, true);
  assert.equal((await missing.status(f.context())).available, false);
  const deletion = await missing.begin(
    f.context(),
    { attemptId: randomUUID(), purpose: "delete", expectedRevision: 2 },
    async () => false,
  );
  await missing.remove(f.context(), { attemptId: deletion.attemptId, expectedRevision: 2 });
  assert.equal((await missing.status(f.context())).stored, false);
  await f.pg.query("delete from finance_pdf_secrets where owner_id=$1", [f.owner]);
  assert.equal((await f.pg.query("select * from finance_pdf_secret_attempts")).rows.length, 0);
  assert.equal((await f.pg.query("select * from finance_pdf_secret_nonces")).rows.length, 2);
});
test("nonce collision retries never overwrite an earlier credential or consume a failed save", async (t) => {
  const f = await fixture();
  t.after(() => f.pg.close());
  const fixed = createPdfPasswordRepository(
    f.db,
    createPdfPasswordCipher(keys, "v1", () => Buffer.alloc(12)),
    f.clock,
  );
  for (const id of [f.owner, f.other]) {
    const c = f.context(id),
      a = await fixed.begin(
        c,
        { attemptId: randomUUID(), purpose: "save", expectedRevision: 0 },
        async () => false,
      ),
      input = { attemptId: a.attemptId, expectedRevision: 0 };
    if (id === f.owner) await fixed.save(c, input, secret);
    else {
      await assert.rejects(fixed.save(c, input, secret));
      assert.equal((await fixed.status(c)).revision, 0);
      assert.equal((await f.repo.save(c, input, secret)).revision, 1);
    }
  }
});
test("tampered ciphertext fails closed without deleting it", async (t) => {
  const f = await fixture();
  t.after(() => f.pg.close());
  const save = await f.begin("save", 0);
  await f.repo.save(save.ctx, save.input, secret);
  const [row] = (
    await f.pg.query<{ payload_ciphertext: string }>(
      "select payload_ciphertext from finance_pdf_secrets where owner_id=$1",
      [f.owner],
    )
  ).rows;
  const changed = JSON.parse(row!.payload_ciphertext);
  changed.tag = "f".repeat(32);
  const payload = JSON.stringify(changed);
  await f.pg.query("update finance_pdf_secrets set payload_ciphertext=$1 where owner_id=$2", [
    payload,
    f.owner,
  ]);
  const use = await f.begin("use", 1);
  await assert.rejects(f.repo.reveal(use.ctx, use.input));
  assert.equal(
    (
      await f.pg.query<{ payload_ciphertext: string }>(
        "select payload_ciphertext from finance_pdf_secrets where owner_id=$1",
        [f.owner],
      )
    ).rows[0]!.payload_ciphertext,
    payload,
  );
});
test("PDF API requires approved owner, actor, origin and account reauthentication; logs/GET/errors never expose secret", async (t) => {
  const f = await fixture();
  t.after(() => f.pg.close());
  const accountPassword = "SYNTHETIC_ACCOUNT_PASSWORD_63";
  let approved = true;
  const users: UserLookup = {
    findById: async (id: string) => ({
      id,
      email: "synthetic@example.invalid",
      role: id === f.admin ? "admin" : "member",
      approvalStatus: approved ? "approved" : "pending",
    }),
    verifyPassword: async (_id: string, password: string) => password === accountPassword,
  };
  let logs = "";
  const logger = createApplicationLogger({
      destination: {
        write: (s: string) => {
          logs += s;
        },
      },
    }),
    app = buildApp({
      logger,
      userLookup: users,
      financeRawRepository: f.raw,
      financePdfPasswordRepository: f.repo,
      jwtSecret: "synthetic-only-secret-thirty-two-characters",
    });
  t.after(() => app.close());
  await app.ready();
  const token = app.jwt.sign({ sub: f.owner }),
    headers = {
      cookie: "innova_auth=" + token,
      "x-expected-user": f.owner,
      "x-finance-request": "1",
      origin: "http://localhost:5174",
    },
    prefix = "/api/finance/pdf-password";
  assert.equal((await app.inject({ url: prefix + "/status" })).statusCode, 401);
  const status = await app.inject({ url: prefix + "/status", headers });
  assert.equal(status.headers["cache-control"], "no-store");
  assert.equal(status.json().reauthRequired, true);
  const attempt = await app.inject({
    method: "POST",
    url: prefix + "/attempts",
    headers,
    payload: { attemptId: randomUUID(), purpose: "save", expectedRevision: 0, accountPassword },
  });
  assert.equal(attempt.statusCode, 200, attempt.body);
  const save = await app.inject({
    method: "POST",
    url: prefix + "/save",
    headers,
    payload: { attemptId: attempt.json().attemptId, expectedRevision: 0, secret, unlocked: true },
  });
  assert.equal(save.statusCode, 200, save.body);
  assert.equal(save.body.includes(secret), false);
  assert.equal((await app.inject({ url: prefix + "/reveal", headers })).statusCode, 404);
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: prefix + "/save",
        headers,
        payload: { secret, owner: f.other },
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await app.inject({
        url: prefix + "/status",
        headers: { ...headers, "x-expected-user": f.other },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: prefix + "/attempts",
        headers: { ...headers, origin: "https://evil.invalid" },
        payload: {},
      })
    ).statusCode,
    403,
  );
  const adminToken = app.jwt.sign({ sub: f.admin }),
    adminStatus = await app.inject({
      url: prefix + "/status",
      headers: { ...headers, cookie: "innova_auth=" + adminToken, "x-expected-user": f.admin },
    });
  assert.equal(adminStatus.json().stored, false);
  approved = false;
  assert.equal((await app.inject({ url: prefix + "/status", headers })).statusCode, 403);
  assert.equal(logs.includes(secret), false);
  assert.equal(logs.includes(accountPassword), false);
  assert.equal(logs.includes(keys), false);
});

test("using a recent attempt does not slide the five-minute reauthentication window", async (t) => {
  const f = await fixture();
  t.after(() => f.pg.close());
  const ctx = { ...f.context(), authTime: undefined },
    saved = await f.repo.begin(
      ctx,
      {
        attemptId: randomUUID(),
        purpose: "save",
        expectedRevision: 0,
        accountPassword: "synthetic-account",
      },
      async () => true,
    );
  await f.repo.save(ctx, { attemptId: saved.attemptId, expectedRevision: 0 }, secret);
  f.advance(240000);
  const use = await f.repo.begin(
    ctx,
    { attemptId: randomUUID(), purpose: "use", expectedRevision: 1 },
    async () => {
      throw Error("Fresh attempt should use the original authentication time");
    },
  );
  f.advance(61000);
  await assert.rejects(f.repo.reveal(ctx, { attemptId: use.attemptId, expectedRevision: 1 }));
  await assert.rejects(
    f.repo.begin(
      ctx,
      { attemptId: randomUUID(), purpose: "save", expectedRevision: 1 },
      async () => true,
    ),
  );
  assert.equal((await f.repo.status(ctx)).reauthRequired, true);
});

test("Auth verification failures return 503 without committing rate count or unauthenticated attempts", async (t) => {
  const f = await fixture();
  t.after(() => f.pg.close());
  let mode: "500" | "403" | "network" | "401" | "200" = "500";
  let resetCount = 0;
  const lookup = createUserLookup({
    authServiceUrl: "https://auth.example.invalid",
    signSessionToken: (id) => `session-${id}`,
    enableIamAuth: true,
    idTokenProvider: Object.assign(async () => "id-token-1", {
      reset: () => {
        resetCount += 1;
      },
    }),
    fetchImpl: async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/api/auth/me") {
        return new Response(
          JSON.stringify({
            user: {
              id: f.owner,
              email: "synthetic@example.invalid",
              role: "member",
              approvalStatus: "approved",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (mode === "network") throw new Error("ECONNREFUSED");
      if (mode === "500") return new Response("unavailable", { status: 500 });
      if (mode === "403") return new Response("forbidden", { status: 403 });
      if (mode === "401") return new Response("invalid", { status: 401 });
      return new Response(
        JSON.stringify({
          user: {
            id: f.owner,
            email: "synthetic@example.invalid",
            role: "member",
            approvalStatus: "approved",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  await assert.rejects(
    () => lookup.verifyPassword!(f.owner, "pw"),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 503 && err.code === "INTERNAL_ERROR",
  );
  mode = "403";
  await assert.rejects(
    () => lookup.verifyPassword!(f.owner, "pw"),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 503 && err.code === "INTERNAL_ERROR",
  );
  assert.equal(resetCount, 1);
  mode = "network";
  await assert.rejects(
    () => lookup.verifyPassword!(f.owner, "pw"),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 503 && err.code === "INTERNAL_ERROR",
  );
  mode = "401";
  assert.equal(await lookup.verifyPassword!(f.owner, "pw"), false);
  mode = "200";
  assert.equal(await lookup.verifyPassword!(f.owner, "pw"), true);

  // Route + repository: non-AppError and 503 AppError must return 503 and leave DB untouched
  let routeVerifyMode: "503" | "throw-raw" | "false" = "503";
  const users: UserLookup = {
    findById: async (id) => ({
      id,
      email: "synthetic@example.invalid",
      role: "member",
      approvalStatus: "approved",
    }),
    verifyPassword: async () => {
      if (routeVerifyMode === "503")
        throw new AppError(503, "INTERNAL_ERROR", "Password verification unavailable");
      if (routeVerifyMode === "throw-raw") throw new Error("unexpected transport failure");
      return false;
    },
  };
  const app = buildApp({
    logger: false,
    userLookup: users,
    financeRawRepository: f.raw,
    financePdfPasswordRepository: f.repo,
    jwtSecret: "synthetic-only-secret-thirty-two-characters",
  });
  t.after(() => app.close());
  await app.ready();
  const token = app.jwt.sign({ sub: f.owner }),
    headers = {
      cookie: "innova_auth=" + token,
      "x-expected-user": f.owner,
      "x-finance-request": "1",
      origin: "http://localhost:5174",
    };
  const res503 = await app.inject({
    method: "POST",
    url: "/api/finance/pdf-password/attempts",
    headers,
    payload: {
      attemptId: randomUUID(),
      purpose: "save",
      expectedRevision: 0,
      accountPassword: "pw",
    },
  });
  assert.equal(res503.statusCode, 503);
  routeVerifyMode = "throw-raw";
  const resRaw = await app.inject({
    method: "POST",
    url: "/api/finance/pdf-password/attempts",
    headers,
    payload: {
      attemptId: randomUUID(),
      purpose: "save",
      expectedRevision: 0,
      accountPassword: "pw",
    },
  });
  assert.equal(resRaw.statusCode, 503);
  assert.equal(
    (await f.pg.query("select * from finance_pdf_secrets where owner_id=$1", [f.owner])).rows
      .length,
    0,
  );
  assert.equal(
    (await f.pg.query("select * from finance_pdf_secret_attempts where owner_id=$1", [f.owner]))
      .rows.length,
    0,
  );

  // Wrong password returns 401 and increments rate_count without inserting an unauthenticated attempt row
  routeVerifyMode = "false";
  const res401 = await app.inject({
    method: "POST",
    url: "/api/finance/pdf-password/attempts",
    headers,
    payload: {
      attemptId: randomUUID(),
      purpose: "save",
      expectedRevision: 0,
      accountPassword: "wrong",
    },
  });
  assert.equal(res401.statusCode, 401);
  assert.equal(
    (
      await f.pg.query<{ rate_count: number }>(
        "select rate_count from finance_pdf_secrets where owner_id=$1",
        [f.owner],
      )
    ).rows[0]?.rate_count,
    1,
  );
  assert.equal(
    (await f.pg.query("select * from finance_pdf_secret_attempts where owner_id=$1", [f.owner]))
      .rows.length,
    0,
  );
});
