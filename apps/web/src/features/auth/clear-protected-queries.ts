import { transactionKeys } from "@/entities/finance-transactions/queries";
import type { QueryClient } from "@tanstack/react-query";
import type { AuthUser } from "@innova/contracts";
import { adminUserKeys } from "@/entities/admin-users/queries";
import { authKeys } from "@/entities/auth/queries";
import { examBankKeys } from "@/entities/exam-bank/queries";
import { curriculumKeys } from "@/entities/curriculum/queries";
import {
  advanceSessionVersion,
  isSessionTransitioning,
  setSessionTransitioning,
} from "@/entities/auth/session-version";
import { ApiError } from "@/shared/api/client";
import { businessKeys } from "@/entities/finance-business/queries";
import { financeRawKeys } from "@/entities/finance-raw/queries";

import { classificationKeys } from "@/entities/finance-classification/queries";

import { reviewKeys } from "@/entities/finance-review/queries";

import { analysisKeys } from "@/entities/finance-analysis/queries";

import { scheduleKeys } from "@/entities/finance-schedule/queries";

import { pdfPasswordKeys } from "@/entities/finance-pdf-password/queries";

export function isProtectedQueryKey(key: readonly unknown[]) {
  return [
    transactionKeys.all,
    adminUserKeys.all,
    examBankKeys.all,
    curriculumKeys.all,
    financeRawKeys.all,
    businessKeys.all,
    classificationKeys.all,
    reviewKeys.all,
    analysisKeys.all,
    scheduleKeys.all,
    pdfPasswordKeys.all,
  ].some((prefix) => prefix.every((part, index) => key[index] === part));
}

export function clearProtectedQueries(queryClient: QueryClient) {
  advanceSessionVersion(queryClient);
  queryClient.removeQueries({ queryKey: transactionKeys.all });
  queryClient.getMutationCache().clear();
  queryClient.removeQueries({ queryKey: adminUserKeys.all });
  queryClient.removeQueries({ queryKey: examBankKeys.all });
  queryClient.removeQueries({ queryKey: curriculumKeys.all });
  queryClient.removeQueries({ queryKey: financeRawKeys.all });
  queryClient.removeQueries({ queryKey: businessKeys.all });
  queryClient.removeQueries({ queryKey: classificationKeys.all });
  queryClient.removeQueries({ queryKey: reviewKeys.all });
  queryClient.removeQueries({ queryKey: analysisKeys.all });
  queryClient.removeQueries({ queryKey: scheduleKeys.all });
  queryClient.removeQueries({ queryKey: pdfPasswordKeys.all });
}

export function cacheAuthenticatedUser(queryClient: QueryClient, user: AuthUser) {
  void queryClient.cancelQueries({ queryKey: authKeys.me });
  const transitioning = isSessionTransitioning(queryClient);
  setSessionTransitioning(queryClient, true);
  clearProtectedQueries(queryClient);
  queryClient.setQueryData(authKeys.me, user);
  setSessionTransitioning(queryClient, transitioning);
}

export function clearSessionCache(queryClient: QueryClient) {
  void queryClient.cancelQueries({ queryKey: authKeys.me });
  const transitioning = isSessionTransitioning(queryClient);
  setSessionTransitioning(queryClient, true);
  clearProtectedQueries(queryClient);
  queryClient.setQueryData(authKeys.me, null);
  setSessionTransitioning(queryClient, transitioning);
}

export function handleSessionApiError(queryClient: QueryClient, error: unknown) {
  if (!(error instanceof ApiError)) return false;
  if (error.code === "UNAUTHORIZED") {
    clearSessionCache(queryClient);
    return true;
  }
  if (
    error.code === "APPROVAL_PENDING" ||
    error.code === "SIGNUP_REJECTED" ||
    error.code === "FORBIDDEN"
  ) {
    void queryClient.cancelQueries({ queryKey: authKeys.me });
    clearProtectedQueries(queryClient);
    if (error.code !== "FORBIDDEN") {
      const approvalStatus = error.code === "SIGNUP_REJECTED" ? "rejected" : "pending";
      queryClient.setQueryData<AuthUser | null>(authKeys.me, (user) =>
        user ? { ...user, approvalStatus } : user,
      );
    }
    void queryClient.invalidateQueries({ queryKey: authKeys.me, refetchType: "none" });
    return true;
  }
  return false;
}
