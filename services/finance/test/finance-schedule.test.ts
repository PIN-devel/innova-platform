import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { createPgliteDatabase } from "./fixtures/pglite.js";
import {
  applySchedule,
  buildSchedule,
  buildScheduleSources,
  buildFinanceAnalysis,
  classificationView,
  emptyClassification,
  emptySchedule,
  scheduleCommandSchema,
  type ScheduleState,
  type ScheduleTerms,
  type ScheduleCommand,
  type ScheduleEvidence,
} from "@innova/contracts";
import { createFinanceScheduleRepository } from "../src/db/finance-schedule.js";
import { createFinanceRawRepository } from "../src/db/finance-raw.js";
import {
  createFinanceBusinessRepository,
  createBusinessFingerprint,
} from "../src/db/finance-business.js";
import { createFinanceClassificationRepository } from "../src/db/finance-classification.js";
import { createRawCipher } from "../src/finance-raw-crypto.js";
import { cardSource, bankSource } from "./fixtures/finance-raw.js";
import { buildApp } from "../src/app.js";
import type { UserLookup } from "../src/db/users.js";
const now = "2026-10-27T00:00:00Z",
  terms = (patch: Partial<ScheduleTerms> = {}): ScheduleTerms => ({
    fromMonth: "2026-01",
    active: true,
    title: "합성 월세",
    day: 31,
    amount: "100",
    direction: "expense",
    method: "bank",
    certainty: "estimate",
    repeat: "monthly",
    note: "",
    ...patch,
  }),
  command = (revision: number, change: ScheduleCommand["change"]) =>
    scheduleCommandSchema.parse({ expectedRevision: revision, operationId: randomUUID(), change }),
  source = (patch: Partial<ScheduleEvidence> = {}): ScheduleEvidence => ({
    id: randomUUID(),
    documentId: randomUUID(),
    kind: "bank-out",
    date: "2026-01-31",
    amount: "100",
    description: "합성 원천",
    refundAmount: "0",
    sourceReview: false,
    ...patch,
  });
function view(month: string, state: ScheduleState, evidence: ScheduleEvidence[] = []) {
  return buildSchedule(
    month,
    state,
    evidence,
    [],
    buildFinanceAnalysis(month, classificationView(emptyClassification(), []), now),
    0,
    now,
  );
}
function override(month: string, state: ScheduleState) {
  const o = view(month, state).occurrences[0]!;
  const {
    planId,
    originMonth,
    title,
    date,
    amount,
    direction,
    method,
    certainty,
    note,
    skipped,
    evidenceId,
  } = o;
  return {
    planId,
    originMonth,
    title,
    date,
    amount,
    direction,
    method,
    certainty,
    note,
    skipped,
    evidenceId,
  };
}
test("recurring plans clamp month ends; future changes keep past and explicit occurrence overrides", () => {
  const id = randomUUID();
  let state = applySchedule(emptySchedule(), command(0, { type: "plan", id, terms: terms() }), []);
  assert.equal(view("2026-02", state).occurrences[0]!.date, "2026-02-28");
  assert.equal(view("2026-02", state).occurrences[0]!.clamped, true);
  const once = override("2026-02", state);
  state = applySchedule(
    state,
    command(1, { type: "occurrence", override: { ...once, amount: "150" } }),
    [],
  );
  state = applySchedule(
    state,
    command(2, { type: "plan", id, terms: terms({ fromMonth: "2026-02", amount: "200" }) }),
    [],
  );
  assert.equal(view("2026-01", state).occurrences[0]!.amount, "100");
  assert.equal(view("2026-02", state).occurrences[0]!.amount, "150");
  assert.equal(view("2026-03", state).occurrences[0]!.amount, "200");
  const feb = override("2026-02", state);
  state = applySchedule(
    state,
    command(3, { type: "occurrence", override: { ...feb, skipped: true } }),
    [],
  );
  assert.equal(view("2026-02", state).summary.bankOut, "0");
  state = applySchedule(
    state,
    command(4, { type: "occurrence", override: { ...feb, skipped: false, date: "2026-03-01" } }),
    [],
  );
  assert.equal(view("2026-02", state).occurrences.length, 0);
  assert.equal(view("2026-03", state).occurrences.length, 2);
  assert.throws(() =>
    applySchedule(
      state,
      command(5, { type: "occurrence", override: { ...feb, date: "2026-05-01" } }),
      [],
    ),
  );
});
test("actual evidence and card billing have different meanings; linked history survives stopping and duplication is blocked", () => {
  const id = randomUUID(),
    actual = source(),
    bill = source({ id: randomUUID(), kind: "card-bill" });
  let state = applySchedule(emptySchedule(), command(0, { type: "plan", id, terms: terms() }), [
    actual,
    bill,
  ]);
  const base = override("2026-01", state);
  state = applySchedule(
    state,
    command(1, { type: "occurrence", override: { ...base, evidenceId: bill.id } }),
    [actual, bill],
  );
  assert.equal(view("2026-01", state, [actual, bill]).summary.bankOut, "100");
  state = applySchedule(
    state,
    command(2, { type: "occurrence", override: { ...base, evidenceId: actual.id } }),
    [actual, bill],
  );
  assert.equal(view("2026-01", state, [actual, bill]).summary.bankOut, "0");
  state = applySchedule(state, command(3, { type: "plan", id, terms: terms({ active: false }) }), [
    actual,
  ]);
  const stopped = view("2026-01", state, [actual]);
  assert.equal(stopped.occurrences[0]!.stopped, true);
  assert.equal(stopped.occurrences[0]!.linked!.id, actual.id);
  assert.equal(view("2026-02", state, [actual]).occurrences.length, 0);
  const other = randomUUID();
  state = applySchedule(state, command(4, { type: "plan", id: other, terms: terms() }), [actual]);
  assert.throws(() =>
    applySchedule(
      state,
      command(5, {
        type: "occurrence",
        override: { ...base, planId: other, evidenceId: actual.id },
      }),
      [actual],
    ),
  );
  assert.throws(() =>
    applySchedule(
      state,
      command(5, {
        type: "occurrence",
        override: { ...base, planId: other, evidenceId: randomUUID() },
      }),
      [actual],
    ),
  );
});
test("unknown amounts, card use, points, missing evidence and dates passed do not imply unpaid or alter ledger balances", () => {
  let state = emptySchedule();
  for (const t of [
    terms({ title: "미확인 공과금", amount: null }),
    terms({ title: "카드 계획", method: "card", amount: "50" }),
    terms({ title: "포인트", method: "points", amount: "10" }),
  ])
    state = applySchedule(state, command(0, { type: "plan", id: randomUUID(), terms: t }), []);
  const result = view("2026-01", state);
  assert.equal(result.summary.bankOut, null);
  assert.equal(result.summary.cardUse, "50");
  assert.equal(result.summary.pointsExcluded, 1);
  assert.equal(result.summary.unknownCount, 1);
  assert.ok(result.occurrences.every((o) => o.datePassed && !o.linked));
  assert.equal(result.findings.length, 0);
  assert.equal("balance" in result.summary, false);
  const card = source({ kind: "card-purchase" }),
    base = override("2026-01", {
      ...state,
      plans: [state.plans.find((p) => p.versions[0]!.method === "bank")!],
    });
  assert.throws(() =>
    applySchedule(
      state,
      command(0, { type: "occurrence", override: { ...base, evidenceId: card.id } }),
      [card],
    ),
  );
});
test("findings only describe explicit registration or source-backed plan differences", () => {
  const id = randomUUID(),
    actual = source({ amount: "120" });
  let state = applySchedule(emptySchedule(), command(0, { type: "plan", id, terms: terms() }), [
    actual,
  ]);
  state = applySchedule(
    state,
    command(1, {
      type: "occurrence",
      override: { ...override("2026-01", state), evidenceId: actual.id },
    }),
    [actual],
  );
  const result = view("2026-01", state, [actual]);
  assert.equal(result.findings[0]!.type, "plan-difference");
  assert.deepEqual(result.findings[0]!.eventIds, [actual.id]);
  assert.equal(result.occurrences[0]!.difference, "20");
  const conflict = { ...actual, sourceReview: true };
  assert.throws(() =>
    applySchedule(
      state,
      command(2, {
        type: "occurrence",
        override: { ...override("2026-01", state), evidenceId: actual.id },
      }),
      [conflict],
    ),
  );
});
async function fixture() {
  const { pg, db } = await createPgliteDatabase(),
    owner = randomUUID(),
    other = randomUUID(),
    admin = randomUUID(),
    cipher = createRawCipher("ab".repeat(32)),
    raw = createFinanceRawRepository(db, cipher),
    business = createFinanceBusinessRepository(
      db,
      raw,
      cipher,
      createBusinessFingerprint("ab".repeat(32)),
    ),
    classification = createFinanceClassificationRepository(db, business, cipher),
    repository = createFinanceScheduleRepository(db, business, classification, cipher);
  for (const document of [bankSource(), cardSource({ due: true })]) {
    const imported = await raw.import(owner, { batchId: randomUUID(), document });
    await business.process(owner, imported.file.id);
  }
  return { pg, db, cipher, owner, other, admin, raw, business, classification, repository };
}
test("schedule SQL records encrypted state/history with CAS, idempotency, owner isolation and cascade", async (t) => {
  const f = await fixture();
  t.after(() => f.pg.close());
  const first = command(0, {
    type: "plan",
    id: randomUUID(),
    terms: terms({ title: "private synthetic schedule" }),
  });
  let saved = await f.repository.change(f.owner, "2026-01", first);
  assert.equal(saved.revision, 1);
  assert.equal((await f.repository.change(f.owner, "2026-01", first)).revision, 1);
  const concurrent = await Promise.allSettled([
    f.repository.change(
      f.owner,
      "2026-01",
      command(1, { type: "plan", id: randomUUID(), terms: terms() }),
    ),
    f.repository.change(
      f.owner,
      "2026-01",
      command(1, { type: "plan", id: randomUUID(), terms: terms({ title: "경합" }) }),
    ),
  ]);
  assert.equal(concurrent.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    JSON.stringify((await f.pg.query("select * from finance_schedule_revisions")).rows).includes(
      "private synthetic schedule",
    ),
    false,
  );
  assert.equal((await f.repository.read(f.other, "2026-01")).plans.length, 0);
  assert.equal((await f.repository.read(f.admin, "2026-01")).evidence.length, 0);
  const source = saved.evidence.find((e) => e.kind === "bank-out")!;
  await assert.rejects(
    f.repository.change(
      f.other,
      "2026-01",
      command(0, {
        type: "occurrence",
        override: {
          ...override("2026-01", { plans: saved.plans, overrides: [] }),
          evidenceId: source.id,
        },
      }),
    ),
  );
  saved = await f.repository.read(f.owner, "2026-02");
  assert.equal(saved.bills[0]!.amount, "120");
  const sources = buildScheduleSources(
    await f.business.list(f.owner),
    [],
    await f.classification.read(f.owner),
  );
  assert.equal(sources.evidence.find((e) => e.kind === "card-purchase")!.amount, "600");
  await f.pg.query("delete from finance_schedule_workspaces where owner_id=$1", [f.owner]);
  assert.equal((await f.pg.query("select * from finance_schedule_revisions")).rows.length, 0);
});
test("schedule API applies current approval, expected actor, origin and owned source checks", async (t) => {
  const f = await fixture();
  t.after(() => f.pg.close());
  let approved = true;
  const users = {
    findById: async (id: string) => ({
      id,
      email: "synthetic@example.invalid",
      passwordHash: "unused",
      role: id === f.admin ? "admin" : "member",
      approvalStatus: approved ? "approved" : "pending",
    }),
  } as UserLookup;
  const app = buildApp({
    logger: false,
    userLookup: users,
    financeRawRepository: f.raw,
    financeBusinessRepository: f.business,
    financeClassificationRepository: f.classification,
    financeScheduleRepository: f.repository,
    jwtSecret: "synthetic-only-secret-thirty-two-characters",
  });
  t.after(() => app.close());
  await app.ready();
  const headers = (id = f.owner) => ({
      cookie: `innova_auth=${app.jwt.sign({ sub: id })}`,
      "x-expected-user": id,
      "x-finance-request": "1",
      origin: "http://localhost:5174",
    }),
    url = "/api/finance/business/schedule?month=2026-01",
    payload = command(0, { type: "plan", id: randomUUID(), terms: terms() });
  assert.equal((await app.inject({ url })).statusCode, 401);
  const response = await app.inject({ method: "POST", url, headers: headers(), payload });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers["cache-control"], "no-store");
  for (const id of [f.other, f.admin])
    assert.equal((await app.inject({ url, headers: headers(id) })).json().plans.length, 0);
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url,
        headers: { ...headers(), "x-expected-user": f.other },
        payload,
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url,
        headers: { ...headers(), origin: "https://evil.invalid" },
        payload,
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url,
        headers: headers(),
        payload: { ...payload, owner: f.other },
      })
    ).statusCode,
    400,
  );
  approved = false;
  assert.equal((await app.inject({ url, headers: headers() })).statusCode, 403);
});
