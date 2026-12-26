import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import {
  adminApprovalResponseSchema,
  adminRejectionResponseSchema,
  apiErrorResponseSchema,
  authResponseSchema,
  pendingUsersResponseSchema,
} from "@innova/contracts";
import { setupServer } from "msw/node";
import { handlers, resetAuthMock } from "../../src/mocks/handlers.ts";

const server = setupServer(...handlers);
const baseUrl = "http://localhost";

before(() => server.listen({ onUnhandledRequest: "error" }));
after(() => server.close());
beforeEach(() => resetAuthMock());

function authRequest(path, method = "GET", body) {
  return fetch(`${baseUrl}/api/auth${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
}

async function errorCode(response) {
  return apiErrorResponseSchema.parse(await response.json()).error.code;
}

test("MSW signup validates, prevents duplicates, auto-authenticates, and resets", async () => {
  const signup = await authRequest("/signup", "POST", {
    email: "New@Example.com",
    password: "password123",
  });
  assert.equal(signup.status, 201);
  const user = authResponseSchema.parse(await signup.json()).user;
  assert.equal(user.email, "new@example.com");
  assert.deepEqual(Object.keys(user).sort(), ["approvalStatus", "email", "id", "role"]);
  assert.equal(user.approvalStatus, "pending");
  assert.equal(user.role, "member");

  const blockedAtlas = await fetch(`${baseUrl}/api/atlas/graph`, {
    headers: { "x-expected-user": user.id },
  });
  assert.equal(blockedAtlas.status, 403);
  assert.equal(await errorCode(blockedAtlas), "APPROVAL_PENDING");

  const duplicate = await authRequest("/signup", "POST", {
    email: "new@example.com",
    password: "password123",
  });
  assert.equal(duplicate.status, 409);
  assert.equal(await errorCode(duplicate), "EMAIL_ALREADY_EXISTS");

  const me = await authRequest("/me");
  assert.deepEqual(authResponseSchema.parse(await me.json()).user, user);

  const invalid = await authRequest("/signup", "POST", { email: "bad", password: "short" });
  assert.equal(invalid.status, 400);
  const invalidPayload = apiErrorResponseSchema.parse(await invalid.json());
  assert.equal(invalidPayload.error.code, "INVALID_INPUT");
  assert.ok(
    invalidPayload.error.details.some(
      (detail) => detail.field === "email" && detail.reason === "invalid_format",
    ),
  );

  resetAuthMock();
  const signedOut = await authRequest("/me");
  assert.equal(signedOut.status, 401);
  assert.equal(await errorCode(signedOut), "UNAUTHORIZED");
});

test("MSW pending login preserves the pending status and blocks atlas reads and writes", async () => {
  await authRequest("/signup", "POST", { email: "pending@example.com", password: "password123" });
  await authRequest("/logout", "POST", {});

  const login = await authRequest("/login", "POST", {
    email: "pending@example.com",
    password: "password123",
  });
  assert.equal(login.status, 200);
  const pendingUser = authResponseSchema.parse(await login.json()).user;
  assert.equal(pendingUser.approvalStatus, "pending");

  for (const response of [
    await fetch(`${baseUrl}/api/atlas/graph`, {
      headers: { "x-expected-user": pendingUser.id },
    }),
    await fetch(`${baseUrl}/api/atlas/nodes`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-expected-user": pendingUser.id,
        "x-atlas-request": "1",
      },
      body: "{}",
    }),
  ]) {
    assert.equal(response.status, 403);
    assert.equal(await errorCode(response), "APPROVAL_PENDING");
  }
});

test("MSW admin list and approval mirror backend authorization and state changes", async () => {
  const admin = {
    id: "00000000-0000-4000-8000-000000000002",
    email: "admin@example.com",
    approvalStatus: "pending",
    role: "admin",
  };
  resetAuthMock([{ user: admin, password: "password123" }]);

  const signup = await authRequest("/signup", "POST", {
    email: "member@example.com",
    password: "password123",
  });
  const member = authResponseSchema.parse(await signup.json()).user;
  const deniedList = await fetch(`${baseUrl}/api/admin/users/pending`);
  assert.equal(deniedList.status, 403);
  assert.equal(await errorCode(deniedList), "FORBIDDEN");

  await authRequest("/logout", "POST", {});
  await authRequest("/login", "POST", { email: "admin@example.com", password: "password123" });
  const list = await fetch(`${baseUrl}/api/admin/users/pending`);
  assert.equal(list.status, 200);
  const pendingUsers = pendingUsersResponseSchema.parse(await list.json()).users;
  assert.equal(
    pendingUsers.some((user) => user.id === member.id),
    true,
  );
  assert.equal(JSON.stringify(pendingUsers).includes("password"), false);

  const approval = await fetch(`${baseUrl}/api/admin/users/${member.id}/approve`, {
    method: "POST",
  });
  assert.equal(approval.status, 200);
  assert.deepEqual(adminApprovalResponseSchema.parse(await approval.json()).user, {
    ...member,
    approvalStatus: "approved",
  });
  assert.equal(
    (await fetch(`${baseUrl}/api/admin/users/${member.id}/approve`, { method: "POST" })).status,
    200,
  );

  const refreshedList = pendingUsersResponseSchema.parse(
    await (await fetch(`${baseUrl}/api/admin/users/pending`)).json(),
  ).users;
  assert.equal(
    refreshedList.some((user) => user.id === member.id),
    false,
  );

  await authRequest("/logout", "POST", {});
  await authRequest("/login", "POST", { email: "member@example.com", password: "password123" });
  assert.equal(
    authResponseSchema.parse(await (await authRequest("/me")).json()).user.approvalStatus,
    "approved",
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/api/atlas/graph`, {
        headers: { "x-expected-user": member.id },
      })
    ).status,
    200,
  );
  const atlasWrite = await fetch(`${baseUrl}/api/atlas/nodes`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-expected-user": member.id,
      "x-atlas-request": "1",
    },
    body: JSON.stringify({
      parentTopicId: "l2-code-module-design",
      title: "DDD Aggregate",
      decisionBoundary: "일관성 경계를 어디로 둘 것인가?",
    }),
  });
  assert.equal(atlasWrite.status, 201);
});

test("MSW admin rejection preserves rejected accounts and blocks service access", async () => {
  const admin = {
    id: "00000000-0000-4000-8000-000000000002",
    email: "admin@example.com",
    approvalStatus: "pending",
    role: "admin",
  };
  resetAuthMock([{ user: admin, password: "password123" }]);
  await authRequest("/signup", "POST", { email: "rejected@example.com", password: "password123" });
  await authRequest("/logout", "POST", {});
  await authRequest("/login", "POST", { email: "admin@example.com", password: "password123" });

  const pending = pendingUsersResponseSchema.parse(
    await (await fetch(`${baseUrl}/api/admin/users/pending`)).json(),
  ).users;
  const rejectedUser = pending.find((user) => user.email === "rejected@example.com");
  assert.ok(rejectedUser);
  const response = await fetch(`${baseUrl}/api/admin/users/${rejectedUser.id}/reject`, {
    method: "POST",
  });
  assert.equal(response.status, 200);
  assert.equal(
    adminRejectionResponseSchema.parse(await response.json()).user.approvalStatus,
    "rejected",
  );
  const refreshed = pendingUsersResponseSchema.parse(
    await (await fetch(`${baseUrl}/api/admin/users/pending`)).json(),
  ).users;
  assert.equal(
    refreshed.some((user) => user.id === rejectedUser.id),
    false,
  );

  await authRequest("/logout", "POST", {});
  await authRequest("/login", "POST", { email: "rejected@example.com", password: "password123" });
  const rejectedMe = authResponseSchema.parse(await (await authRequest("/me")).json()).user;
  assert.equal(rejectedMe.approvalStatus, "rejected");
  assert.equal(
    await errorCode(
      await fetch(`${baseUrl}/api/atlas/graph`, {
        headers: { "x-expected-user": rejectedMe.id },
      }),
    ),
    "SIGNUP_REJECTED",
  );
});

test("MSW login returns the same credential error for unknown email and wrong password", async () => {
  const success = await authRequest("/login", "POST", {
    email: "TEST@example.com",
    password: "password123",
  });
  assert.equal(success.status, 200);
  const user = authResponseSchema.parse(await success.json()).user;

  const me = await authRequest("/me");
  assert.deepEqual(authResponseSchema.parse(await me.json()).user, user);

  for (const credentials of [
    { email: "test@example.com", password: "incorrect123" },
    { email: "missing@example.com", password: "password123" },
  ]) {
    const failed = await authRequest("/login", "POST", credentials);
    assert.equal(failed.status, 401);
    assert.equal(await errorCode(failed), "INVALID_CREDENTIALS");
  }
});

test("MSW rejects stale approvals and blocks a rejected admin on all admin routes", async () => {
  const admin = {
    id: "00000000-0000-4000-8000-000000000002",
    email: "admin@example.com",
    approvalStatus: "pending",
    role: "admin",
  };
  const rejected = {
    id: "00000000-0000-4000-8000-000000000003",
    email: "rejected@example.com",
    approvalStatus: "rejected",
    role: "member",
  };
  resetAuthMock([
    { user: admin, password: "password123" },
    { user: rejected, password: "password123" },
  ]);
  await authRequest("/login", "POST", { email: admin.email, password: "password123" });
  const approval = await fetch(`${baseUrl}/api/admin/users/${rejected.id}/approve`, {
    method: "POST",
  });
  assert.equal(approval.status, 409);
  assert.equal(await errorCode(approval), "BUSINESS_RULE_VIOLATION");
  await fetch(`${baseUrl}/api/admin/users/${admin.id}/reject`, { method: "POST" });
  for (const [path, method] of [
    ["pending", "GET"],
    [`${rejected.id}/approve`, "POST"],
    [`${rejected.id}/reject`, "POST"],
  ]) {
    const response = await fetch(`${baseUrl}/api/admin/users/${path}`, { method });
    assert.equal(response.status, 403);
    assert.equal(await errorCode(response), "SIGNUP_REJECTED");
  }
});

test("MSW logout is idempotent and clears the current mock user", async () => {
  await authRequest("/login", "POST", { email: "test@example.com", password: "password123" });
  const logout = await authRequest("/logout", "POST", {});
  assert.equal(logout.status, 204);
  assert.equal(await authRequest("/me").then((response) => response.status), 401);
  assert.equal((await authRequest("/logout", "POST", {})).status, 204);
});

test("MSW atlas graph requires a signed-in user", async () => {
  const graphUrl = `${baseUrl}/api/atlas/graph`;
  const signedOut = await fetch(graphUrl);
  assert.equal(signedOut.status, 401);
  assert.equal(await errorCode(signedOut), "UNAUTHORIZED");

  const loginRes = await authRequest("/login", "POST", {
    email: "test@example.com",
    password: "password123",
  });
  const user = authResponseSchema.parse(await loginRes.json()).user;
  const signedIn = await fetch(graphUrl, {
    headers: { "x-expected-user": user.id },
  });
  assert.equal(signedIn.status, 200);
  const graph = await signedIn.json();
  assert.equal(graph.nodes.length, 28);

  await authRequest("/logout", "POST", {});
  const signedOutAgain = await fetch(graphUrl);
  assert.equal(signedOutAgain.status, 401);
});

test("MSW retired exam routes and unknown routes return 404 NOT_FOUND", async () => {
  const loginRes = await authRequest("/login", "POST", {
    email: "test@example.com",
    password: "password123",
  });
  const user = authResponseSchema.parse(await loginRes.json()).user;
  for (const path of ["/api/exam/banks/default", "/api/exam/banks/missing", "/api/unknown"]) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 404);
    assert.deepEqual(apiErrorResponseSchema.parse(await response.json()).error, {
      code: "NOT_FOUND",
      message: "API route not found",
    });
  }

  const invalid = await fetch(`${baseUrl}/api/atlas/nodes`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-expected-user": user.id,
      "x-atlas-request": "1",
    },
    body: JSON.stringify({ title: "" }),
  });
  assert.equal(invalid.status, 400);
  const body = apiErrorResponseSchema.parse(await invalid.json());
  assert.equal(body.error.code, "INVALID_INPUT");
  assert.ok(body.error.details?.length);
  assert.equal("issues" in body, false);
});
