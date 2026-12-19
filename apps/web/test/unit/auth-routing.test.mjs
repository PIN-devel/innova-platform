import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getAdminRedirect,
  getApprovalPendingRedirect,
  getExamRedirect,
  getPostAuthPath,
} from "../../src/features/auth/route-access.ts";

const memberPending = {
  id: "1",
  email: "pending@example.com",
  approvalStatus: "pending",
  role: "member",
};
const memberApproved = { ...memberPending, approvalStatus: "approved" };
const adminPending = { ...memberPending, role: "admin" };
const memberRejected = { ...memberPending, approvalStatus: "rejected" };

test("post-auth finance destinations preserve the review month and still enforce approval", () => {
  for (const page of ["review", "analysis", "spending", "schedule", "import", "security"]) {
    const destination = `/motifin/${page}?month=2026-02`;
    assert.equal(getPostAuthPath(memberApproved, destination), destination);
    assert.equal(getPostAuthPath(memberPending, destination), "/approval-pending");
    assert.equal(getPostAuthPath(memberRejected, destination), "/signup-rejected");
  }
});

test("post-auth navigation and protected route decisions distinguish approval from role", () => {
  assert.equal(getPostAuthPath(memberPending), "/approval-pending");
  assert.equal(getPostAuthPath(memberPending, "/admin/users"), "/approval-pending");
  assert.equal(getPostAuthPath(adminPending, "/admin/users"), "/admin/users");
  assert.equal(getPostAuthPath(adminPending), "/approval-pending");
  assert.equal(getPostAuthPath(memberApproved), "/exam");
  assert.equal(getPostAuthPath(memberApproved, "/exam?tab=review"), "/exam?tab=review");
  assert.equal(getPostAuthPath(memberRejected), "/signup-rejected");

  assert.equal(getExamRedirect(memberPending), "/approval-pending");
  assert.equal(getExamRedirect(memberApproved), null);
  assert.equal(getExamRedirect(memberRejected), "/signup-rejected");
  assert.equal(getApprovalPendingRedirect(memberPending), null);
  assert.equal(getApprovalPendingRedirect(memberApproved), "/exam");
  assert.equal(getApprovalPendingRedirect(memberRejected), "/signup-rejected");

  assert.equal(getAdminRedirect(memberPending), "/approval-pending");
  assert.equal(getAdminRedirect(memberApproved), "/exam");
  assert.equal(getAdminRedirect(adminPending), null);
  assert.equal(getAdminRedirect(memberRejected), "/signup-rejected");
});
