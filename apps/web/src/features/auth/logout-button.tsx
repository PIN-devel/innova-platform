import { useFetcher } from "react-router";
import type { ActionResult } from "@/shared/lib/router-query/action-result";
import { buttonVariants } from "@/shared/ui/button-variants";

export function LogoutButton() {
  const fetcher = useFetcher<ActionResult>();
  return (
    <span className="grid gap-2">
      <fetcher.Form method="post" action="/logout">
        <button
          type="submit"
          disabled={fetcher.state !== "idle"}
          className={buttonVariants({ variant: "outline" })}
        >
          {fetcher.state !== "idle" ? "로그아웃 중…" : "로그아웃"}
        </button>
      </fetcher.Form>
      {fetcher.data?.error && (
        <span role="alert" className="px-3 text-xs text-destructive">
          {fetcher.data.error}
        </span>
      )}
    </span>
  );
}
