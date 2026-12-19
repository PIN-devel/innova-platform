import { financeMockOrigin } from "./finance-request-origin.ts";
import { http, HttpResponse } from "msw";
import {
  businessDetailSchema,
  businessListSchema,
  businessProcessSchema,
  type AuthUser,
  type BusinessDetail,
  type BusinessEvent,
  type FinanceRawReadback,
} from "@innova/contracts";
import { createFinanceClassificationHandlers } from "./finance-classification-handlers.ts";
export function createFinanceBusinessHandlers(
  current: () => AuthUser | null,
  getRaw: (owner: string, id: string) => FinanceRawReadback | undefined,
  rawDelete: (owner: string, file: string, sequence: number | null) => void = () => {},
) {
  const records = new Map<string, { owner: string; detail: BusinessDetail }>();
  const headers = { "Cache-Control": "no-store", Vary: "Cookie" };
  const error = (status: number, code: string, message: string) =>
    HttpResponse.json({ error: { code, message } }, { status, headers });
  const access = (request: Request) => {
    const user = current();
    if (!user) return error(401, "UNAUTHORIZED", "Authentication required");
    if (user.approvalStatus !== "approved")
      return error(
        403,
        user.approvalStatus === "rejected" ? "SIGNUP_REJECTED" : "APPROVAL_PENDING",
        "Approval required",
      );
    if (
      request.headers.get("x-expected-user") !== user.id ||
      request.headers.get("sec-fetch-site") === "cross-site"
    )
      return error(403, "FORBIDDEN", "Session changed");
    if (
      request.method !== "GET" &&
      (!financeMockOrigin(request) ||
        request.headers.get("x-finance-request") !== "1" ||
        !request.headers.get("content-type")?.startsWith("application/json"))
    )
      return error(403, "FORBIDDEN", "Origin not allowed");
    return null;
  };
  const own = () =>
    [...records.values()].filter((r) => r.owner === current()!.id).map((r) => r.detail);
  const normalize = (raw: FinanceRawReadback): BusinessDetail => {
    const doc: BusinessDetail["document"] = {
      id: crypto.randomUUID(),
      rawFileId: raw.file.id,
      kind: raw.document.kind,
      currency: "KRW",
      scale: 0,
      state: "accepted",
      processorVersion: "kb-business-v1",
      createdAt: new Date().toISOString(),
      eventCount: 0,
      proposedEventCount: 0,
      reasons: [],
      candidateDocumentIds: [],
      period: { start: null, end: null, fullCalendarMonth: false, coverage: "unknown" },
      billingMonth: null,
      dueDate: null,
      totals: {
        inflow: null,
        outflow: null,
        opening: null,
        closing: null,
        observedPurchases: null,
        billedPrincipal: null,
        billedFees: null,
        billedTotal: null,
      },
    };
    const result: BusinessDetail = { document: doc, events: [] };
    const meta = (key: string) => raw.document.metadata.find((m) => m.key === key)?.value ?? null;
    const day = (v: string | null) => {
      const text = (v ?? "").replace(/\s/g, "").replaceAll(".", "-");
      return /^\d{2}-/.test(text) ? "20" + text : text;
    };
    const money = (v: string | null) =>
      v === null || v === "" ? null : BigInt(v.replace(/[,\s]/g, "")).toString();
    const dates: string[] = [];
    try {
      for (const row of raw.document.rows) {
        if (!["transaction", "continuation"].includes(row.kind)) continue;
        const val = (c: string) => row.cells.find((v) => v.column === c)?.value ?? null;
        const base: BusinessEvent = {
          id: crypto.randomUUID(),
          rawFileId: raw.file.id,
          rawSequence: row.sequence,
          sourcePage: row.page,
          sourceRow: row.sourceRow,
          relatedSequences: [],
          kind: raw.document.kind === "kb-bank-pdf" ? "bank-cash" : "card-purchase",
          status: "observed",
          reason: null,
          occurredOn: null,
          occurredAt: null,
          amount: null,
          consumptionAmount: null,
          fee: null,
          inflow: null,
          outflow: null,
          balance: null,
          remaining: null,
          installment: null,
          description: "",
          counterparty: null,
          cashRole: null,
        };
        if (raw.document.kind === "kb-bank-pdf") {
          const text = (val("거래일시") ?? "").replace(/\s+/g, "");
          const date = day(text.slice(0, 10));
          dates.push(date);
          base.occurredOn = date;
          base.occurredAt = date + "T" + text.slice(10);
          base.inflow = money(val("입금액"));
          base.outflow = money(val("출금액"));
          base.balance = money(val("잔액"));
          if (
            base.inflow === null ||
            base.outflow === null ||
            base.balance === null ||
            BigInt(base.inflow) < 0n ||
            BigInt(base.outflow) < 0n ||
            (BigInt(base.inflow) > 0n && BigInt(base.outflow) > 0n)
          )
            throw Error();
          base.amount = (BigInt(base.inflow) - BigInt(base.outflow)).toString();
          base.description = val("적요") ?? "";
          base.counterparty = val("보낸분/받는분");
          const note = [base.description, val("송금메모") ?? "", base.counterparty ?? ""].join(" ");
          base.cashRole = /카드/.test(note)
            ? "card-settlement-candidate"
            : /이체/.test(note)
              ? "transfer-candidate"
              : /급여/.test(note)
                ? "salary-candidate"
                : "unclassified";
          base.status = "confirmed";
          result.events.push(base);
        } else {
          if (row.kind === "continuation") {
            const parent = [...result.events].reverse().find((e) => e.kind === "card-purchase");
            if (parent) {
              base.relatedSequences = [parent.rawSequence!];
              parent.relatedSequences.push(row.sequence);
              parent.status = "needs-review";
              parent.reason = "unresolved-adjustment";
              parent.consumptionAmount = null;
            }
            base.kind = "card-adjustment";
            base.status = "needs-review";
            base.reason = "unresolved-adjustment";
            base.amount = money(val("G"));
            base.fee = money(val("J"));
            result.events.push(base);
            doc.reasons.push("unresolved-adjustment");
            continue;
          }
          const date = day(val("B"));
          dates.push(date);
          base.occurredOn = date;
          base.description = val("E") ?? "";
          base.counterparty = val("C");
          base.amount = money(val("G"));
          const ratio = val("H")?.match(/^(\d+)\/(\d+)$/);
          if (ratio) base.installment = { number: Number(ratio[1]), total: Number(ratio[2]) };
          base.consumptionAmount =
            base.installment && base.installment.number > 1 ? null : base.amount;
          if (base.consumptionAmount === null) {
            base.status = "needs-review";
            base.reason = "unknown-purchase";
            doc.reasons.push("unknown-purchase");
          }
          if (
            base.amount !== null &&
            (BigInt(base.amount) < 0n || /취소|환불/.test(val("D") ?? ""))
          ) {
            base.consumptionAmount = null;
            base.status = "needs-review";
            base.reason = "unlinked-refund";
            doc.reasons.push("unlinked-refund");
          }
          result.events.push(base, {
            ...base,
            id: crypto.randomUUID(),
            kind: "card-charge",
            occurredOn: null,
            amount: money(val("I")),
            fee: money(val("J")),
            remaining: money(val("K")),
            consumptionAmount: null,
            status: "observed",
            reason: null,
          });
          const fee = money(val("J"));
          if (fee !== null && fee !== "0")
            result.events.push({
              ...base,
              id: crypto.randomUUID(),
              kind: "card-fee",
              occurredOn: null,
              amount: fee,
              consumptionAmount: null,
              status: "observed",
              reason: null,
            });
        }
      }
      dates.sort();
      doc.period.start = dates[0] ?? null;
      doc.period.end = dates.at(-1) ?? null;
      if (raw.document.kind === "kb-bank-pdf") {
        doc.period.start = day(meta("조회기간 시작"));
        doc.period.end = day(meta("조회기간 종료"));
        doc.period.coverage = "reported-period";
        doc.totals.inflow = result.events.reduce((s, e) => s + BigInt(e.inflow!), 0n).toString();
        doc.totals.outflow = result.events.reduce((s, e) => s + BigInt(e.outflow!), 0n).toString();
        const ordered = [result.events, [...result.events].reverse()].find((rows) =>
          rows.every(
            (e, i) =>
              i === 0 ||
              (rows[i - 1]!.occurredAt! <= e.occurredAt! &&
                BigInt(rows[i - 1]!.balance!) + BigInt(e.amount!) === BigInt(e.balance!)),
          ),
        );
        if (!ordered?.length) throw Error();
        doc.totals.opening = (
          BigInt(ordered[0]!.balance!) - BigInt(ordered[0]!.amount!)
        ).toString();
        doc.totals.closing = ordered.at(-1)!.balance;
      } else {
        doc.reasons.push("statement-only", "missing-period");
        const purchases = result.events.filter((e) => e.kind === "card-purchase"),
          charges = result.events.filter((e) => e.kind === "card-charge");
        doc.totals.observedPurchases = purchases.some((e) => e.consumptionAmount === null)
          ? null
          : purchases.reduce((s, e) => s + BigInt(e.consumptionAmount!), 0n).toString();
        doc.totals.billedPrincipal = charges.reduce((s, e) => s + BigInt(e.amount!), 0n).toString();
        doc.totals.billedFees = charges.some((e) => e.fee === null)
          ? null
          : charges.reduce((s, e) => s + BigInt(e.fee!), 0n).toString();
        doc.totals.billedTotal =
          doc.totals.billedFees === null
            ? null
            : (BigInt(doc.totals.billedPrincipal) + BigInt(doc.totals.billedFees)).toString();
      }
    } catch {
      doc.state = "invalid";
      doc.reasons = ["invalid-source"];
      result.events = [];
    }
    doc.proposedEventCount = result.events.length;
    for (const old of own().filter(
      (r) => r.document.kind === doc.kind && r.document.state !== "invalid",
    ))
      if (
        doc.period.start &&
        doc.period.end &&
        old.document.period.start &&
        old.document.period.end &&
        doc.period.start <= old.document.period.end &&
        old.document.period.start <= doc.period.end
      ) {
        doc.state = "needs-review";
        doc.reasons.push("overlapping-document");
        doc.candidateDocumentIds.push(old.document.id);
      }
    if (doc.kind === "kb-card-xlsx" && doc.state !== "invalid")
      for (const old of own())
        if (
          old.document.kind === doc.kind &&
          old.document.state === "accepted" &&
          result.events.some(
            (e) =>
              e.kind === "card-purchase" &&
              old.events.some(
                (p) =>
                  p.kind === "card-purchase" &&
                  p.counterparty === e.counterparty &&
                  p.description === e.description &&
                  p.amount === e.amount,
              ),
          )
        ) {
          doc.state = "needs-review";
          doc.reasons.push("possible-duplicate");
          doc.candidateDocumentIds.push(old.document.id);
        }
    doc.candidateDocumentIds = [...new Set(doc.candidateDocumentIds)];
    if (doc.state !== "accepted") result.events = [];
    doc.eventCount = result.events.length;
    doc.reasons = [...new Set(doc.reasons)];
    return businessDetailSchema.parse(result);
  };
  return [
    ...createFinanceClassificationHandlers(
      current,
      (owner) => [...records.values()].filter((r) => r.owner === owner).map((r) => r.detail),
      rawDelete,
    ),
    http.get("*/api/finance/business/documents", ({ request }) => {
      const denied = access(request);
      if (denied) return denied;
      const documents = own().map((r) => r.document);
      return HttpResponse.json(
        businessListSchema.parse({
          documents,
          settlements: documents
            .filter((d) => d.kind === "kb-card-xlsx" && d.state === "accepted")
            .map((d) => ({
              cardDocumentId: d.id,
              state: "missing-period",
              bankEventIds: [],
              bankDocumentIds: [],
            })),
        }),
        { headers },
      );
    }),
    http.get("*/api/finance/business/documents/:id", ({ request, params }) => {
      const denied = access(request);
      if (denied) return denied;
      const found = records.get(String(params.id));
      return found?.owner === current()!.id
        ? HttpResponse.json(found.detail, { headers })
        : error(404, "NOT_FOUND", "Business document not found");
    }),
    http.post("*/api/finance/business/process", async ({ request }) => {
      const denied = access(request);
      if (denied) return denied;
      let body;
      try {
        body = await request.json();
      } catch {
        return error(400, "INVALID_INPUT", "Invalid processing request");
      }
      const changed = access(request);
      if (changed) return changed;
      const input = businessProcessSchema.safeParse(body);
      if (!input.success) return error(400, "INVALID_INPUT", "Invalid processing request");
      const owner = current()!.id;
      const raw = getRaw(owner, input.data.rawFileId);
      if (!raw) return error(404, "NOT_FOUND", "Source file not found");
      const old = own().find((d) => d.document.rawFileId === input.data.rawFileId);
      if (old) return HttpResponse.json(old, { headers });
      try {
        const detail = normalize(raw);
        records.set(detail.document.id, { owner, detail });
        return HttpResponse.json(detail, { headers });
      } catch {
        return error(500, "INTERNAL_ERROR", "Business operation failed");
      }
    }),
  ];
}
