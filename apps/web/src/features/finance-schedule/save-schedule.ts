import type { QueryClient } from "@tanstack/react-query";
import type { ScheduleCommand, ScheduleView } from "@innova/contracts";
import { assertSessionVersion, runWithSessionScope } from "@/entities/auth/session-version";
import { changeSchedule, readSchedule } from "@/entities/finance-schedule/api";
import { scheduleKeys } from "@/entities/finance-schedule/queries";
import { handleSessionApiError } from "@/features/auth/clear-protected-queries";
export async function saveSchedule(
  client: QueryClient,
  owner: string,
  epoch: number,
  month: string,
  command: ScheduleCommand,
  signal: AbortSignal,
) {
  return runWithSessionScope(client, epoch, signal, async ({ signal: scopeSignal }) => {
    const key = scheduleKeys.month(owner, epoch, month),
      seed = (view: ScheduleView) => {
        assertSessionVersion(client, epoch);
        client.setQueryData<ScheduleView>(key, (old) =>
          old && old.revision > view.revision ? old : view,
        );
      };
    try {
      await client.cancelQueries({ queryKey: scheduleKeys.owner(owner, epoch) });
      assertSessionVersion(client, epoch);
      scopeSignal.throwIfAborted();
      const result = await changeSchedule(owner, month, command, scopeSignal);
      assertSessionVersion(client, epoch);
      scopeSignal.throwIfAborted();
      seed(result);
      await client.invalidateQueries({
        queryKey: scheduleKeys.owner(owner, epoch),
        refetchType: "none",
      });
      try {
        const checked = await readSchedule(owner, month, scopeSignal);
        assertSessionVersion(client, epoch);
        scopeSignal.throwIfAborted();
        if (checked.revision < result.revision) throw Error("Stale schedule");
        seed(checked);
        return { revision: result.revision, verified: true };
      } catch (error) {
        assertSessionVersion(client, epoch);
        scopeSignal.throwIfAborted();
        if (handleSessionApiError(client, error)) throw error;
        return { revision: result.revision, verified: false };
      }
    } catch (error) {
      assertSessionVersion(client, epoch);
      handleSessionApiError(client, error);
      throw error;
    }
  });
}
