import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { AtlasAiFillNodeRequest } from "@innova/contracts";
import { AtlasAiStreamError, streamAtlasFillNode } from "@/entities/atlas/api";
import { ApiError } from "@/shared/api/client";
import { handleSessionApiError } from "@/features/auth/clear-protected-queries";

export interface AtlasAiDraftState {
  status: "idle" | "streaming" | "done" | "aborted" | "error";
  content: string;
  errorMessage: string | null;
  isCoolingDown: boolean;
}

export function useAtlasAiDraft() {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AtlasAiDraftState>({
    status: "idle",
    content: "",
    errorMessage: null,
    isCoolingDown: false,
  });
  const abortRef = useRef<AbortController | null>(null);
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      if (cooldownTimerRef.current) {
        clearTimeout(cooldownTimerRef.current);
        cooldownTimerRef.current = null;
      }
    };
  }, []);

  const stop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
  };

  const reset = () => {
    stop();
    setState((prev) => ({ ...prev, status: "idle", content: "", errorMessage: null }));
  };

  const generate = async (input: AtlasAiFillNodeRequest) => {
    if (state.status === "streaming" || state.isCoolingDown) return "";
    const controller = new AbortController();
    abortRef.current = controller;
    setState((prev) => ({ ...prev, status: "streaming", content: "", errorMessage: null }));

    let accumulated = "";
    let cooldownMs = 1_000;
    try {
      await streamAtlasFillNode({
        input,
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === "content") {
            accumulated += event.delta;
            if (mountedRef.current) {
              setState((prev) => ({ ...prev, content: accumulated }));
            }
          } else if (event.type === "done" && mountedRef.current) {
            setState((prev) => ({ ...prev, status: "done" }));
          }
        },
      });
      if (mountedRef.current) {
        setState((prev) => (prev.status === "streaming" ? { ...prev, status: "done" } : prev));
      }
      return accumulated;
    } catch (error) {
      if (error instanceof AtlasAiStreamError) {
        if (error.retryAfterMs) {
          cooldownMs = Math.min(Math.max(error.retryAfterMs, 1_000), 10_000);
        }
        if (error.status === 401 || error.status === 403) {
          handleSessionApiError(
            queryClient,
            new ApiError(error.message, error.status, {
              error: {
                code: error.code ?? (error.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN"),
                message: error.message,
              },
            }),
          );
        }
      }
      if (mountedRef.current) {
        if (controller.signal.aborted) {
          setState((prev) => ({ ...prev, status: "aborted" }));
        } else {
          const message =
            error instanceof Error
              ? error.message
              : "AI 초안을 생성하지 못했습니다. 잠시 후 다시 시도해 주세요.";
          setState((prev) => ({ ...prev, status: "error", errorMessage: message }));
        }
      }
      return accumulated;
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      if (mountedRef.current) {
        if (cooldownTimerRef.current) clearTimeout(cooldownTimerRef.current);
        setState((prev) => ({ ...prev, isCoolingDown: true }));
        cooldownTimerRef.current = setTimeout(() => {
          cooldownTimerRef.current = null;
          if (mountedRef.current) {
            setState((prev) => ({ ...prev, isCoolingDown: false }));
          }
        }, cooldownMs);
      }
    }
  };

  return {
    ...state,
    generate,
    stop,
    reset,
  };
}
