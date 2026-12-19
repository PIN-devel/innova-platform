import { financeMockOrigin } from "./finance-request-origin.ts";
import { http, HttpResponse } from "msw";
import {
  pdfAttemptStartSchema,
  pdfPasswordSaveSchema,
  pdfAttemptUseSchema,
  type AuthUser,
  type PdfAttemptStart,
} from "@innova/contracts";
// Synthetic development adapter only. Real encryption/locking is tested in the API.
export function createFinancePdfPasswordHandlers(
  current: () => AuthUser | null,
  verify: (password: string) => boolean,
) {
  const records = new Map<
      string,
      {
        revision: number;
        secret: string | null;
        updatedAt: string | null;
        rateAt: number;
        rateCount: number;
      }
    >(),
    attempts = new Map<
      string,
      {
        owner: string;
        session: string;
        purpose: PdfAttemptStart["purpose"];
        revision: number;
        expires: number;
        reauth: number;
        used: boolean;
        result: number | null;
      }
    >();
  let previous: AuthUser | null = null,
    sessionId = "";
  const session = () => {
    const user = current();
    if (user !== previous) {
      previous = user;
      sessionId = crypto.randomUUID();
    }
    return sessionId;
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
  const own = (owner: string) => {
    let row = records.get(owner);
    if (!row) {
      row = { revision: 0, secret: null, updatedAt: null, rateAt: Date.now(), rateCount: 0 };
      records.set(owner, row);
    }
    return row;
  };
  const recent = (owner: string) =>
    Math.max(
      0,
      ...[...attempts.values()]
        .filter(
          (a) =>
            a.owner === owner &&
            a.session === session() &&
            a.reauth > Date.now() - 300000 &&
            a.expires > Date.now(),
        )
        .map((a) => a.reauth),
    );
  const status = (owner: string) => {
    const row = own(owner);
    return {
      stored: row.secret !== null,
      revision: row.revision,
      updatedAt: row.updatedAt,
      available: true,
      canUse: row.secret !== null,
      reauthRequired: !recent(owner),
    };
  };
  const handlers = [
    http.get(
      "*/api/finance/pdf-password/status",
      ({ request }) => access(request) ?? HttpResponse.json(status(current()!.id), { headers }),
    ),
    http.post("*/api/finance/pdf-password/attempts", async ({ request }) => {
      const denied = access(request);
      if (denied) return denied;
      const actor = current()!.id,
        started = session();
      let body;
      try {
        body = await request.json();
      } catch {
        return error(400, "INVALID_INPUT", "Invalid attempt");
      }
      const switched = access(request);
      if (switched || actor !== current()!.id || started !== session())
        return switched ?? error(403, "FORBIDDEN", "Session changed");
      const parsed = pdfAttemptStartSchema.safeParse(body);
      if (!parsed.success) return error(400, "INVALID_INPUT", "Invalid attempt");
      const input = parsed.data,
        row = own(actor),
        key = actor + ":" + input.attemptId,
        old = attempts.get(key);
      if (old) {
        if (
          old.purpose === input.purpose &&
          old.revision === input.expectedRevision &&
          old.session === started &&
          !old.used &&
          old.expires > Date.now() &&
          old.reauth > Date.now() - 300000
        )
          return HttpResponse.json(
            {
              attemptId: input.attemptId,
              revision: old.revision,
              expiresAt: new Date(old.expires).toISOString(),
              expiresInMs: Math.max(0, old.expires - Date.now()),
            },
            { headers },
          );
        return error(409, "CONFLICT", "Attempt exists");
      }
      if (row.revision !== input.expectedRevision)
        return error(409, "CONFLICT", "Revision changed");
      if (Date.now() - row.rateAt >= 300000) {
        row.rateAt = Date.now();
        row.rateCount = 0;
      }
      if (row.rateCount >= 5) return error(429, "RATE_LIMITED", "Try again after five minutes");
      row.rateCount++;
      const fresh = recent(actor),
        a = {
          owner: actor,
          session: started,
          purpose: input.purpose,
          revision: input.expectedRevision,
          expires: Date.now() + 600000,
          reauth: 0,
          used: false,
          result: null,
        };
      attempts.set(key, a);
      if (!fresh && (!input.accountPassword || !verify(input.accountPassword)))
        return error(401, "INVALID_CREDENTIALS", "Account confirmation required");
      a.reauth = fresh || Date.now();
      return HttpResponse.json(
        {
          attemptId: input.attemptId,
          revision: a.revision,
          expiresAt: new Date(a.expires).toISOString(),
          expiresInMs: Math.max(0, a.expires - Date.now()),
        },
        { headers },
      );
    }),
    ...(["save", "reveal", "delete", "rotate"] as const).map((action) =>
      http.post(`*/api/finance/pdf-password/${action}`, async ({ request }) => {
        const denied = access(request);
        if (denied) return denied;
        const owner = current()!.id,
          started = session();
        let body;
        try {
          body = await request.json();
        } catch {
          return error(400, "INVALID_INPUT", "Invalid request");
        }
        const switched = access(request);
        if (switched || owner !== current()!.id || started !== session())
          return switched ?? error(403, "FORBIDDEN", "Session changed");
        const parsed =
          action === "save"
            ? pdfPasswordSaveSchema.safeParse(body)
            : pdfAttemptUseSchema.safeParse(body);
        if (!parsed.success) return error(400, "INVALID_INPUT", "Invalid request");
        const a = attempts.get(owner + ":" + parsed.data.attemptId),
          row = own(owner),
          purpose = action === "reveal" ? "use" : action;
        if (
          !a ||
          a.session !== started ||
          a.purpose !== purpose ||
          a.expires <= Date.now() ||
          a.reauth <= Date.now() - 300000 ||
          a.revision !== parsed.data.expectedRevision
        )
          return error(409, "CONFLICT", "Attempt unavailable");
        if (a.used) {
          if (
            (action === "save" &&
              a.result === row.revision &&
              row.secret === (parsed.data as { secret?: string }).secret) ||
            (action === "delete" && row.secret === null)
          )
            return HttpResponse.json(status(owner), { headers });
          return error(409, "CONFLICT", "Attempt consumed");
        }
        if (row.revision !== a.revision) return error(409, "CONFLICT", "Revision changed");
        if (action === "reveal") {
          if (row.secret === null) return error(409, "CONFLICT", "No saved password");
          a.used = true;
          return HttpResponse.json({ secret: row.secret, revision: row.revision }, { headers });
        }
        if (action === "save") {
          if (!("secret" in parsed.data) || typeof parsed.data.secret !== "string")
            return error(400, "INVALID_INPUT", "Invalid password");
          row.secret = parsed.data.secret;
          row.revision++;
        } else if (action === "delete") {
          if (row.secret !== null) row.revision++;
          row.secret = null;
        } else {
          if (row.secret === null) return error(409, "CONFLICT", "No saved password");
          row.revision++;
        }
        row.updatedAt = new Date().toISOString();
        a.used = true;
        a.result = row.revision;
        return HttpResponse.json(status(owner), { headers });
      }),
    ),
  ];
  return {
    handlers,
    leaseValid(owner: string, revision: number, id: string) {
      const row = own(owner),
        a = attempts.get(owner + ":" + id);
      return (
        !!a &&
        a.owner === owner &&
        a.session === session() &&
        a.purpose === "use" &&
        a.used &&
        a.expires > Date.now() &&
        a.revision === revision &&
        row.revision === revision &&
        row.secret !== null
      );
    },
  };
}
