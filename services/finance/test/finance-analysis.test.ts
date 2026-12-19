import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  buildFinanceAnalysis,
  classificationView,
  emptyClassification,
  applyClassification,
  type BusinessDetail,
  type ClassificationState,
} from "@innova/contracts";
import { normalizeRaw } from "../src/finance-business/normalize.js";
import { cardSource, readback } from "./fixtures/finance-raw.js";
const now = "2026-10-26T00:00:00Z";
function source(month = "2026-01", amount = "600") {
  const detail = normalizeRaw(readback(cardSource()), (v) => JSON.stringify(v));
  detail.document.period.start = month + "-10";
  detail.document.period.end = month + "-10";
  for (const e of detail.events)
    if (e.kind === "card-purchase") {
      e.occurredOn = month + "-10";
      e.amount = amount;
      e.consumptionAmount = amount;
    }
  return detail;
}
function edit(
  state: ClassificationState,
  details: BusinessDetail[],
  eventId: string,
  patch: Record<string, unknown>,
) {
  const original = classificationView(state, details).transactions.find(
    (t) => t.event.id === eventId,
  )!.effective!;
  return applyClassification(state, details, {
    operationId: randomUUID(),
    expectedRevision: 0,
    change: { type: "edit", edit: { ...original, ...patch } },
  });
}
test("two observed months give exact split totals/shares/counts/averages and evidence with shared current revision", () => {
  const jan = source(),
    feb = source("2026-02", "400"),
    details = [jan, feb],
    a = randomUUID(),
    b = randomUUID();
  let state = emptyClassification();
  for (const [id, name] of [
    [a, "식비"],
    [b, "생활"],
  ])
    state = applyClassification(state, details, {
      operationId: randomUUID(),
      expectedRevision: 0,
      change: { type: "category-add", id: id!, name: name! },
    });
  for (const d of details) {
    const p = d.events.find((e) => e.kind === "card-purchase")!;
    state = edit(state, details, p.id, {
      allocations: [
        { categoryId: a, amount: d === jan ? "300" : "200" },
        { categoryId: b, amount: d === jan ? "300" : "200" },
      ],
    });
  }
  const result = buildFinanceAnalysis("2026-02", classificationView(state, details, 4), now);
  assert.equal(result.total, "400");
  assert.equal(result.stats.transactionCount, 1);
  assert.equal(result.classificationRevision, 4);
  for (const c of result.categories) {
    assert.equal(c.shareBasisPoints, 5000);
    assert.equal(c.net, "200");
    assert.equal(c.averagePurchase, "200");
    assert.equal(c.purchaseCount, 1);
    assert.equal(c.observedChange, "-100");
    assert.equal(c.observedChangeBasisPoints, "-3333");
  }
  assert.equal(result.merchants[0]!.allocations.find((c) => c.categoryId === a)!.amount, "200");
  assert.equal(result.trend.at(-2)!.total, "600");
  assert.equal(result.trend.at(-1)!.total, "400");
  assert.equal(result.coverage, "unknown");
  assert.equal(result.recurrence, "unknown");
});
test("refunds do not distort purchase averages, count split rows or create negative category shares", () => {
  const detail = source(),
    purchase = detail.events.find((e) => e.kind === "card-purchase")!,
    refund = {
      ...purchase,
      id: randomUUID(),
      kind: "card-adjustment" as const,
      status: "needs-review" as const,
      reason: "unresolved-adjustment" as const,
      occurredOn: null,
      rawSequence: 3,
      relatedSequences: [purchase.rawSequence],
      amount: "-100",
      consumptionAmount: null,
    };
  detail.events.push(refund);
  const cat = randomUUID();
  let state = applyClassification(emptyClassification(), [detail], {
    operationId: randomUUID(),
    expectedRevision: 0,
    change: { type: "category-add", id: cat, name: "합성 식비" },
  });
  state = edit(state, [detail], purchase.id, { allocations: [{ categoryId: cat, amount: "600" }] });
  state = applyClassification(state, [detail], {
    operationId: randomUUID(),
    expectedRevision: 0,
    change: {
      type: "edit",
      edit: {
        eventId: refund.id,
        description: "확인한 합성 환불",
        occurredOn: "2026-01-10",
        amount: "-100",
        note: "",
        allocations: [{ categoryId: "unclassified", amount: "-100" }],
        confirmed: true,
        refundOf: purchase.id,
      },
    },
  });
  let result = buildFinanceAnalysis("2026-01", classificationView(state, [detail]), now);
  assert.equal(result.total, "500");
  assert.equal(result.stats.averagePurchase, "600");
  assert.equal(result.stats.refundAmount, "100");
  assert.equal(result.stats.purchaseCount, 1);
  assert.equal(result.stats.refundCount, 1);
  assert.ok(result.categories.every((c) => c.shareBasisPoints === null));
  state = edit(state, [detail], refund.id, {
    amount: "-600",
    allocations: [{ categoryId: "unclassified", amount: "-600" }],
  });
  result = buildFinanceAnalysis("2026-01", classificationView(state, [detail]), now);
  assert.equal(result.total, "0");
  assert.equal(result.stats.averagePurchase, "600");
  assert.ok(result.categories.every((c) => c.net === "0" && c.shareBasisPoints === null));
});
test("missing/partial/unknown installments and zero comparison denominator do not fabricate ratios", () => {
  const empty = buildFinanceAnalysis("2026-02", classificationView(emptyClassification(), []), now);
  assert.equal(empty.total, null);
  assert.equal(empty.stats.averagePurchase, null);
  assert.ok(empty.trend.every((p) => p.total === null));
  const jan = source("2026-01", "0"),
    feb = source("2026-02", "600");
  let result = buildFinanceAnalysis(
    "2026-02",
    classificationView(emptyClassification(), [jan, feb]),
    now,
  );
  assert.equal(result.categories[0]!.observedChange, "600");
  assert.equal(result.categories[0]!.observedChangeBasisPoints, null);
  feb.events.find((e) => e.kind === "card-purchase")!.consumptionAmount = null;
  feb.events.find((e) => e.kind === "card-purchase")!.reason = "unknown-purchase";
  result = buildFinanceAnalysis(
    "2026-02",
    classificationView(emptyClassification(), [jan, feb]),
    now,
  );
  assert.equal(result.total, null);
  assert.equal(result.excludedCount, 1);
  assert.ok(
    result.categories.every((c) => c.observedChange === null && c.shareBasisPoints === null),
  );
});
test("large integers, zero allocation normalization and source-review suppressions preserve analysis meaning", () => {
  const detail = source("2026-01", "9999999999999999999999999"),
    id = detail.events.find((e) => e.kind === "card-purchase")!.id,
    cat = randomUUID();
  let state = applyClassification(emptyClassification(), [detail], {
    operationId: randomUUID(),
    expectedRevision: 0,
    change: { type: "category-add", id: cat, name: "미사용" },
  });
  state = edit(state, [detail], id, {
    allocations: [
      { categoryId: cat, amount: "0" },
      { categoryId: "unclassified", amount: "9999999999999999999999999" },
    ],
  });
  assert.equal(state.edits[0]!.allocations.length, 1);
  let result = buildFinanceAnalysis("2026-01", classificationView(state, [detail]), now);
  assert.equal(result.total, "9999999999999999999999999");
  assert.equal(result.categories[0]!.shareBasisPoints, 10000);
  const pending = structuredClone(detail);
  pending.document.id = randomUUID();
  pending.document.state = "needs-review";
  pending.document.candidateDocumentIds = [detail.document.id];
  pending.events = [];
  result = buildFinanceAnalysis("2026-01", classificationView(state, [detail, pending]), now);
  assert.equal(result.sourceReview, true);
  assert.equal(result.categories[0]!.shareBasisPoints, null);
});
