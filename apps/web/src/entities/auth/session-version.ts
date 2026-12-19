import { CancelledError, type QueryClient } from "@tanstack/react-query";

const versions = new WeakMap<QueryClient, number>();
const transitions = new WeakSet<QueryClient>();
const listeners = new WeakMap<QueryClient, Set<() => void>>();
export const getSessionVersion = (client: QueryClient) => versions.get(client) ?? 0;
export const isSessionTransitioning = (client: QueryClient) => transitions.has(client);
export function subscribeSession(client: QueryClient, listener: () => void) {
  const set = listeners.get(client) ?? new Set();
  listeners.set(client, set);
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}
function notify(client: QueryClient) {
  listeners.get(client)?.forEach((listener) => listener());
}
export function advanceSessionVersion(client: QueryClient) {
  versions.set(client, getSessionVersion(client) + 1);
  notify(client);
}
export function setSessionTransitioning(client: QueryClient, value: boolean) {
  if (value) transitions.add(client);
  else transitions.delete(client);
  notify(client);
}
export function assertSessionVersion(client: QueryClient, version: number) {
  if (getSessionVersion(client) !== version) throw new CancelledError({ silent: true });
}

export interface SessionScope {
  signal: AbortSignal;
  abort: () => void;
  check: () => void;
}

export async function runWithSessionScope<T>(
  client: QueryClient,
  epoch: number,
  signal: AbortSignal,
  task: (scope: SessionScope) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  assertSessionVersion(client, epoch);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  const stop = subscribeSession(client, () => {
    try {
      assertSessionVersion(client, epoch);
      if (isSessionTransitioning(client)) abort();
    } catch {
      abort();
    }
  });
  const check = () => {
    assertSessionVersion(client, epoch);
    controller.signal.throwIfAborted();
  };
  try {
    return await task({ signal: controller.signal, abort, check });
  } finally {
    controller.abort();
    stop();
    signal.removeEventListener("abort", abort);
  }
}
