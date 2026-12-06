import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";

test("mock timing accumulates per-exercise elapsed ms across previous, next, dot jumps, and finish", async (t) => {
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom" });
  t.after(() => vite.close());

  const {
    createMockTimingState,
    switchMockExercise,
    recordCurrentItemElapsed,
  } = await vite.ssrLoadModule("/src/pages/exam/mock-timing.ts");

  let state = createMockTimingState("ex-1", 1_000);
  // Spend 1500ms on ex-1, then click Next -> ex-2
  state = switchMockExercise(state, "ex-2", 2_500);
  // Spend 2000ms on ex-2, then click Previous -> ex-1
  state = switchMockExercise(state, "ex-1", 4_500);
  // Spend 500ms more on ex-1, then jump via dot -> ex-3
  state = switchMockExercise(state, "ex-3", 5_000);
  // Spend 1200ms on ex-3, then finish
  const finalElapsed = recordCurrentItemElapsed(state, 6_200);

  assert.deepEqual(finalElapsed, {
    "ex-1": 2_000,
    "ex-2": 2_000,
    "ex-3": 1_200,
  });
  // Unvisited exercises remain absent so finish() records 0 ms rather than the last visited item's duration
  assert.equal(finalElapsed["ex-4"] ?? 0, 0);
});
