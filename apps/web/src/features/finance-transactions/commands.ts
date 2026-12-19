import type { QueryClient } from "@tanstack/react-query";
import type { ManualSave, TransactionDelete, TransactionWorkspace } from "@innova/contracts";
import { runWithSessionScope } from "@/entities/auth/session-version";
import {
  readTransactions,
  saveManual,
  deletionImpact,
  deleteTransaction,
  readDeletion,
  exportTransactions,
} from "@/entities/finance-transactions/api";
import { transactionKeys } from "@/entities/finance-transactions/queries";
import { pdfPasswordKeys } from "@/entities/finance-pdf-password/queries";
import { handleSessionApiError } from "@/features/auth/clear-protected-queries";
export type TransactionCommand =
  | { type: "manual"; value: ManualSave }
  | { type: "impact"; id: string }
  | { type: "delete"; value: TransactionDelete }
  | { type: "export"; value: { from: string; to: string; includeNotes: boolean } };
export async function runTransactionCommand(
  client: QueryClient,
  owner: string,
  epoch: number,
  command: TransactionCommand,
  signal: AbortSignal,
) {
  return runWithSessionScope(client, epoch, signal, async ({ signal: scopeSignal, check }) => {
    try {
      if (command.type === "impact") {
        const impact = await deletionImpact(owner, command.id, scopeSignal);
        check();
        return { impact };
      }
      if (command.type === "export") {
        const blob = await exportTransactions(owner, command.value, scopeSignal);
        check();
        return { blob, fileName: `motifin-${command.value.from}-${command.value.to}.xlsx` };
      }
      const key = transactionKeys.workspace(owner, epoch),
        previous = client.getQueryData<TransactionWorkspace>(key);
      // Cancel all finance reads before a destructive write so late source results
      // cannot repopulate a deleted record after its successful response.
      const finance = (q: { queryKey: readonly unknown[] }) =>
        String(q.queryKey[0]).startsWith("finance-") && q.queryKey[0] !== pdfPasswordKeys.all[0];
      const otherFinance = (q: { queryKey: readonly unknown[] }) =>
        finance(q) &&
        !(
          q.queryKey[0] === transactionKeys.all[0] &&
          q.queryKey[1] === owner &&
          q.queryKey[2] === epoch
        );
      await client.cancelQueries({ predicate: finance });
      check();
      const saved =
        command.type === "manual"
          ? await saveManual(owner, command.value, scopeSignal)
          : await deleteTransaction(owner, command.value, scopeSignal);
      check();
      client.removeQueries({ predicate: otherFinance });
      if (previous) {
        const id = saved.id;
        client.setQueryData(key, {
          ...previous,
          revision: "deleted" in saved ? saved.revision : previous.revision,
          manual:
            "deleted" in saved
              ? previous.manual.filter((t) => t.id !== id)
              : [saved, ...previous.manual.filter((t) => t.id !== id)],
          fileTransactions: previous.fileTransactions.filter(
            (t) => !("deleted" in saved) || t.id !== id,
          ),
          duplicateCandidates: [],
        });
      }
      try {
        if (command.type === "delete") {
          await readDeletion(owner, saved.id, scopeSignal);
          check();
        }
        const workspace = await readTransactions(owner, scopeSignal);
        check();
        client.setQueryData(key, workspace);
        return { saved: true, deleted: command.type === "delete", verified: true };
      } catch (error) {
        check();
        if (handleSessionApiError(client, error)) throw error;
        await client.invalidateQueries({ queryKey: key, refetchType: "none" });
        return { saved: true, deleted: command.type === "delete", verified: false };
      }
    } catch (error) {
      check();
      handleSessionApiError(client, error);
      throw error;
    }
  });
}
