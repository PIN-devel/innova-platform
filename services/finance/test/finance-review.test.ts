import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  buildFinanceReview,
  classificationView,
  emptyClassification,
  applyClassification,
  type BusinessList,
} from "@innova/contracts";
import { normalizeRaw } from "../src/finance-business/normalize.js";
import { createFinanceReviewRepository } from "../src/db/finance-review.js";
import { bankSource, cardSource, readback } from "./fixtures/finance-raw.js";
import type { FinanceBusinessRepository } from "../src/db/finance-business.js";
import type { FinanceClassificationRepository } from "../src/db/finance-classification.js";
function data() {
  const bank = normalizeRaw(readback(bankSource()), (v) => JSON.stringify(v)),
    card = normalizeRaw(readback(cardSource()), (v) => JSON.stringify(v));
  return {
    bank,
    card,
    list: { documents: [bank.document, card.document], settlements: [] } satisfies BusinessList,
    classification: classificationView(emptyClassification(), [card]),
  };
}
const when = "2026-10-26T00:00:00.000Z";
test("reverse-printed bank rows sharing a timestamp retain their verified balance order in monthly review", () => {
  const raw = bankSource({ reverse: true });
  for (const row of raw.rows) row.cells[0]!.value = "2026.01.10 09:00:00";
  const bank = normalizeRaw(readback(raw), (v) => JSON.stringify(v));
  assert.equal(bank.document.state, "accepted");
  const result = buildFinanceReview(
    "2026-01",
    { documents: [bank.document], settlements: [] },
    [bank],
    classificationView(emptyClassification(), []),
    when,
  );
  assert.equal(result.current.bank.state, "reported-month");
  assert.equal(result.current.bank.opening, "1000");
  assert.equal(result.current.bank.closing, "2500");
  assert.equal(result.current.bank.change, "1500");
  assert.deepEqual(
    result.bankEvidence.map((r) => r.event.balance),
    ["4000", "3000", "2500"],
  );
});
test("monthly review separates salary, bank movement, card consumption and source evidence without double counting", () => {
  const { bank, card, list, classification } = data();
  const result = buildFinanceReview("2026-01", list, [bank], classification, when);
  assert.equal(result.current.bank.state, "reported-month");
  assert.equal(result.current.bank.opening, "1000");
  assert.equal(result.current.bank.inflow, "3000");
  assert.equal(result.current.bank.outflow, "1500");
  assert.equal(result.current.bank.closing, "2500");
  assert.equal(result.current.bank.change, "1500");
  assert.equal(result.current.card.observedTotal, "600");
  assert.equal(result.current.bank.flows.find((f) => f.id === "out-card")!.amount, "1000");
  assert.equal(result.current.bank.flows.find((f) => f.id === "out-transfer")!.amount, "500");
  assert.equal(result.current.card.coverage, "unknown");
  assert.equal(result.previous.card.observedTotal, null);
  assert.equal(result.observedDifference, null);
  assert.equal(result.bankEvidence.length, 3);
  assert.ok(result.cardEvidence.every((t) => t.documentId === card.document.id));
});
test("first use, bank only, card only and partial periods retain unknowns rather than invented zero balances", () => {
  const { bank, card, list, classification } = data(),
    empty = classificationView(emptyClassification(), []);
  const fresh = buildFinanceReview("2026-01", { documents: [], settlements: [] }, [], empty, when);
  assert.equal(fresh.current.bank.inflow, null);
  assert.equal(fresh.current.card.observedTotal, null);
  assert.equal(fresh.current.bank.closing, null);
  const bankOnly = buildFinanceReview(
    "2026-01",
    { documents: [bank.document], settlements: [] },
    [bank],
    empty,
    when,
  );
  assert.equal(bankOnly.current.card.observedTotal, null);
  const cardOnly = buildFinanceReview(
    "2026-01",
    { documents: [card.document], settlements: [] },
    [],
    classification,
    when,
  );
  assert.equal(cardOnly.current.bank.opening, null);
  bank.document.period.start = "2026-01-02";
  const partial = buildFinanceReview("2026-01", list, [bank], classification, when);
  assert.equal(partial.current.bank.state, "partial");
  assert.equal(partial.current.bank.opening, null);
  assert.equal(partial.current.bank.change, null);
  assert.equal(partial.current.bank.inflow, "3000");
  assert.equal(
    buildFinanceReview("1900-01", { documents: [], settlements: [] }, [], empty, when).previous
      .month,
    "1899-12",
  );
});
test("multi-file and month-spanning bank coverage checks boundaries and gaps before reporting a monthly chain", () => {
  const { bank, card, classification } = data();
  const first = structuredClone(bank),
    second = structuredClone(bank);
  first.document.period.end = "2026-01-10";
  first.events = first.events.slice(0, 2);
  first.document.totals.closing = "3000";
  second.document.id = randomUUID();
  second.document.period.start = "2026-01-11";
  second.document.totals.opening = "3000";
  second.events = second.events.slice(2);
  const list = { documents: [first.document, second.document, card.document], settlements: [] };
  let result = buildFinanceReview("2026-01", list, [first, second], classification, when);
  assert.equal(result.current.bank.state, "reported-month");
  assert.equal(result.current.bank.closing, "2500");
  assert.equal(result.current.bank.outflow, "1500");
  second.document.period.start = "2026-01-12";
  result = buildFinanceReview("2026-01", list, [first, second], classification, when);
  assert.equal(result.current.bank.state, "partial");
  assert.equal(result.current.bank.change, null);
  const spanning = structuredClone(bank);
  spanning.document.period.end = "2026-02-28";
  result = buildFinanceReview(
    "2026-02",
    { documents: [spanning.document], settlements: [] },
    [spanning],
    classification,
    when,
  );
  assert.equal(result.current.bank.state, "reported-month");
  assert.equal(result.current.bank.opening, "2500");
  assert.equal(result.current.bank.closing, "2500");
  assert.equal(result.current.bank.inflow, "0");
});
test("pending source correction and failed balances suppress complete monthly bank claims", () => {
  const { bank, card, list, classification } = data();
  const pending = structuredClone(bank.document);
  pending.id = randomUUID();
  pending.state = "needs-review";
  pending.candidateDocumentIds = [bank.document.id];
  list.documents.push(pending);
  const result = buildFinanceReview("2026-01", list, [bank], classification, when);
  assert.equal(result.current.bank.state, "conflict");
  assert.equal(result.current.bank.closing, null);
  assert.equal(result.attention.length, 1);
  bank.events[2]!.balance = "2499";
  assert.equal(
    buildFinanceReview(
      "2026-01",
      { documents: [bank.document, card.document], settlements: [] },
      [bank],
      classification,
      when,
    ).current.bank.state,
    "conflict",
  );
});
test("two months and user allocation changes are recalculated with revision/evidence; coverage never becomes a full comparison", () => {
  const { bank, card, list } = data();
  const later = structuredClone(card);
  later.document.id = randomUUID();
  later.document.period.start = "2026-02-10";
  later.document.period.end = "2026-02-10";
  later.events = later.events
    .filter((e) => e.kind === "card-purchase")
    .map((e) => ({
      ...e,
      id: randomUUID(),
      occurredOn: "2026-02-10",
      amount: "400",
      consumptionAmount: "400",
    }));
  list.documents.push(later.document);
  let state = emptyClassification();
  const cat = randomUUID();
  state = applyClassification(state, [card, later], {
    expectedRevision: 0,
    operationId: randomUUID(),
    change: { type: "category-add", id: cat, name: "합성 식비" },
  });
  const base = classificationView(state, [card, later]).transactions.find(
    (t) => t.documentId === later.document.id,
  )!.effective!;
  state = applyClassification(state, [card, later], {
    expectedRevision: 1,
    operationId: randomUUID(),
    change: {
      type: "edit",
      edit: { ...base, amount: "350", allocations: [{ categoryId: cat, amount: "350" }] },
    },
  });
  const classified = classificationView(state, [card, later], 2);
  const result = buildFinanceReview("2026-02", list, [bank], classified, when);
  assert.equal(result.current.card.observedTotal, "350");
  assert.equal(result.previous.card.observedTotal, "600");
  assert.equal(result.observedDifference, "-250");
  assert.equal(result.classificationRevision, 2);
  assert.equal(result.monthlyComparison, "insufficient-coverage");
  assert.equal(result.current.card.categories[0]!.amount, "350");
  assert.equal(result.current.bank.change, null);
});
test("late billing remains separate from purchase month and observed bank settlement", () => {
  const { bank, card, classification } = data();
  card.document.billingMonth = "2026-02";
  card.document.dueDate = "2026-02-10";
  const list: BusinessList = {
    documents: [bank.document, card.document],
    settlements: [
      {
        cardDocumentId: card.document.id,
        state: "unmatched",
        bankEventIds: [],
        bankDocumentIds: [],
      },
    ],
  };
  const result = buildFinanceReview("2026-02", list, [bank], classification, when);
  assert.equal(result.current.card.observedTotal, null);
  assert.equal(result.billing[0]!.billedTotal, "120");
  assert.equal(result.billing[0]!.settlement!.state, "unmatched");
});
test("review repository fences a changing source set and retries rather than mixing document snapshots", async () => {
  const { bank, list, classification } = data();
  let reads = 0;
  const business = {
      list: async () => {
        reads++;
        return reads === 1 ? { ...list, documents: [] } : list;
      },
      find: async () => bank,
    } as unknown as FinanceBusinessRepository,
    classified = { read: async () => classification } as FinanceClassificationRepository;
  const result = await createFinanceReviewRepository(business, classified).read(
    "synthetic",
    "2026-01",
  );
  assert.equal(result.sourceDocumentIds.length, 2);
  assert.equal(reads, 4);
  const alwaysChanging = {
    ...business,
    list: async () => ({ ...list, documents: [{ ...bank.document, id: randomUUID() }] }),
  };
  await assert.rejects(
    createFinanceReviewRepository(alwaysChanging, classified).read("synthetic", "2026-01"),
  );
});
