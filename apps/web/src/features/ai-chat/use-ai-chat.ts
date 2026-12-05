import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { AiChatMessage, AiReasoningEffort } from "@innova/contracts";
import { AiStreamError, streamAiChat } from "@/entities/ai/api";
import { ApiError } from "@/shared/api/client";
import { handleSessionApiError } from "@/features/auth/clear-protected-queries";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  status?: "streaming" | "done" | "aborted" | "error";
  errorMessage?: string;
}

function buildApiHistory(history: readonly ChatMessage[], nextUser: ChatMessage): AiChatMessage[] {
  const clean: AiChatMessage[] = [];
  for (let i = 0; i < history.length; i++) {
    const msg = history[i]!;
    if (msg.role === "user") {
      const next = history[i + 1];
      if (next?.role === "assistant") {
        if (next.status !== "error" && next.content.trim().length > 0) {
          clean.push({ role: "user", content: msg.content }, { role: "assistant", content: next.content });
        }
        i += 1;
      }
    }
  }
  return [...clean, { role: nextUser.role, content: nextUser.content }].slice(-100);
}

export function useAiChat() {
  const queryClient = useQueryClient();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isCoolingDown, setIsCoolingDown] = useState(false);
  const [reasoningEffort, setReasoningEffort] = useState<AiReasoningEffort>("low");
  const abortControllerRef = useRef<AbortController | null>(null);
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);
  const messagesRef = useRef<ChatMessage[]>([]);
  const isMountedRef = useRef(true);
  const nextIdRef = useRef(1);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Clean up on component unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      if (cooldownTimerRef.current) {
        clearTimeout(cooldownTimerRef.current);
        cooldownTimerRef.current = null;
      }
    };
  }, []);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || inFlightRef.current || isStreaming || isCoolingDown) return;
      inFlightRef.current = true;

      const seq = nextIdRef.current++;
      const userMessageId = `user-${Date.now()}-${seq}`;
      const assistantMessageId = `assistant-${Date.now()}-${seq}`;

      const userMessage: ChatMessage = {
        id: userMessageId,
        role: "user",
        content: text,
      };

      const assistantMessage: ChatMessage = {
        id: assistantMessageId,
        role: "assistant",
        content: "",
        status: "streaming",
      };

      const apiMessages = buildApiHistory(messagesRef.current, userMessage);
      setMessages((prev) => [...prev, userMessage, assistantMessage]);
      setIsStreaming(true);

      const controller = new AbortController();
      abortControllerRef.current = controller;

      let cooldownMs = 1_000;
      try {
        await streamAiChat({
          messages: apiMessages,
          reasoningEffort,
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === "content") {
              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === assistantMessageId
                    ? { ...msg, content: msg.content + event.delta }
                    : msg,
                ),
              );
            } else if (event.type === "done") {
              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === assistantMessageId
                    ? { ...msg, status: "done" }
                    : msg,
                ),
              );
            }
          },
        });
      } catch (error) {
        if (error instanceof AiStreamError) {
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
        if (controller.signal.aborted) {
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMessageId
                ? {
                    ...msg,
                    status: "aborted",
                    content: msg.content,
                  }
                : msg,
            ),
          );
        } else {
          const message =
            error instanceof Error
              ? error.message
              : "응답을 받아오지 못했습니다. 잠시 후 다시 시도해 주세요.";
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMessageId
                ? { ...msg, status: "error", errorMessage: message }
                : msg,
            ),
          );
        }
      } finally {
        inFlightRef.current = false;
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        if (isMountedRef.current) {
          setIsStreaming(false);
          if (cooldownTimerRef.current) {
            clearTimeout(cooldownTimerRef.current);
          }
          setIsCoolingDown(true);
          cooldownTimerRef.current = setTimeout(() => {
            cooldownTimerRef.current = null;
            if (isMountedRef.current) {
              setIsCoolingDown(false);
            }
          }, cooldownMs);
        }
      }
    },
    [isCoolingDown, isStreaming, queryClient, reasoningEffort],
  );

  const stopStreaming = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  const resetChat = useCallback(() => {
    if (isStreaming) return;
    setMessages([]);
  }, [isStreaming]);

  return {
    messages,
    isStreaming,
    isCoolingDown,
    reasoningEffort,
    setReasoningEffort,
    sendMessage,
    stopStreaming,
    resetChat,
  };
}
