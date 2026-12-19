import type { QueryClient } from "@tanstack/react-query";
import type { BusinessList } from "@innova/contracts";
import { assertSessionVersion, runWithSessionScope } from "@/entities/auth/session-version";
import { processBusiness, readBusiness } from "@/entities/finance-business/api";
import { businessKeys } from "@/entities/finance-business/queries";
import { classificationKeys } from "@/entities/finance-classification/queries";
import { reviewKeys } from "@/entities/finance-review/queries";
import { analysisKeys } from "@/entities/finance-analysis/queries";
import { scheduleKeys } from "@/entities/finance-schedule/queries";
import { transactionKeys } from "@/entities/finance-transactions/queries";
import { handleSessionApiError } from "@/features/auth/clear-protected-queries";
export async function processBusinessFile(
  client: QueryClient,
  owner: string,
  epoch: number,
  rawFileId: string,
  signal: AbortSignal,
) {
  return runWithSessionScope(client, epoch, signal, async ({ signal: scopeSignal }) => {
    try {
      const result = await processBusiness(owner, rawFileId, scopeSignal);
      assertSessionVersion(client, epoch);
      scopeSignal.throwIfAborted();
      const readback = await readBusiness(owner, result.document.id, scopeSignal);
      assertSessionVersion(client, epoch);
      scopeSignal.throwIfAborted();
      if (JSON.stringify(readback) !== JSON.stringify(result))
        throw Error("Business readback differs");
      client.setQueryData(businessKeys.detail(owner, epoch, result.document.id), readback);
      client.setQueryData<BusinessList>(businessKeys.list(owner, epoch), (old) => ({
        documents: [
          readback.document,
          ...(old?.documents ?? []).filter((d) => d.id !== readback.document.id),
        ],
        settlements: old?.settlements ?? [],
      }));
      await Promise.all([
        client.invalidateQueries({
          queryKey: businessKeys.list(owner, epoch),
          refetchType: "none",
        }),
        client.invalidateQueries({ queryKey: classificationKeys.all, refetchType: "none" }),
        client.invalidateQueries({ queryKey: reviewKeys.all, refetchType: "none" }),
        client.invalidateQueries({ queryKey: analysisKeys.all, refetchType: "none" }),
        client.invalidateQueries({ queryKey: scheduleKeys.all, refetchType: "none" }),
        client.invalidateQueries({ queryKey: transactionKeys.all, refetchType: "none" }),
      ]);
      assertSessionVersion(client, epoch);
      return readback;
    } catch (error) {
      assertSessionVersion(client, epoch);
      handleSessionApiError(client, error);
      throw error;
    }
  });
}
