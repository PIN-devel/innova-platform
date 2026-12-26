import { createFinanceRawHandlers } from "./finance-raw-handlers.ts";
import { createAtlasHandlers, resetAtlasMock } from "./atlas-handlers.ts";
import {
  aiChatStreamRequestSchema,
  authResponseSchema,
  adminApprovalResponseSchema,
  adminRejectionResponseSchema,
  apiErrorResponseSchema,
  loginRequestSchema,
  pendingUsersResponseSchema,
  signupRequestSchema,
  toValidationErrorDetails,
} from "@innova/contracts";
import type { ApiErrorCode, AuthUser, ValidationErrorDetail } from "@innova/contracts";
import { http, HttpResponse } from "msw";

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
  resetAtlasMock();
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

export const handlers = [
  ...createFinanceRawHandlers(
    () => currentMockUser,
    (password) => !!currentMockUser && mockUsers.get(currentMockUser.email)?.password === password,
  ),
  ...createAtlasHandlers(() => currentMockUser),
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
