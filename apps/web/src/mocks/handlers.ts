import { createFinanceRawHandlers } from "./finance-raw-handlers.ts";
import {
  aiChatStreamRequestSchema,
  authResponseSchema,
  adminApprovalResponseSchema,
  adminRejectionResponseSchema,
  apiErrorResponseSchema,
  ExamBankRecordSchema,
  ExamBankSchema,
  loginRequestSchema,
  pendingUsersResponseSchema,
  signupRequestSchema,
  toValidationErrorDetails,
} from "@innova/contracts";
import type {
  ApiErrorCode,
  AuthUser,
  ExamBankRecord,
  ValidationErrorDetail,
} from "@innova/contracts";
import { http, HttpResponse } from "msw";
import {
  CurriculumAnswerSubmissionSchema,
  CurriculumIdSchema,
  toCurriculumQuizQuestion,
  gradeCurriculumAnswer,
} from "@innova/contracts";
import { mockCurriculum } from "./curriculum.ts";

const seedBank = ExamBankSchema.parse({
  schema: "sap-drill-bank.v1",
  subject: "Exam Drill sample bank",
  source: "MSW synthetic sample",
  generatedAt: "2026-09-27T00:00:00.000Z",
  notes: "Synthetic content for exercising the Exam Drill interface.",
  concepts: Array.from({ length: 20 }, (_, index) => {
    const task = Math.floor(index / 2) + 1;
    const chapter = ((task - 1) % 4) + 1;
    return {
      id: `mock-concept-${index + 1}`,
      chapter,
      deck: "Synthetic sample",
      term: `Sample concept ${index + 1}`,
      definition: `Synthetic definition for sample concept ${index + 1}.`,
      rationale: "This placeholder exists only to exercise the local mock interface.",
      mcqStem: `Which option identifies sample concept ${index + 1}?`,
      mcqChoices: [
        `Sample concept ${index + 1}`,
        "Unrelated sample option A",
        "Unrelated sample option B",
      ],
      mcqAnswerIndex: 0,
      trap: `Sample concept ${index + 1} is a synthetic placeholder.`,
      trapAnswer: true,
      trapWhy: "The sample statement is marked true for this synthetic exercise.",
      tags: [`T${task}.1`],
    };
  }),
  scenarios: Array.from({ length: 10 }, (_, index) => {
    const task = index + 1;
    const chapter = ((task - 1) % 4) + 1;
    return {
      id: `mock-scenario-${task}`,
      chapter,
      stem: `Synthetic scenario ${task}: choose the placeholder response for this sample task.`,
      choices: ["Sample response A", "Sample response B", "Sample response C"],
      answerIndex: 0,
      rationale: "This synthetic answer is provided only for local UI testing.",
      tags: [`T${task}.1`],
    };
  }),
});

const createInitialBanks = () =>
  new Map<string, ExamBankRecord>([
    ["aws-sap", ExamBankRecordSchema.parse({ id: "aws-sap", bank: seedBank })],
  ]);

let banks = createInitialBanks();

const headers = { "Cache-Control": "no-store", Vary: "Cookie" };

const defaultMockUser: AuthUser = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "test@example.com",
  approvalStatus: "approved",
  role: "member",
};
type MockCredential = { user: AuthUser; password: string };
let mockUsers = new Map<string, MockCredential>();
let currentMockUser: AuthUser | null = null;

export function resetAuthMock(
  seedUsers: MockCredential[] = [{ user: defaultMockUser, password: "password123" }],
) {
  mockUsers = new Map(
    seedUsers.map(({ user, password }) => [user.email, { user: { ...user }, password }]),
  );
  currentMockUser = null;
  banks = createInitialBanks();
}

resetAuthMock();

function apiError(
  status: number,
  code: ApiErrorCode,
  message: string,
  details?: ValidationErrorDetail[],
) {
  const body = apiErrorResponseSchema.parse({
    error: { code, message, ...(details ? { details } : {}) },
  });
  return HttpResponse.json(body, { status, headers });
}

function authSuccess(user: AuthUser, status = 200) {
  return HttpResponse.json(authResponseSchema.parse({ user }), { status, headers });
}

function curriculumAccess() {
  if (!currentMockUser) return apiError(401, "UNAUTHORIZED", "Authentication required");
  if (currentMockUser.approvalStatus === "rejected")
    return apiError(403, "SIGNUP_REJECTED", "Signup request was rejected");
  if (currentMockUser.approvalStatus !== "approved")
    return apiError(403, "APPROVAL_PENDING", "Account approval is pending");
}
function validCurriculumIds(...values: unknown[]) {
  return values.every((value) => CurriculumIdSchema.safeParse(value).success);
}
function mockChapter(subject: unknown, chapter: unknown) {
  return subject === mockCurriculum.subject.id && chapter === mockCurriculum.chapters[0].id;
}

export const handlers = [
  ...createFinanceRawHandlers(
    () => currentMockUser,
    (password) => !!currentMockUser && mockUsers.get(currentMockUser.email)?.password === password,
  ),
  http.get(
    "*/api/curriculum/subjects",
    () =>
      curriculumAccess() ?? HttpResponse.json({ subjects: [mockCurriculum.subject] }, { headers }),
  ),
  http.get(
    "*/api/curriculum/subjects/:subjectId",
    ({ params }) =>
      curriculumAccess() ??
      (!validCurriculumIds(params.subjectId)
        ? apiError(400, "INVALID_INPUT", "Invalid Curriculum identifier")
        : params.subjectId === mockCurriculum.subject.id
          ? HttpResponse.json(mockCurriculum.subject, { headers })
          : apiError(404, "NOT_FOUND", "Curriculum Subject not found")),
  ),
  http.get(
    "*/api/curriculum/subjects/:subjectId/chapters",
    ({ params }) =>
      curriculumAccess() ??
      (!validCurriculumIds(params.subjectId)
        ? apiError(400, "INVALID_INPUT", "Invalid Curriculum identifier")
        : params.subjectId === mockCurriculum.subject.id
          ? HttpResponse.json(
              { subject: mockCurriculum.subject, chapters: mockCurriculum.chapters },
              { headers },
            )
          : apiError(404, "NOT_FOUND", "Curriculum Subject not found")),
  ),
  http.get("*/api/curriculum/subjects/:subjectId/chapters/:chapterId", ({ params }) => {
    const denied = curriculumAccess();
    if (denied) return denied;
    if (!validCurriculumIds(params.subjectId, params.chapterId))
      return apiError(400, "INVALID_INPUT", "Invalid Curriculum identifier");
    if (!mockChapter(params.subjectId, params.chapterId))
      return apiError(404, "NOT_FOUND", "Curriculum Chapter not found");
    const chapter = mockCurriculum.chapters[0]!;
    return HttpResponse.json(
      {
        subject: mockCurriculum.subject,
        chapter,
        sections: mockCurriculum.sections,
        sourceBlocks: chapter.readingOrder!.map((id) =>
          mockCurriculum.sourceBlocks.find((b) => b.id === id),
        ),
        knowledgePoints: mockCurriculum.knowledgePoints,
      },
      { headers },
    );
  }),
  http.get("*/api/curriculum/subjects/:subjectId/chapters/:chapterId/quiz", ({ params }) => {
    const denied = curriculumAccess();
    if (denied) return denied;
    if (!validCurriculumIds(params.subjectId, params.chapterId))
      return apiError(400, "INVALID_INPUT", "Invalid Curriculum identifier");
    if (!mockChapter(params.subjectId, params.chapterId))
      return apiError(404, "NOT_FOUND", "Curriculum Chapter not found");
    return HttpResponse.json(
      {
        subjectId: params.subjectId,
        chapterId: params.chapterId,
        questions: mockCurriculum.questions.map(toCurriculumQuizQuestion),
      },
      { headers },
    );
  }),
  http.post(
    "*/api/curriculum/subjects/:subjectId/chapters/:chapterId/questions/:questionId/grade",
    async ({ params, request }) => {
      const denied = curriculumAccess();
      if (denied) return denied;
      if (!validCurriculumIds(params.subjectId, params.chapterId, params.questionId))
        return apiError(400, "INVALID_INPUT", "Invalid Curriculum identifier");
      if (!mockChapter(params.subjectId, params.chapterId))
        return apiError(404, "NOT_FOUND", "Curriculum Chapter not found");
      const question = mockCurriculum.questions.find((q) => q.id === params.questionId);
      if (!question) return apiError(404, "NOT_FOUND", "Curriculum Question not found");
      try {
        const parsed = CurriculumAnswerSubmissionSchema.safeParse(await request.json());
        if (!parsed.success) return apiError(400, "INVALID_INPUT", "Invalid Curriculum answer");
        return HttpResponse.json(gradeCurriculumAnswer(question, parsed.data), { headers });
      } catch {
        return apiError(400, "INVALID_INPUT", "Answer does not match the question");
      }
    },
  ),
  http.get(
    "*/api/curriculum/subjects/:subjectId/chapters/:chapterId/blocks/:blockId/assets/:index",
    ({ params }) => {
      const denied = curriculumAccess();
      if (denied) return denied;
      if (!validCurriculumIds(params.subjectId, params.chapterId, params.blockId))
        return apiError(400, "INVALID_INPUT", "Invalid Curriculum identifier");
      return apiError(404, "NOT_FOUND", "Private asset is unavailable in this runtime");
    },
  ),
  http.post("*/api/auth/signup", async ({ request }) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError(400, "INVALID_INPUT", "Invalid signup input");
    }
    const parsed = signupRequestSchema.safeParse(body);
    if (!parsed.success)
      return apiError(
        400,
        "INVALID_INPUT",
        "Invalid signup input",
        toValidationErrorDetails(parsed.error, body),
      );
    if (mockUsers.has(parsed.data.email))
      return apiError(409, "EMAIL_ALREADY_EXISTS", "Email already exists");
    const user: AuthUser = {
      id: crypto.randomUUID(),
      email: parsed.data.email,
      approvalStatus: "pending",
      role: "member",
    };
    mockUsers.set(user.email, { user, password: parsed.data.password });
    currentMockUser = user;
    return authSuccess(user, 201);
  }),

  http.post("*/api/auth/login", async ({ request }) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError(400, "INVALID_INPUT", "Invalid login input");
    }
    const parsed = loginRequestSchema.safeParse(body);
    if (!parsed.success)
      return apiError(
        400,
        "INVALID_INPUT",
        "Invalid login input",
        toValidationErrorDetails(parsed.error, body),
      );
    const credential = mockUsers.get(parsed.data.email);
    if (!credential || credential.password !== parsed.data.password) {
      return apiError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }
    currentMockUser = credential.user;
    return authSuccess(credential.user);
  }),

  http.get("*/api/auth/me", () =>
    currentMockUser
      ? authSuccess(currentMockUser)
      : apiError(401, "UNAUTHORIZED", "Authentication required"),
  ),

  http.post("*/api/auth/logout", () => {
    currentMockUser = null;
    return new HttpResponse(null, { status: 204, headers });
  }),

  http.get("*/api/admin/users/pending", () => {
    if (!currentMockUser) return apiError(401, "UNAUTHORIZED", "Authentication required");
    if (currentMockUser.role !== "admin")
      return apiError(403, "FORBIDDEN", "Administrator access required");
    if (currentMockUser.approvalStatus === "rejected")
      return apiError(403, "SIGNUP_REJECTED", "Signup request was rejected");
    const users = [...mockUsers.values()]
      .map(({ user }) => user)
      .filter((user) => user.approvalStatus === "pending")
      .map(({ id, email, approvalStatus }) => ({ id, email, approvalStatus }));
    return HttpResponse.json(pendingUsersResponseSchema.parse({ users }), { headers });
  }),

  http.post("*/api/admin/users/:id/approve", ({ params }) => {
    if (!currentMockUser) return apiError(401, "UNAUTHORIZED", "Authentication required");
    if (currentMockUser.role !== "admin")
      return apiError(403, "FORBIDDEN", "Administrator access required");
    if (currentMockUser.approvalStatus === "rejected")
      return apiError(403, "SIGNUP_REJECTED", "Signup request was rejected");
    const credential = [...mockUsers.values()].find(({ user }) => user.id === String(params.id));
    if (!credential) return apiError(404, "NOT_FOUND", "User not found");
    if (credential.user.approvalStatus === "rejected")
      return apiError(409, "BUSINESS_RULE_VIOLATION", "Only pending users can be approved");
    credential.user = { ...credential.user, approvalStatus: "approved" };
    if (currentMockUser.id === credential.user.id) currentMockUser = credential.user;
    return HttpResponse.json(adminApprovalResponseSchema.parse({ user: credential.user }), {
      headers,
    });
  }),

  http.post("*/api/admin/users/:id/reject", ({ params }) => {
    if (!currentMockUser) return apiError(401, "UNAUTHORIZED", "Authentication required");
    if (currentMockUser.role !== "admin")
      return apiError(403, "FORBIDDEN", "Administrator access required");
    if (currentMockUser.approvalStatus === "rejected")
      return apiError(403, "SIGNUP_REJECTED", "Signup request was rejected");
    const credential = [...mockUsers.values()].find(({ user }) => user.id === String(params.id));
    if (!credential) return apiError(404, "NOT_FOUND", "User not found");
    if (credential.user.approvalStatus !== "pending")
      return apiError(409, "BUSINESS_RULE_VIOLATION", "Only pending users can be rejected");
    credential.user = { ...credential.user, approvalStatus: "rejected" };
    if (currentMockUser.id === credential.user.id) currentMockUser = credential.user;
    return HttpResponse.json(adminRejectionResponseSchema.parse({ user: credential.user }), {
      headers,
    });
  }),

  http.get("*/api/exam/banks/:id", ({ params }) => {
    if (!currentMockUser) return apiError(401, "UNAUTHORIZED", "Authentication required");
    if (currentMockUser.approvalStatus === "rejected")
      return apiError(403, "SIGNUP_REJECTED", "Signup request was rejected");
    if (currentMockUser.approvalStatus !== "approved")
      return apiError(403, "APPROVAL_PENDING", "Account approval is pending");
    const id = String(params.id) === "default" ? "aws-sap" : String(params.id);
    const record = banks.get(id);
    return record
      ? HttpResponse.json(record, { headers })
      : apiError(404, "NOT_FOUND", "Exam bank not found");
  }),

  http.post("*/api/exam/banks", async ({ request }) => {
    if (!currentMockUser) return apiError(401, "UNAUTHORIZED", "Authentication required");
    if (currentMockUser.approvalStatus === "rejected")
      return apiError(403, "SIGNUP_REJECTED", "Signup request was rejected");
    if (currentMockUser.approvalStatus !== "approved")
      return apiError(403, "APPROVAL_PENDING", "Account approval is pending");
    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return apiError(400, "INVALID_INPUT", "Invalid exam bank");
    }

    const parsed = ExamBankSchema.safeParse(payload);
    if (!parsed.success) {
      return apiError(
        400,
        "INVALID_INPUT",
        "Invalid exam bank",
        toValidationErrorDetails(parsed.error, payload),
      );
    }

    const replaceBankId = new URL(request.url).searchParams.get("replaceBankId");
    if (replaceBankId && replaceBankId !== "aws-sap") {
      banks.delete(replaceBankId);
    }
    const record = ExamBankRecordSchema.parse({ id: crypto.randomUUID(), bank: parsed.data });
    banks.set(record.id, record);
    return HttpResponse.json(record, { status: 201, headers });
  }),

  http.post("*/api/ai/chat/stream", async ({ request }) => {
    if (!currentMockUser) return apiError(401, "UNAUTHORIZED", "Authentication required");
    if (currentMockUser.approvalStatus === "rejected")
      return apiError(403, "SIGNUP_REJECTED", "Signup request was rejected");
    if (currentMockUser.role !== "admin")
      return apiError(403, "FORBIDDEN", "Administrator access required");
    if (currentMockUser.approvalStatus !== "approved")
      return apiError(403, "APPROVAL_PENDING", "Account approval is pending");

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return apiError(400, "INVALID_INPUT", "Invalid chat stream payload");
    }

    const parsed = aiChatStreamRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return apiError(
        400,
        "INVALID_INPUT",
        "요청 데이터가 올바르지 않습니다.",
        toValidationErrorDetails(parsed.error, payload),
      );
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ type: "reasoning", delta: "모의 추론 중입니다..." })}\n\n`,
          ),
        );
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ type: "content", delta: "안녕하세요! 무엇을 도와드릴까요?" })}\n\n`,
          ),
        );
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "done" })}\n\n`));
        controller.close();
      },
    });

    return new HttpResponse(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }),

  http.all("*/api", () => apiError(404, "NOT_FOUND", "API route not found")),
  http.all("*/api/*", () => apiError(404, "NOT_FOUND", "API route not found")),
];
