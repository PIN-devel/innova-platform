import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  atlasCreateCustomNodeRequestSchema,
  atlasCreateCustomNodeResponseSchema,
  atlasCreateEdgeRequestSchema,
  atlasDeleteEdgeResponseSchema,
  atlasDeleteNodeResponseSchema,
  atlasGraphEdgeSchema,
  atlasGraphNodeSchema,
  atlasGraphResponseSchema,
  atlasNodeIdSchema,
  atlasUpsertNodeRequestSchema,
  toValidationErrorDetails,
} from "@innova/contracts";
import { AppError, apiErrorBody, invalidInput } from "@innova/auth-kit";
import type { AtlasRepository } from "../db/atlas.js";

const EDGE_ID_PATTERN = /^edge-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function atlasRoutes(
  app: FastifyInstance,
  {
    repository,
    requireAuth,
    allowedOrigins,
  }: {
    repository: AtlasRepository;
    requireAuth: (request: FastifyRequest) => Promise<void>;
    allowedOrigins: string[];
  },
) {
  app.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "no-store").header("Vary", "Cookie");
    await requireAuth(request);
    if (
      request.headers["x-expected-user"] !== request.authUser!.id ||
      (request.headers["sec-fetch-site"] === "cross-site" &&
        !allowedOrigins.includes(String(request.headers.origin)))
    ) {
      throw new AppError(403, "FORBIDDEN", "Session changed");
    }
    if (
      request.method !== "GET" &&
      (!allowedOrigins.includes(String(request.headers.origin)) ||
        request.headers["x-atlas-request"] !== "1" ||
        (request.method !== "DELETE" &&
          !request.headers["content-type"]?.startsWith("application/json")))
    ) {
      throw new AppError(403, "FORBIDDEN", "Origin not allowed");
    }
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
          ? invalidInput("Invalid Atlas request")
          : new AppError(500, "INTERNAL_ERROR", "Atlas operation failed");
    return reply.code(safe.statusCode).send(apiErrorBody(safe));
  });

  app.get("/graph", async (request) =>
    atlasGraphResponseSchema.parse(await repository.getGraph(request.authUser!.id)),
  );

  app.post("/nodes", async (request, reply) => {
    const parsed = atlasCreateCustomNodeRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw invalidInput(
        "Invalid Atlas node request",
        toValidationErrorDetails(parsed.error, request.body),
      );
    }
    const created = await repository.createCustomNode(request.authUser!.id, parsed.data);
    return reply.code(201).send(atlasCreateCustomNodeResponseSchema.parse(created));
  });

  app.put<{ Params: { nodeId: string } }>("/nodes/:nodeId", async (request) => {
    const idParsed = atlasNodeIdSchema.safeParse(request.params.nodeId);
    if (!idParsed.success) {
      throw new AppError(404, "NOT_FOUND", "Atlas node not found");
    }
    const parsed = atlasUpsertNodeRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw invalidInput(
        "Invalid Atlas node update",
        toValidationErrorDetails(parsed.error, request.body),
      );
    }
    return atlasGraphNodeSchema.parse(
      await repository.upsertNode(request.authUser!.id, idParsed.data, parsed.data),
    );
  });

  app.delete<{ Params: { nodeId: string } }>("/nodes/:nodeId", async (request) => {
    const idParsed = atlasNodeIdSchema.safeParse(request.params.nodeId);
    if (!idParsed.success) {
      throw new AppError(404, "NOT_FOUND", "Atlas node not found");
    }
    return atlasDeleteNodeResponseSchema.parse(
      await repository.deleteCustomNode(request.authUser!.id, idParsed.data),
    );
  });

  app.post("/edges", async (request, reply) => {
    const parsed = atlasCreateEdgeRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw invalidInput(
        "Invalid Atlas edge request",
        toValidationErrorDetails(parsed.error, request.body),
      );
    }
    const created = await repository.createEdge(request.authUser!.id, parsed.data);
    return reply.code(201).send(atlasGraphEdgeSchema.parse(created));
  });

  app.delete<{ Params: { edgeId: string } }>("/edges/:edgeId", async (request) => {
    if (!EDGE_ID_PATTERN.test(request.params.edgeId)) {
      if (request.params.edgeId.startsWith("edge-")) {
        return atlasDeleteEdgeResponseSchema.parse(
          await repository.deleteEdge(request.authUser!.id, request.params.edgeId),
        );
      }
      throw new AppError(404, "NOT_FOUND", "Atlas edge not found");
    }
    return atlasDeleteEdgeResponseSchema.parse(
      await repository.deleteEdge(request.authUser!.id, request.params.edgeId),
    );
  });
}
