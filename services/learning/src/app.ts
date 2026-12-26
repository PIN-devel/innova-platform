import Fastify, {
  LogController,
  type FastifyBaseLogger,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import cookie from "@fastify/cookie";
import jwt from "@fastify/jwt";
import { randomUUID } from "node:crypto";
import {
  AUTH_COOKIE_NAME,
  AppError,
  apiErrorBody,
  createApprovedAuthGuard,
  createApplicationLogger,
  createCachedUserLookup,
  createRuntimeCacheStore,
  invalidInput,
  READINESS_TIMEOUT_MS,
  runReadinessCheck,
  type CacheStore,
  type DeadLetterSink,
} from "@innova/auth-kit";
import { createDatabase } from "./db/client.js";
import { createUserLookup, type UserLookup } from "./db/users.js";
import { createAtlasRepository, type AtlasRepository } from "./db/atlas.js";
import { atlasRoutes } from "./routes/atlas.js";
import { internalEventRoutes } from "./routes/internal-events.js";

const fastifyBadRequestCodes = new Set([
  "FST_ERR_VALIDATION",
  "FST_ERR_CTP_INVALID_JSON",
  "FST_ERR_CTP_INVALID_JSON_BODY",
  "FST_ERR_CTP_EMPTY_JSON_BODY",
  "FST_ERR_CTP_BODY_TOO_LARGE",
]);

function resolveAllowedOrigins(): string[] {
  return (
    process.env.LEARNING_ALLOWED_ORIGINS ??
    process.env.ALLOWED_ORIGINS ??
    "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174"
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

/**
 * Learning (IT Atlas) service: `/api/atlas/**` only.
 * Every other `/api/*` path returns the shared NOT_FOUND error. User state comes
 * from the auth service's `UserLookup` on every request; this service never writes user data.
 */
export function buildApp({
  logger = createApplicationLogger(),
  userLookup,
  cacheStore,
  internalEventToken = process.env.INTERNAL_EVENT_TOKEN,
  deadLetterSink,
  readinessCheck,
  readinessTimeoutMs = READINESS_TIMEOUT_MS,
  atlasRepository,
  atlasAllowedOrigins = resolveAllowedOrigins(),
  jwtSecret = process.env.JWT_SECRET,
}: {
  logger?: false | FastifyBaseLogger;
  userLookup?: UserLookup;
  cacheStore?: CacheStore;
  internalEventToken?: string;
  deadLetterSink?: DeadLetterSink;
  readinessCheck?: (signal: AbortSignal) => Promise<unknown>;
  readinessTimeoutMs?: number;
  atlasRepository?: AtlasRepository;
  atlasAllowedOrigins?: string[];
  jwtSecret?: string;
} = {}) {
  if (!jwtSecret || jwtSecret.length < 32)
    throw new Error("JWT_SECRET must be set to at least 32 characters");

  const app = Fastify({
    logger: false,
    loggerInstance: logger || undefined,
    genReqId: () => randomUUID(),
    logController: new LogController({ disableRequestLogging: true }),
    ajv: { customOptions: { coerceTypes: false } },
  });

  app.register(cookie);
  app.register(jwt, { secret: jwtSecret, cookie: { cookieName: AUTH_COOKIE_NAME, signed: false } });
  app.decorateRequest("authUser", null);

  // Tests inject every dependency and need no database or auth-service connection.
  const activeCacheStore = cacheStore ?? createRuntimeCacheStore();
  const db = userLookup && atlasRepository ? undefined : createDatabase();
  const rawUsers =
    userLookup ??
    createUserLookup({
      signSessionToken: (userId) => app.jwt.sign({ sub: userId }),
    });
  const users =
    userLookup && !cacheStore
      ? rawUsers
      : createCachedUserLookup({
          delegate: rawUsers,
          cacheStore: activeCacheStore,
          logger: logger || undefined,
        });
  const atlas = atlasRepository ?? createAtlasRepository(db!);

  const checkReadiness =
    readinessCheck ??
    (db
      ? async (signal: AbortSignal) => {
          await db.$client.query("select 1", [], { fetchOptions: { signal } });
        }
      : async () => {
          throw new Error("Database is not configured for readiness checks");
        });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send(apiErrorBody(error));
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      fastifyBadRequestCodes.has(String(error.code))
    ) {
      const mapped = invalidInput("Invalid request");
      return reply.code(mapped.statusCode).send(apiErrorBody(mapped));
    }
    request.log.error(
      { event: "app.error", errorCode: "INTERNAL_ERROR", statusCode: 500, err: error },
      "unexpected application error",
    );
    const internal = new AppError(500, "INTERNAL_ERROR", "Internal server error");
    return reply.code(internal.statusCode).send(apiErrorBody(internal));
  });

  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Request-Id", request.id);
  });

  app.addHook("onResponse", async (request, reply) => {
    if (request.routeOptions.url === "/health" || request.routeOptions.url === "/api/health")
      return;
    const routePath = request.routeOptions.url;
    const path = routePath && routePath !== "*" ? routePath : (request.url.split("?", 1)[0] ?? "/");
    request.log.info(
      {
        event: "http.request.completed",
        method: request.method,
        path,
        statusCode: reply.statusCode,
        durationMs: reply.elapsedTime,
      },
      "HTTP request completed",
    );
  });

  app.setNotFoundHandler((request, reply) => {
    const pathname = request.url.split("?", 1)[0] ?? "";
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      throw new AppError(404, "NOT_FOUND", "API route not found");
    }
    return reply.code(404).send({ message: "Route not found" });
  });

  const handleHealth = async () => ({ status: "ok" });
  app.get("/health", handleHealth);
  app.get("/api/health", handleHealth);

  const handleReady = async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await runReadinessCheck(checkReadiness, readinessTimeoutMs);
      return { status: "ready" };
    } catch (error) {
      const reason =
        error instanceof Error && error.name === "TimeoutError" ? "timeout" : "check_failed";
      request.log.error({ event: "app.readiness.failed", reason }, "readiness check failed");
      return reply.code(503).send({ status: "not_ready" });
    }
  };
  app.get("/ready", handleReady);
  app.get("/api/ready", handleReady);

  const requireAuth = createApprovedAuthGuard(users);
  app.register(atlasRoutes, {
    prefix: "/api/atlas",
    repository: atlas,
    requireAuth,
    allowedOrigins: atlasAllowedOrigins,
  });
  app.register(internalEventRoutes, {
    prefix: "/internal/events",
    cacheStore: activeCacheStore,
    internalToken: internalEventToken,
    deadLetterSink,
  });

  return app;
}
