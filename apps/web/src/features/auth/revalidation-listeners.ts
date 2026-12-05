/** Revalidates the active session on tab focus, network recovery, visibility return, and BFCache restore. */
export function attachSessionRevalidationListeners(
  win: Pick<Window, "addEventListener" | "removeEventListener">,
  doc: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">,
  onRevalidate: () => void,
) {
  const refreshIfVisible = () => {
    if (doc.visibilityState === "visible") onRevalidate();
  };
  const refreshOnBFCacheRestore = (event: Pick<PageTransitionEvent, "persisted">) => {
    if (event.persisted) onRevalidate();
  };
  win.addEventListener("focus", refreshIfVisible);
  win.addEventListener("online", refreshIfVisible);
  doc.addEventListener("visibilitychange", refreshIfVisible);
  win.addEventListener("pageshow", refreshOnBFCacheRestore);
  return () => {
    win.removeEventListener("focus", refreshIfVisible);
    win.removeEventListener("online", refreshIfVisible);
    doc.removeEventListener("visibilitychange", refreshIfVisible);
    win.removeEventListener("pageshow", refreshOnBFCacheRestore);
  };
}
