import { z } from "zod";
import { reviewMonthSchema } from "./finance-review.js";
import { classificationMoneySchema } from "./finance-classification.js";
import type { FinanceAnalysis } from "./finance-analysis.js";
const positive = z.string().regex(/^(0|[1-9]\d{0,24})$/),
  date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const scheduleTermsSchema = z
  .object({
    fromMonth: reviewMonthSchema,
    active: z.boolean(),
    title: z.string().trim().min(1).max(100),
    day: z.number().int().min(1).max(31),
    amount: positive.nullable(),
    direction: z.enum(["income", "expense", "transfer"]),
    method: z.enum(["bank", "card", "points"]),
    certainty: z.enum(["estimate", "confirmed"]),
    repeat: z.enum(["once", "monthly"]),
    note: z.string().max(1000),
  })
  .strict();
export const schedulePlanSchema = z
  .object({ id: z.uuid(), versions: z.array(scheduleTermsSchema).min(1).max(1200) })
  .strict();
export const scheduleOverrideSchema = z
  .object({
    planId: z.uuid(),
    originMonth: reviewMonthSchema,
    title: z.string().trim().min(1).max(100),
    date,
    amount: positive.nullable(),
    direction: z.enum(["income", "expense", "transfer"]),
    method: z.enum(["bank", "card", "points"]),
    certainty: z.enum(["estimate", "confirmed"]),
    note: z.string().max(1000),
    skipped: z.boolean(),
    evidenceId: z.uuid().nullable(),
  })
  .strict();
export const scheduleStateSchema = z.object({
  plans: z.array(schedulePlanSchema).max(200),
  overrides: z.array(scheduleOverrideSchema).max(5000),
});
export const scheduleCommandSchema = z
  .object({
    operationId: z.uuid(),
    expectedRevision: z.number().int().min(0).max(10000),
    change: z.discriminatedUnion("type", [
      z.object({ type: z.literal("plan"), id: z.uuid(), terms: scheduleTermsSchema }).strict(),
      z.object({ type: z.literal("occurrence"), override: scheduleOverrideSchema }).strict(),
    ]),
  })
  .strict();
export const scheduleEvidenceSchema = z.object({
  id: z.uuid(),
  documentId: z.uuid().nullable(),
  kind: z.enum([
    "bank-in",
    "bank-out",
    "card-purchase",
    "card-bill",
    "manual-income",
    "manual-expense",
  ]),
  date,
  amount: positive,
  description: z.string(),
  refundAmount: positive,
  sourceReview: z.boolean(),
});
export const scheduleBillSchema = z.object({
  documentId: z.uuid(),
  dueDate: date,
  amount: positive.nullable(),
  state: z.string(),
  bankEventIds: z.array(z.uuid()),
});
export const scheduleViewSchema = z.object({
  revision: z.number().int().nonnegative(),
  computedAt: z.string(),
  month: reviewMonthSchema,
  plans: z.array(schedulePlanSchema),
  occurrences: z.array(
    scheduleOverrideSchema.extend({
      id: z.string(),
      repeat: z.enum(["once", "monthly"]),
      clamped: z.boolean(),
      stopped: z.boolean(),
      linked: scheduleEvidenceSchema.nullable(),
      linkMissing: z.boolean(),
      difference: classificationMoneySchema.nullable(),
      datePassed: z.boolean(),
    }),
  ),
  bills: z.array(scheduleBillSchema),
  evidence: z.array(scheduleEvidenceSchema),
  summary: z.object({
    bankIncome: positive.nullable(),
    bankOut: positive.nullable(),
    cardUse: positive.nullable(),
    unknownCount: z.number().int().nonnegative(),
    pointsExcluded: z.number().int().nonnegative(),
  }),
  findings: z.array(
    z.object({
      type: z.enum(["category-change", "plan-difference", "registered-repeat"]),
      title: z.string(),
      description: z.string(),
      eventIds: z.array(z.uuid()),
      categoryId: z.string().nullable(),
      documentIds: z.array(z.uuid()),
    }),
  ),
});
export type ScheduleState = z.infer<typeof scheduleStateSchema>;
export type ScheduleCommand = z.infer<typeof scheduleCommandSchema>;
export type ScheduleEvidence = z.infer<typeof scheduleEvidenceSchema>;
export type ScheduleView = z.infer<typeof scheduleViewSchema>;
export const emptySchedule = (): ScheduleState => ({ plans: [], overrides: [] });
const validDate = (d: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d + "T00:00:00Z").toISOString().slice(0, 10) === d;
const monthOffset = (m: string, n: number) =>
  new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + n, 1))
    .toISOString()
    .slice(0, 7);
function termsFor(plan: ScheduleState["plans"][number], month: string) {
  return [...plan.versions]
    .filter((t) => t.fromMonth <= month)
    .sort((a, b) => b.fromMonth.localeCompare(a.fromMonth))[0];
}
function occurrence(state: ScheduleState, plan: ScheduleState["plans"][number], month: string) {
  const terms = termsFor(plan, month),
    saved = state.overrides.find((o) => o.planId === plan.id && o.originMonth === month);
  if (
    !terms ||
    (!terms.active && !saved?.evidenceId) ||
    (terms.repeat === "once" && terms.fromMonth !== month && !saved?.evidenceId)
  )
    return null;
  const last = new Date(
      Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0),
    ).getUTCDate(),
    day = Math.min(terms.day, last),
    override = state.overrides.find((o) => o.planId === plan.id && o.originMonth === month);
  return {
    planId: plan.id,
    originMonth: month,
    title: terms.title,
    date: `${month}-${String(day).padStart(2, "0")}`,
    amount: terms.amount,
    direction: terms.direction,
    method: terms.method,
    certainty: terms.certainty,
    note: terms.note,
    skipped: false,
    evidenceId: null,
    ...override,
    repeat: terms.repeat,
    stopped: !terms.active,
    clamped: !override && day !== terms.day,
    id: `${plan.id}@${month}`,
  };
}
export function applySchedule(
  input: ScheduleState,
  command: ScheduleCommand,
  evidence: ScheduleEvidence[],
): ScheduleState {
  const state = structuredClone(input),
    change = command.change;
  const checkMethod = (value: { direction: string; method: string }) => {
    if (value.direction !== "expense" && value.method !== "bank")
      throw Error("Only bank supports income or transfer");
  };
  if (change.type === "plan") {
    checkMethod(change.terms);
    let plan = state.plans.find((p) => p.id === change.id);
    if (!plan) {
      plan = { id: change.id, versions: [] };
      state.plans.push(plan);
    }
    plan.versions = plan.versions.filter((v) => v.fromMonth < change.terms.fromMonth);
    plan.versions.push(structuredClone(change.terms));
  } else {
    const value = change.override,
      plan = state.plans.find((p) => p.id === value.planId);
    if (!plan || !occurrence(state, plan, value.originMonth)) throw Error("Occurrence unavailable");
    checkMethod(value);
    if (
      !validDate(value.date) ||
      !reviewMonthSchema.safeParse(value.date.slice(0, 7)).success ||
      value.date.slice(0, 7) < monthOffset(value.originMonth, -1) ||
      value.date.slice(0, 7) > monthOffset(value.originMonth, 1)
    )
      throw Error("Date must remain within adjacent months");
    if (value.skipped && value.evidenceId) throw Error("Linked occurrence cannot be skipped");
    if (value.evidenceId) {
      const source = evidence.find((e) => e.id === value.evidenceId);
      if (
        !source ||
        source.sourceReview ||
        source.date.slice(0, 7) < monthOffset(value.originMonth, -1) ||
        source.date.slice(0, 7) > monthOffset(value.originMonth, 1)
      )
        throw Error("Evidence unavailable or needs review");
      if (
        value.method === "points" ||
        (value.direction === "income" && !["bank-in", "manual-income"].includes(source.kind)) ||
        (value.direction !== "income" && ["bank-in", "manual-income"].includes(source.kind)) ||
        (value.method === "card" && source.kind !== "card-purchase") ||
        (value.method === "bank" && source.kind === "card-purchase") ||
        (value.direction === "transfer" && source.kind !== "bank-out")
      )
        throw Error("Evidence meaning differs");
      if (
        state.overrides.some(
          (o) =>
            o.evidenceId === value.evidenceId &&
            (o.planId !== value.planId || o.originMonth !== value.originMonth),
        )
      )
        throw Error("Evidence already linked");
    }
    state.overrides = state.overrides.filter(
      (o) => o.planId !== value.planId || o.originMonth !== value.originMonth,
    );
    state.overrides.push(structuredClone(value));
  }
  return scheduleStateSchema.parse(state);
}
export function buildSchedule(
  month: string,
  state: ScheduleState,
  evidence: ScheduleEvidence[],
  bills: z.infer<typeof scheduleBillSchema>[],
  analysis: FinanceAnalysis,
  revision: number,
  computedAt: string,
): ScheduleView {
  reviewMonthSchema.parse(month);
  const raw = [];
  for (const plan of state.plans) {
    const base = occurrence(state, plan, month);
    if (base) raw.push(base);
    for (const o of state.overrides.filter(
      (o) => o.planId === plan.id && o.originMonth !== month && o.date.startsWith(month),
    )) {
      const moved = occurrence(state, plan, o.originMonth);
      if (moved) raw.push(moved);
    }
  }
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(computedAt));
  const occurrences = raw
    .filter((o) => o.date.startsWith(month))
    .map((o) => {
      const linked = o.evidenceId ? (evidence.find((e) => e.id === o.evidenceId) ?? null) : null;
      return {
        ...o,
        linked,
        linkMissing: !!o.evidenceId && !linked,
        difference:
          linked && o.amount !== null
            ? (BigInt(linked.amount) - BigInt(o.amount)).toString()
            : null,
        datePassed: o.date < today,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const pending = occurrences.filter(
      (o) =>
        !o.skipped &&
        !o.stopped &&
        (!o.linked || o.linked.kind === "card-bill" || o.linked.sourceReview),
    ),
    sum = (rows: typeof pending) =>
      rows.some((o) => o.amount === null)
        ? null
        : rows.reduce((s, o) => s + BigInt(o.amount!), 0n).toString();
  const findings: ScheduleView["findings"] = [];
  for (const o of occurrences) {
    if (o.linked && o.difference !== null && o.difference !== "0")
      findings.push({
        type: "plan-difference",
        title: `${o.title}: 계획과 연결 기록의 금액이 다릅니다`,
        description:
          "계획 금액을 실제 소비·은행 거래에 덮어쓰지 않습니다. 연결한 기록과 예상액을 각각 확인하세요.",
        eventIds: o.linked.kind === "card-bill" ? [] : [o.linked.id],
        categoryId: null,
        documentIds: o.linked.documentId ? [o.linked.documentId] : [],
      });
    else if (
      o.linked &&
      o.repeat === "monthly" &&
      state.plans.find((p) => p.id === o.planId)?.versions[0]?.fromMonth === o.originMonth
    )
      findings.push({
        type: "registered-repeat",
        title: `${o.title}: 등록한 반복 일정의 첫 회차를 연결했습니다`,
        description:
          "사용자가 등록한 일정의 관측 사실입니다. 자동 반복 결제 추정이나 향후 납부 보장은 아닙니다.",
        eventIds: o.linked.kind === "card-bill" ? [] : [o.linked.id],
        categoryId: null,
        documentIds: o.linked.documentId ? [o.linked.documentId] : [],
      });
  }
  if (!analysis.sourceReview && !analysis.excludedCount)
    for (const c of analysis.categories
      .filter((c) => c.observedChange !== null && c.observedChange !== "0")
      .sort((a, b) => {
        const av = BigInt(a.observedChange!),
          bv = BigInt(b.observedChange!),
          x = av < 0n ? -av : av,
          y = bv < 0n ? -bv : bv;
        return x === y ? 0 : x > y ? -1 : 1;
      })
      .slice(0, 2))
      findings.push({
        type: "category-change",
        title: `${c.name}: 확보한 거래의 관측 차이를 확인하세요`,
        description:
          "월 전체가 아닌 확보된 기록의 차이입니다. 자료 누락·늦은 청구와 소비 패턴을 구별해야 합니다.",
        eventIds: c.eventIds,
        categoryId: c.id,
        documentIds: [],
      });
  return scheduleViewSchema.parse({
    revision,
    computedAt,
    month,
    plans: state.plans,
    occurrences,
    bills: bills.filter((b) => b.dueDate.startsWith(month)),
    evidence: evidence.filter(
      (e) =>
        (e.date.slice(0, 7) >= monthOffset(month, -1) &&
          e.date.slice(0, 7) <= monthOffset(month, 1)) ||
        occurrences.some((o) => o.evidenceId === e.id),
    ),
    summary: {
      bankIncome: sum(pending.filter((o) => o.method === "bank" && o.direction === "income")),
      bankOut: sum(pending.filter((o) => o.method === "bank" && o.direction !== "income")),
      cardUse: sum(pending.filter((o) => o.method === "card")),
      unknownCount: pending.filter((o) => o.amount === null).length,
      pointsExcluded: pending.filter((o) => o.method === "points").length,
    },
    findings: findings.slice(0, 4),
  });
}

export function buildScheduleSources(
  list: import("./finance-business.js").BusinessList,
  details: import("./finance-business.js").BusinessDetail[],
  classified: import("./finance-classification.js").ClassificationView,
) {
  const evidence: ScheduleEvidence[] = [];
  for (const t of classified.transactions) {
    const effective = t.effective;
    if (
      !effective ||
      !["card-purchase", "manual-expense"].includes(t.event.kind) ||
      BigInt(effective.amount) < 0n
    )
      continue;
    const refunds = classified.transactions
      .filter((r) => r.effective?.refundOf === t.event.id)
      .reduce((sum, r) => sum - BigInt(r.effective!.amount), 0n);
    evidence.push({
      id: t.event.id,
      documentId: t.documentId,
      kind: t.event.kind === "manual-expense" ? "manual-expense" : "card-purchase",
      date: effective.occurredOn,
      amount: (BigInt(effective.amount) - refunds).toString(),
      refundAmount: refunds.toString(),
      description: effective.description,
      sourceReview: t.sourceReview,
    });
  }
  for (const detail of details.filter(
    (d) => d.document.kind === "kb-bank-pdf" && d.document.state === "accepted",
  )) {
    const sourceReview = list.documents.some(
      (d) => d.state === "needs-review" && d.candidateDocumentIds.includes(detail.document.id),
    );
    for (const e of detail.events) {
      if (!e.occurredOn) continue;
      for (const direction of ["inflow", "outflow"] as const) {
        if (e[direction] === null || BigInt(e[direction]!) <= 0n) continue;
        evidence.push({
          id: e.id,
          documentId: detail.document.id,
          kind: direction === "inflow" ? "bank-in" : "bank-out",
          date: e.occurredOn,
          amount: e[direction]!,
          refundAmount: "0",
          description: e.description,
          sourceReview,
        });
      }
    }
  }
  const bills = list.documents
    .filter(
      (d) => d.state === "accepted" && d.kind === "kb-card-xlsx" && d.billingMonth && d.dueDate,
    )
    .map((d) => ({
      documentId: d.id,
      dueDate: d.dueDate!,
      amount: d.totals.billedTotal,
      state: list.settlements.find((s) => s.cardDocumentId === d.id)?.state ?? "unmatched",
      bankEventIds: list.settlements.find((s) => s.cardDocumentId === d.id)?.bankEventIds ?? [],
    }));
  for (const bill of bills) {
    if (bill.amount === null) continue;
    evidence.push({
      id: bill.documentId,
      documentId: bill.documentId,
      kind: "card-bill",
      date: bill.dueDate,
      amount: bill.amount,
      description: "원천에서 확인한 카드 청구",
      refundAmount: "0",
      sourceReview: list.documents.some(
        (d) => d.state === "needs-review" && d.candidateDocumentIds.includes(bill.documentId),
      ),
    });
  }
  return { evidence, bills };
}
export type ScheduleTerms = z.infer<typeof scheduleTermsSchema>;
export type ScheduleOverride = z.infer<typeof scheduleOverrideSchema>;
