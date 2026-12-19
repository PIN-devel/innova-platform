import { createFinanceTransactionMocks } from "./finance-transaction-handlers.ts";
import { financeMockOrigin } from "./finance-request-origin.ts";
import { http, HttpResponse } from "msw";
import {
  buildFinanceAnalysis,
  buildFinanceReview,
  reviewMonthSchema,
  applyClassification,
  classificationCommandSchema,
  classificationView,
  emptyClassification,
  type AuthUser,
  type BusinessDetail,
  type ClassificationCommand,
  type ClassificationState,
  type ClassificationView,
} from "@innova/contracts";
import { createFinanceScheduleHandlers } from "./finance-schedule-handlers.ts";
export function createFinanceClassificationHandlers(
  current: () => AuthUser | null,
  sources: (owner: string) => BusinessDetail[],
  rawDelete: (owner: string, file: string, sequence: number | null) => void = () => {},
) {
  const workspaces = new Map<
    string,
    {
      state: ClassificationState;
      revision: number;
      updatedAt: string | null;
      history: ClassificationView["history"];
      records: Map<number, { command: ClassificationCommand; state: ClassificationState }>;
    }
  >();
  const get = (owner: string) => {
    let w = workspaces.get(owner);
    if (!w) {
      w = {
        state: emptyClassification(),
        revision: 0,
        updatedAt: null,
        history: [],
        records: new Map(),
      };
      workspaces.set(owner, w);
    }
    return w;
  };
  const headers = { "Cache-Control": "no-store", Vary: "Cookie" },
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
  const hooks: { clear?: (owner: string, id: string) => number } = {};
  const transactions = createFinanceTransactionMocks(
    current,
    sources,
    get,
    (owner, id) => hooks.clear?.(owner, id) ?? 0,
    rawDelete,
  );
  const view = (owner: string) => {
    const w = get(owner);
    return classificationView(
      w.state,
      sources(owner),
      w.revision,
      w.updatedAt,
      w.history,
      transactions.list(owner),
    );
  };
  return [
    ...transactions.handlers,
    ...createFinanceScheduleHandlers(current, sources, view, transactions.list, hooks),
    http.get("*/api/finance/business/analysis", ({ request }) => {
      const denied = access(request);
      if (denied) return denied;
      const month = reviewMonthSchema.safeParse(new URL(request.url).searchParams.get("month"));
      if (!month.success) return error(400, "INVALID_INPUT", "Invalid analysis month");
      return HttpResponse.json(
        buildFinanceAnalysis(month.data, view(current()!.id), new Date().toISOString()),
        { headers },
      );
    }),
    http.get("*/api/finance/business/review", ({ request }) => {
      const denied = access(request);
      if (denied) return denied;
      const month = reviewMonthSchema.safeParse(new URL(request.url).searchParams.get("month"));
      if (!month.success) return error(400, "INVALID_INPUT", "Invalid review month");
      const details = sources(current()!.id);
      return HttpResponse.json(
        buildFinanceReview(
          month.data,
          { documents: details.map((d) => d.document), settlements: [] },
          details.filter((d) => d.document.kind === "kb-bank-pdf"),
          view(current()!.id),
          new Date().toISOString(),
          transactions.list(current()!.id),
        ),
        { headers },
      );
    }),
    http.get(
      "*/api/finance/business/classification",
      ({ request }) => access(request) ?? HttpResponse.json(view(current()!.id), { headers }),
    ),
    http.post("*/api/finance/business/classification", async ({ request }) => {
      const denied = access(request);
      if (denied) return denied;
      const actor = current()!.id;
      let body;
      try {
        body = await request.json();
      } catch {
        return error(400, "INVALID_INPUT", "Invalid request");
      }
      const changed = access(request);
      if (changed || current()!.id !== actor)
        return changed ?? error(403, "FORBIDDEN", "Session changed");
      const parsed = classificationCommandSchema.safeParse(body);
      if (!parsed.success) return error(400, "INVALID_INPUT", "Invalid command");
      const command = parsed.data,
        w = get(actor);
      const old = [...w.records.values()].find(
        (r) => r.command.operationId === command.operationId,
      );
      if (old)
        return JSON.stringify(old.command) === JSON.stringify(command)
          ? HttpResponse.json(view(actor), { headers })
          : error(409, "CONFLICT", "Operation differs");
      if (w.revision !== command.expectedRevision)
        return error(409, "CONFLICT", "Reload before saving");
      if (w.revision >= 10000) return error(503, "INTERNAL_ERROR", "History requires review");
      try {
        const restore =
          command.change.type === "restore"
            ? w.records.get(command.change.revision)?.state
            : undefined;
        if (command.change.type === "restore" && !restore)
          return error(404, "NOT_FOUND", "Revision unavailable");
        const next = applyClassification(
          w.state,
          sources(actor),
          command,
          restore,
          transactions.list(actor),
        );
        w.state = next;
        w.revision++;
        w.updatedAt = new Date().toISOString();
        w.records.set(w.revision, { command, state: structuredClone(next) });
        const c = command.change;
        w.history.unshift({
          revision: w.revision,
          createdAt: w.updatedAt,
          operationId: command.operationId,
          type: c.type,
          eventId: c.type === "edit" ? c.edit.eventId : "eventId" in c ? c.eventId : null,
        });
        return HttpResponse.json(view(actor), { headers });
      } catch {
        return error(400, "INVALID_INPUT", "Invalid allocation or source");
      }
    }),
  ];
}
