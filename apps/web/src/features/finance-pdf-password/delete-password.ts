import type { QueryClient } from "@tanstack/react-query";
import type { PdfPasswordStatus } from "@innova/contracts";
import {
  assertSessionVersion,
  subscribeSession,
  isSessionTransitioning,
} from "@/entities/auth/session-version";
import { beginPdfPasswordAttempt, deletePdfPassword } from "@/entities/finance-pdf-password/api";
import { pdfPasswordKeys } from "@/entities/finance-pdf-password/queries";
import { handleSessionApiError } from "@/features/auth/clear-protected-queries";
import { notifyPdfPasswordChange } from "./secret-lifetime";
export async function removeSavedPdfPassword(
  client: QueryClient,
  owner: string,
  epoch: number,
  revision: number,
  accountPassword: string,
  signal: AbortSignal,
) {
  const controller = new AbortController(),
    abort = () => controller.abort();
  signal.throwIfAborted();
  assertSessionVersion(client, epoch);
  signal.addEventListener("abort", abort, { once: true });
  const stop = subscribeSession(client, () => {
    try {
      assertSessionVersion(client, epoch);
      if (isSessionTransitioning(client)) abort();
    } catch {
      abort();
    }
  });
  try {
    const attempt = await beginPdfPasswordAttempt(
      owner,
      {
        attemptId: crypto.randomUUID(),
        expectedRevision: revision,
        purpose: "delete",
        ...(accountPassword ? { accountPassword } : {}),
      },
      controller.signal,
    );
    assertSessionVersion(client, epoch);
    controller.signal.throwIfAborted();
    const result = await deletePdfPassword(
      owner,
      { attemptId: attempt.attemptId, expectedRevision: attempt.revision },
      controller.signal,
    );
    assertSessionVersion(client, epoch);
    controller.signal.throwIfAborted();
    await client.cancelQueries({ queryKey: pdfPasswordKeys.all });
    assertSessionVersion(client, epoch);
    client.setQueryData<PdfPasswordStatus>(pdfPasswordKeys.status(owner, epoch), (old) =>
      old && old.revision > result.revision ? old : result,
    );
    notifyPdfPasswordChange();
    return { deleted: !result.stored };
  } catch (error) {
    assertSessionVersion(client, epoch);
    handleSessionApiError(client, error);
    throw error;
  } finally {
    accountPassword = "";
    controller.abort();
    stop();
    signal.removeEventListener("abort", abort);
  }
}
