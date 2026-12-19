import { http, HttpResponse } from "msw";
import {
  manualSaveSchema,
  manualTransactionSchema,
  transactionDeleteSchema,
  financeExportSchema,
  type AuthUser,
  type ManualTransaction,
  type BusinessDetail,
  type ClassificationState,
} from "@innova/contracts";
import { financeMockOrigin } from "./finance-request-origin.ts";
import { zipSync, strToU8 } from "fflate";
type Workspace = {
  state: ClassificationState;
  revision: number;
  updatedAt: string | null;
  history: unknown[];
  records: Map<unknown, unknown>;
};
export function createFinanceTransactionMocks(
  current: () => AuthUser | null,
  sources: (owner: string) => BusinessDetail[],
  workspace: (owner: string) => Workspace,
  cleanSchedule: (owner: string, id: string) => number,
  rawDelete: (owner: string, file: string, sequence: number | null) => void,
) {
  const records = new Map<string, ManualTransaction[]>(),
    versions = new Map<string, number>(),
    tombstones = new Map<string, Set<string>>(),
    operations = new Map<string, string>();
  const list = (owner: string) => records.get(owner) ?? [],
    version = (owner: string) =>
      (versions.get(owner) ?? 0) + workspace(owner).revision + sources(owner).length,
    bump = (owner: string) => versions.set(owner, (versions.get(owner) ?? 0) + 1);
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
  const fileTransactions = (owner: string) =>
    sources(owner).flatMap((d) =>
      d.events.map((e) => ({
        id: e.id,
        documentId: d.document.id,
        date: e.occurredOn,
        description: e.description,
        kind: e.kind,
        amount: e.amount,
        source: d.document.kind === "kb-bank-pdf" ? ("bank" as const) : ("card" as const),
      })),
    );
  const read = (owner: string) => ({
    revision: version(owner),
    manual: list(owner),
    categories: workspace(owner).state.categories,
    fileTransactions: fileTransactions(owner),
    duplicateCandidates: list(owner)
      .map((m) => ({
        manualId: m.id,
        eventIds: fileTransactions(owner)
          .filter((e) => e.date === m.date && e.amount?.replace("-", "") === m.amount)
          .map((e) => e.id),
      }))
      .filter((c) => c.eventIds.length),
  });
  const impact = (owner: string, id: string) => {
    const m = list(owner).find((m) => m.id === id),
      d = sources(owner).find((d) => d.events.some((e) => e.id === id)),
      e = d?.events.find((e) => e.id === id);
    return !m && !e
      ? null
      : {
          id,
          source: m ? "manual" : d!.document.kind === "kb-bank-pdf" ? "bank" : "card",
          revision: version(owner),
          month: m?.date.slice(0, 7) ?? e?.occurredOn?.slice(0, 7) ?? null,
          affectedMonths: [
            ...new Set([
              ...(m ? [m.date.slice(0, 7)] : []),
              ...(d?.events.flatMap((ev) => (ev.occurredOn ? [ev.occurredOn.slice(0, 7)] : [])) ??
                []),
            ]),
          ].sort(),
          relatedEventIds:
            d?.events
              .filter(
                (x) => x.id !== id && x.rawSequence !== null && x.rawSequence === e?.rawSequence,
              )
              .map((x) => x.id) ?? [],
          scheduleCount: 0,
          rawRowRemoved: !!e?.rawSequence,
          warning:
            "앱에서 복원할 수 없습니다. 연결·원천·과거 이력을 정리합니다. 원본 파일·다운로드 사본·백업은 즉시 삭제되지 않습니다.",
        };
  };
  const parseJson = async (request: Request) => {
    try {
      return { ok: true as const, body: await request.json() };
    } catch {
      return { ok: false as const };
    }
  };
  const handlers = [
    http.get(
      "*/api/finance/transactions/",
      ({ request }) => access(request) ?? HttpResponse.json(read(current()!.id), { headers }),
    ),
    http.get("*/api/finance/transactions/:id/impact", ({ request, params }) => {
      const denied = access(request);
      if (denied) return denied;
      const value = impact(current()!.id, String(params.id));
      return value
        ? HttpResponse.json(value, { headers })
        : error(404, "NOT_FOUND", "Transaction unavailable");
    }),
    http.get("*/api/finance/transactions/:id/deletion", ({ request, params }) => {
      const denied = access(request);
      if (denied) return denied;
      const owner = current()!.id,
        id = String(params.id);
      return tombstones.get(owner)?.has(id)
        ? HttpResponse.json({ id, deleted: true, revision: version(owner) }, { headers })
        : error(404, "NOT_FOUND", "Deletion unavailable");
    }),
    http.post("*/api/finance/transactions/manual", async ({ request }) => {
      const denied = access(request);
      if (denied) return denied;
      const owner = current()!.id,
        json = await parseJson(request);
      if (!json.ok) return error(400, "INVALID_INPUT", "Invalid input");
      const input = manualSaveSchema.safeParse(json.body);
      if (access(request) || current()?.id !== owner)
        return error(403, "FORBIDDEN", "Session changed");
      if (!input.success) return error(400, "INVALID_INPUT", "Invalid input");
      const value = input.data,
        old = list(owner).find((t) => t.id === value.id),
        key = owner + value.operationId,
        previous = operations.get(key);
      if (previous)
        return previous === JSON.stringify(value) && old
          ? HttpResponse.json(old, { headers })
          : error(409, "CONFLICT", "Operation changed");
      if (tombstones.get(owner)?.has(value.id) || (old?.revision ?? 0) !== value.expectedRevision)
        return error(409, "CONFLICT", "Record changed");
      if (!workspace(owner).state.categories.some((c) => c.id === value.input.categoryId))
        return error(400, "INVALID_INPUT", "Unknown category");
      const now = new Date().toISOString(),
        next = manualTransactionSchema.parse({
          ...value.input,
          id: value.id,
          source: "manual",
          revision: value.expectedRevision + 1,
          createdAt: old?.createdAt ?? now,
          updatedAt: now,
        });
      records.set(owner, [next, ...list(owner).filter((t) => t.id !== value.id)]);
      workspace(owner).state.edits = workspace(owner).state.edits.filter(
        (e) => e.eventId !== value.id,
      );
      workspace(owner).revision++;
      bump(owner);
      operations.set(key, JSON.stringify(value));
      return HttpResponse.json(next, { headers });
    }),
    http.post("*/api/finance/transactions/delete", async ({ request }) => {
      const denied = access(request);
      if (denied) return denied;
      const owner = current()!.id,
        json = await parseJson(request);
      if (!json.ok) return error(400, "INVALID_INPUT", "Confirm deletion");
      const input = transactionDeleteSchema.safeParse(json.body);
      if (access(request) || current()?.id !== owner)
        return error(403, "FORBIDDEN", "Session changed");
      if (!input.success) return error(400, "INVALID_INPUT", "Confirm deletion");
      const value = input.data,
        key = owner + value.operationId,
        previous = operations.get(key);
      if (previous && previous !== JSON.stringify(value))
        return error(409, "CONFLICT", "Operation differs");
      if (tombstones.get(owner)?.has(value.id))
        return HttpResponse.json(
          { id: value.id, deleted: true, revision: version(owner) },
          { headers },
        );
      if (value.expectedRevision !== version(owner)) return error(409, "CONFLICT", "Preview again");
      if (!impact(owner, value.id)) return error(404, "NOT_FOUND", "Unavailable");
      const d = sources(owner).find((d) => d.events.some((e) => e.id === value.id)),
        event = d?.events.find((e) => e.id === value.id);
      if (d && event) {
        rawDelete(owner, d.document.rawFileId, event.rawSequence);
        d.events = d.events.filter((e) => e.id !== value.id);
        for (const e of d.events) {
          if (event.rawSequence !== null && e.rawSequence === event.rawSequence) {
            e.rawSequence = null;
            e.sourcePage = null;
            e.sourceRow = null;
            e.description = "연결된 원천 행 삭제";
            e.counterparty = null;
            e.reason = "user-deleted";
            e.status = "needs-review";
          }
          if (d.document.kind === "kb-bank-pdf") e.balance = null;
        }
        d.document.eventCount = d.events.length;
        d.document.reasons = [...new Set([...d.document.reasons, "user-deleted" as const])];
        d.document.period.coverage = "unknown";
        d.document.period.fullCalendarMonth = false;
        for (const key of Object.keys(d.document.totals) as (keyof typeof d.document.totals)[])
          d.document.totals[key] = null;
      }
      records.set(
        owner,
        list(owner).filter((m) => m.id !== value.id),
      );
      const w = workspace(owner);
      w.state.edits = w.state.edits.filter(
        (e) => e.eventId !== value.id && e.refundOf !== value.id,
      );
      w.history = [];
      w.records.clear();
      w.revision++;
      cleanSchedule(owner, value.id);
      let deleted = tombstones.get(owner);
      if (!deleted) {
        deleted = new Set();
        tombstones.set(owner, deleted);
      }
      deleted.add(value.id);
      bump(owner);
      operations.set(key, JSON.stringify(value));
      return HttpResponse.json(
        { id: value.id, deleted: true, revision: version(owner) },
        { headers },
      );
    }),
    http.post("*/api/finance/transactions/export", async ({ request }) => {
      const denied = access(request);
      if (denied) return denied;
      const owner = current()!.id,
        json = await parseJson(request);
      if (!json.ok) return error(400, "INVALID_INPUT", "Choose up to 12 months");
      const input = financeExportSchema.safeParse(json.body);
      if (access(request) || current()?.id !== owner)
        return error(403, "FORBIDDEN", "Session changed");
      if (!input.success) return error(400, "INVALID_INPUT", "Choose up to 12 months");
      // MSW uses a deliberately small synthetic workbook; real export formatting,
      // source privacy, precision and control totals are verified in API tests.
      const esc = (s: string) =>
          s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;"),
        sheets = ["안내", "거래 상세", "분할 내역", "월별 요약"],
        files: Record<string, Uint8Array> = {};
      files["[Content_Types].xml"] = strToU8(
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
      );
      files["_rels/.rels"] = strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      );
      files["xl/workbook.xml"] = strToU8(
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join("")}</sheets></workbook>`,
      );
      files["xl/_rels/workbook.xml.rels"] = strToU8(
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="r${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
      );
      sheets.forEach((name, i) => {
        const rows =
          i === 1
            ? list(owner)
                .filter(
                  (t) =>
                    t.date.slice(0, 7) >= input.data.from && t.date.slice(0, 7) <= input.data.to,
                )
                .map((t) => [
                  t.id,
                  "수기",
                  t.type,
                  t.date,
                  t.description,
                  t.amount,
                  input.data.includeNotes ? t.note : "",
                ])
            : [[name, "MSW 합성 자료; 운영 검증 아님"]];
        files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(
          `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((row, index) => `<row r="${index + 1}">${row.map((v) => `<c t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join("")}</row>`).join("")}</sheetData></worksheet>`,
        );
      });
      return new HttpResponse(zipSync(files) as BodyInit, {
        headers: {
          ...headers,
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        },
      });
    }),
  ];
  return { handlers, list };
}
