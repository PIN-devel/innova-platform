import { ExamBankSchema, toValidationErrorDetails } from "@innova/contracts";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { DEFAULT_EXAM_BANK_ID, type ExamRepository } from "../db/exam.js";
import { AppError, invalidInput } from "@innova/auth-kit";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const examRoutes: FastifyPluginAsync<{
  repository: ExamRepository;
  requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
}> = async (app, { repository, requireAuth }) => {
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("Cache-Control", "no-store").header("Vary", "Cookie");
  });
  app.addHook("preHandler", requireAuth);

  app.get("/banks/default", async () => {
    const record = await repository.find(DEFAULT_EXAM_BANK_ID);
    if (!record) throw new AppError(404, "NOT_FOUND", "Default exam bank is not seeded");
    return record;
  });

  app.get<{ Params: { id: string } }>("/banks/:id", async (request) => {
    const record = await repository.find(request.params.id);
    if (!record) throw new AppError(404, "NOT_FOUND", "Exam bank not found");
    return record;
  });

  app.post<{ Querystring: { replaceBankId?: string } }>("/banks", async (request, reply) => {
    const rawReplace = request.query.replaceBankId;
    if (
      rawReplace !== undefined &&
      rawReplace !== DEFAULT_EXAM_BANK_ID &&
      !uuidPattern.test(rawReplace)
    ) {
      throw invalidInput("Invalid replaceBankId", [
        { field: "replaceBankId", reason: "invalid_format" },
      ]);
    }
    const parsed = ExamBankSchema.safeParse(request.body);
    if (!parsed.success)
      throw invalidInput("Invalid exam bank", toValidationErrorDetails(parsed.error, request.body));
    const replaceBankId =
      rawReplace && rawReplace !== DEFAULT_EXAM_BANK_ID ? rawReplace : undefined;
    return reply
      .code(201)
      .send(await repository.create(parsed.data, replaceBankId ? { replaceBankId } : undefined));
  });
};
