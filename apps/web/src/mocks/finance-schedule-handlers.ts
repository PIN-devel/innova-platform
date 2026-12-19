import { financeMockOrigin } from "./finance-request-origin.ts";
import { http, HttpResponse } from "msw";
import {
  applySchedule,
  buildSchedule,
  buildScheduleSources,
  buildFinanceAnalysis,
  emptySchedule,
  scheduleCommandSchema,
  reviewMonthSchema,
  type AuthUser,
  type BusinessDetail,
  type ClassificationView,
  type ScheduleCommand,
  type ScheduleState,
} from "@innova/contracts";
export function createFinanceScheduleHandlers(
  current: () => AuthUser | null,
  details: (owner: string) => BusinessDetail[],
  classified: (owner: string) => ClassificationView,
  manual: (owner: string) => import("@innova/contracts").ManualTransaction[] = () => [],
  hooks?: { clear?: (owner: string, id: string) => number },
) {
  const records = new Map<
      string,
      { state: ScheduleState; revision: number; operations: Map<string, ScheduleCommand> }
    >(),
    headers = { "Cache-Control": "no-store", Vary: "Cookie" },
    error = (status: number, code: string, message: string) =>
      HttpResponse.json({ error: { code, message } }, { status, headers });
  const access = (request: Request) => {
    const u = current();
    if (!u) return error(401, "UNAUTHORIZED", "Login required");
    if (u.approvalStatus !== "approved")
      return error(
        403,
        u.approvalStatus === "rejected" ? "SIGNUP_REJECTED" : "APPROVAL_PENDING",
        "Approval required",
      );
    if (
      request.headers.get("x-expected-user") !== u.id ||
      request.headers.get("sec-fetch-site") === "cross-site"
    )
      return error(403, "FORBIDDEN", "Session changed");
    if (
      request.method !== "GET" &&
      (!financeMockOrigin(request) ||
        request.headers.get("x-finance-request") !== "1" ||
        !request.headers.get("content-type")?.startsWith("application/json"))
    )
      return error(403, "FORBIDDEN", "Origin required");
    return null;
  };
  const own = (owner: string) => {
    let value = records.get(owner);
    if (!value) {
      value = { state: emptySchedule(), revision: 0, operations: new Map() };
      records.set(owner, value);
    }
    return value;
  };
  if (hooks)
    hooks.clear = (owner, id) => {
      const w = own(owner),
        count = w.state.overrides.filter((o) => o.evidenceId === id).length;
      w.state.overrides = w.state.overrides.filter((o) => o.evidenceId !== id);
      w.operations.clear();
      w.revision++;
      return count;
    };
  const source = (owner: string, month: string) => {
    const d = details(owner),
      classification = classified(owner);
    const source = buildScheduleSources(
      { documents: d.map((x) => x.document), settlements: [] },
      d,
      classification,
    );
    for (const t of manual(owner))
      source.evidence.push({
        id: t.id,
        documentId: null,
        kind: t.type === "income" ? "manual-income" : "manual-expense",
        date: t.date,
        amount: t.amount,
        description: t.description,
        refundAmount: "0",
        sourceReview: false,
      });
    return {
      ...source,
      analysis: buildFinanceAnalysis(month, classification, new Date().toISOString()),
    };
  };
  const read = (owner: string, month: string) => {
    const w = own(owner),
      s = source(owner, month);
    return buildSchedule(
      month,
      w.state,
      s.evidence,
      s.bills,
      s.analysis,
      w.revision,
      new Date().toISOString(),
    );
  };
  return [
    http.get("*/api/finance/business/schedule", ({ request }) => {
      const denied = access(request);
      if (denied) return denied;
      const m = reviewMonthSchema.safeParse(new URL(request.url).searchParams.get("month"));
      if (!m.success) return error(400, "INVALID_INPUT", "Invalid month");
      return HttpResponse.json(read(current()!.id, m.data), { headers });
    }),
    http.post("*/api/finance/business/schedule", async ({ request }) => {
      const denied = access(request);
      if (denied) return denied;
      const owner = current()!.id;
      let body;
      try {
        body = await request.json();
      } catch {
        return error(400, "INVALID_INPUT", "Invalid JSON");
      }
      const switched = access(request);
      if (switched || owner !== current()!.id)
        return switched ?? error(403, "FORBIDDEN", "Session changed");
      const m = reviewMonthSchema.safeParse(new URL(request.url).searchParams.get("month")),
        parsed = scheduleCommandSchema.safeParse(body);
      if (!m.success || !parsed.success) return error(400, "INVALID_INPUT", "Invalid schedule");
      const w = own(owner),
        command = parsed.data,
        old = w.operations.get(command.operationId);
      if (old)
        return JSON.stringify(old) === JSON.stringify(command)
          ? HttpResponse.json(read(owner, m.data), { headers })
          : error(409, "CONFLICT", "Operation differs");
      if (w.revision !== command.expectedRevision) return error(409, "CONFLICT", "Reload schedule");
      if (w.revision >= 10000) return error(503, "INTERNAL_ERROR", "History requires review");
      try {
        w.state = applySchedule(w.state, command, source(owner, m.data).evidence);
        w.revision++;
        w.operations.set(command.operationId, command);
        return HttpResponse.json(read(owner, m.data), { headers });
      } catch {
        return error(400, "INVALID_INPUT", "Invalid schedule or evidence");
      }
    }),
  ];
}
