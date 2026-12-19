import type { QueryClient } from "@tanstack/react-query";
import type { PdfPasswordStatus } from "@innova/contracts";
import { assertSessionVersion, runWithSessionScope } from "@/entities/auth/session-version";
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
  return runWithSessionScope(client, epoch, signal, async ({ signal: scopeSignal }) => {
    try {
      const attempt = await beginPdfPasswordAttempt(
        owner,
        {
          attemptId: crypto.randomUUID(),
          expectedRevision: revision,
          purpose: "delete",
          ...(accountPassword ? { accountPassword } : {}),
        },
        scopeSignal,
      );
      assertSessionVersion(client, epoch);
      scopeSignal.throwIfAborted();
      const result = await deletePdfPassword(
        owner,
        { attemptId: attempt.attemptId, expectedRevision: attempt.revision },
        scopeSignal,
      );
      assertSessionVersion(client, epoch);
      scopeSignal.throwIfAborted();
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
    }
  });
}
