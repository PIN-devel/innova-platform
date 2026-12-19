import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { CancelledError, QueryClient } from "@tanstack/react-query";
import { createServer } from "vite";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

let vite;
let advanceSessionVersion;
let getSessionVersion;
let runWithSessionScope;
let setSessionTransitioning;

before(async () => {
  vite = await createServer({
    root: webRoot,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  ({ advanceSessionVersion, getSessionVersion, runWithSessionScope, setSessionTransitioning } =
    await vite.ssrLoadModule("/src/entities/auth/session-version.ts"));
});

after(async () => {
  await vite?.close();
});

test("runWithSessionScope rejects pre-aborted signal without running task", async () => {
  const client = new QueryClient();
  const epoch = getSessionVersion(client);
  const controller = new AbortController();
  controller.abort(new Error("pre-aborted"));
  let ran = false;

  await assert.rejects(
    runWithSessionScope(client, epoch, controller.signal, async () => {
      ran = true;
    }),
    /pre-aborted/,
  );
  assert.equal(ran, false);
});

test("runWithSessionScope rejects stale epoch with CancelledError without running task", async () => {
  const client = new QueryClient();
  const staleEpoch = getSessionVersion(client);
  advanceSessionVersion(client);
  let ran = false;

  await assert.rejects(
    runWithSessionScope(client, staleEpoch, new AbortController().signal, async () => {
      ran = true;
    }),
    (error) => error instanceof CancelledError,
  );
  assert.equal(ran, false);
});

test("runWithSessionScope aborts scope signal and fails check on mid-flight session change", async () => {
  const client = new QueryClient();
  const epoch = getSessionVersion(client);
  let aborted = false;

  await assert.rejects(
    runWithSessionScope(client, epoch, new AbortController().signal, async (scope) => {
      scope.signal.addEventListener("abort", () => {
        aborted = true;
      });
      advanceSessionVersion(client);
      assert.equal(scope.signal.aborted, true);
      scope.check();
    }),
    (error) => error instanceof CancelledError,
  );
  assert.equal(aborted, true);
});

test("runWithSessionScope aborts scope signal when session transitions", async () => {
  const client = new QueryClient();
  const epoch = getSessionVersion(client);

  await runWithSessionScope(client, epoch, new AbortController().signal, async (scope) => {
    setSessionTransitioning(client, true);
    assert.equal(scope.signal.aborted, true);
    assert.throws(() => scope.check());
    setSessionTransitioning(client, false);
  });
});

test("runWithSessionScope propagates caller abort signal to scope signal", async () => {
  const client = new QueryClient();
  const epoch = getSessionVersion(client);
  const caller = new AbortController();

  await runWithSessionScope(client, epoch, caller.signal, async (scope) => {
    assert.equal(scope.signal.aborted, false);
    caller.abort();
    assert.equal(scope.signal.aborted, true);
    assert.throws(() => scope.check());
  });
});

test("runWithSessionScope aborts scope signal on exit and cleans up listeners after success and failure", async () => {
  const client = new QueryClient();
  const epoch = getSessionVersion(client);
  let capturedSignal;

  const value = await runWithSessionScope(
    client,
    epoch,
    new AbortController().signal,
    async (scope) => {
      capturedSignal = scope.signal;
      scope.check();
      return "ok";
    },
  );
  assert.equal(value, "ok");
  assert.equal(capturedSignal.aborted, true);

  let afterErrorSignal;
  const caller = new AbortController();
  await assert.rejects(
    runWithSessionScope(client, epoch, caller.signal, async (scope) => {
      afterErrorSignal = scope.signal;
      throw new Error("boom");
    }),
    /boom/,
  );
  assert.equal(afterErrorSignal.aborted, true);

  // Subsequent session or caller transitions must not throw from lingering listeners.
  advanceSessionVersion(client);
  caller.abort();
});
