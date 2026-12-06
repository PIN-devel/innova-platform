export interface MockTimingState {
  currentExerciseId: string;
  itemStartedAt: number;
  elapsedByExercise: Record<string, number>;
}

export function createMockTimingState(firstExerciseId: string, startedAt: number): MockTimingState {
  return {
    currentExerciseId: firstExerciseId,
    itemStartedAt: startedAt,
    elapsedByExercise: {},
  };
}

export function recordCurrentItemElapsed(
  state: MockTimingState,
  now = Date.now(),
): Record<string, number> {
  const delta = Math.max(0, now - state.itemStartedAt);
  return {
    ...state.elapsedByExercise,
    [state.currentExerciseId]: (state.elapsedByExercise[state.currentExerciseId] ?? 0) + delta,
  };
}

export function switchMockExercise(
  state: MockTimingState,
  nextExerciseId: string,
  now = Date.now(),
): MockTimingState {
  return {
    currentExerciseId: nextExerciseId,
    itemStartedAt: now,
    elapsedByExercise: recordCurrentItemElapsed(state, now),
  };
}
