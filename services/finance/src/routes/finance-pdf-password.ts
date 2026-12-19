import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  pdfAttemptStartSchema,
  pdfPasswordSaveSchema,
  pdfAttemptUseSchema,
  pdfAttemptSchema,
  pdfPasswordStatusSchema,
  pdfPasswordRevealSchema,
  toValidationErrorDetails,
} from "@innova/contracts";
import type { PdfPasswordRepository, PdfSecretContext } from "../db/finance-pdf-password.js";
import type { UserLookup } from "../db/users.js";
import {
  AUTH_COOKIE_NAME,
  AppError,
  apiErrorBody,
  createApprovedAuthGuard,
  invalidInput,
} from "@innova/auth-kit";
export async function financePdfPasswordRoutes(
  app: FastifyInstance,
  {
    repository,
    users,
    allowedOrigins,
  }: { repository: PdfPasswordRepository; users: UserLookup; allowedOrigins: string[] },
) {
  const requireAuth = createApprovedAuthGuard(users),
    context = (request: FastifyRequest): PdfSecretContext => ({
      owner: request.authUser!.id,
      sessionHash: createHash("sha256")
        .update(request.cookies[AUTH_COOKIE_NAME] ?? "")
        .digest("hex"),
      authTime: request.user.auth_time,
    });
  app.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "no-store").header("Vary", "Cookie");
    await requireAuth(request);
    if (
      request.headers["x-expected-user"] !== request.authUser!.id ||
      (request.headers["sec-fetch-site"] === "cross-site" &&
        !allowedOrigins.includes(String(request.headers.origin)))
    )
      throw new AppError(403, "FORBIDDEN", "Session changed");
    if (
      request.method !== "GET" &&
      (!allowedOrigins.includes(String(request.headers.origin)) ||
        request.headers["x-finance-request"] !== "1" ||
        !request.headers["content-type"]?.startsWith("application/json"))
    )
      throw new AppError(403, "FORBIDDEN", "Origin not allowed");
  });
  app.setErrorHandler((error, _request, reply) => {
    const malformed =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      String(error.code).startsWith("FST_ERR_CTP_");
    const safe =
      error instanceof AppError
        ? error
        : malformed
          ? invalidInput("Invalid PDF password request")
          : new AppError(500, "INTERNAL_ERROR", "PDF password operation unavailable");
    return reply.code(safe.statusCode).send(apiErrorBody(safe));
  });
  app.setNotFoundHandler((_request, reply) =>
    reply
      .header("Cache-Control", "no-store")
      .header("Vary", "Cookie")
      .code(404)
      .send({ error: { code: "NOT_FOUND", message: "PDF password route not found" } }),
  );
  app.get("/status", async (request) =>
    pdfPasswordStatusSchema.parse(await repository.status(context(request))),
  );
  app.post("/attempts", async (request) => {
    const parsed = pdfAttemptStartSchema.safeParse(request.body);
    if (!parsed.success)
      throw invalidInput(
        "Invalid PDF password attempt",
        toValidationErrorDetails(parsed.error, request.body),
      );
    const c = context(request);
    return pdfAttemptSchema.parse(
      await repository.begin(c, parsed.data, async (password) => {
        const user = await users.findById(c.owner);
        if (!user || user.approvalStatus !== "approved")
          throw new AppError(403, "FORBIDDEN", "Approval changed");
        if (!users.verifyPassword)
          throw new AppError(503, "INTERNAL_ERROR", "Password verification unavailable");
        let verified = false;
        try {
          verified = await users.verifyPassword(c.owner, password);
        } catch (err) {
          if (err instanceof AppError) throw err;
          throw new AppError(503, "INTERNAL_ERROR", "Password verification unavailable");
        }
        await requireAuth(request);
        return verified;
      }),
    );
  });
  app.post("/save", async (request) => {
    const parsed = pdfPasswordSaveSchema.safeParse(request.body);
    if (!parsed.success)
      throw invalidInput(
        "Invalid PDF password request",
        toValidationErrorDetails(parsed.error, request.body),
      );
    try {
      return pdfPasswordStatusSchema.parse(
        await repository.save(context(request), parsed.data, parsed.data.secret),
      );
    } finally {
      parsed.data.secret = "";
    }
  });
  app.post("/reveal", async (request) => {
    const parsed = pdfAttemptUseSchema.safeParse(request.body);
    if (!parsed.success)
      throw invalidInput(
        "Invalid PDF password attempt",
        toValidationErrorDetails(parsed.error, request.body),
      );
    const result = await repository.reveal(context(request), parsed.data);
    await requireAuth(request);
    return pdfPasswordRevealSchema.parse(result);
  });
  app.post("/delete", async (request) => {
    const parsed = pdfAttemptUseSchema.safeParse(request.body);
    if (!parsed.success)
      throw invalidInput(
        "Invalid PDF password request",
        toValidationErrorDetails(parsed.error, request.body),
      );
    return pdfPasswordStatusSchema.parse(await repository.remove(context(request), parsed.data));
  });
  app.post("/rotate", async (request) => {
    const parsed = pdfAttemptUseSchema.safeParse(request.body);
    if (!parsed.success)
      throw invalidInput(
        "Invalid PDF password request",
        toValidationErrorDetails(parsed.error, request.body),
      );
    return pdfPasswordStatusSchema.parse(await repository.rotate(context(request), parsed.data));
  });
}
