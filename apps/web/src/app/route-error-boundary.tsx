import { isRouteErrorResponse, Link, useRouteError } from "react-router";
import { useRouteRefresh } from "@/shared/lib/router-query/use-route-refresh";
import { Button } from "@/shared/ui/button";
import { buttonVariants } from "@/shared/ui/button-variants";
import { ErrorState } from "@/shared/ui/error-state";
import { NotFoundPage } from "@/pages/not-found/not-found-page";
import { MotifinContentLayout } from "./motifin-content-layout";
import RootLayout from "./root-layout";
import { AtlasContentLayout, StandardContentLayout } from "./content-layouts";

function RouteErrorBoundary({ atlas = false }: { atlas?: boolean }) {
  const error = useRouteError();
  const refresh = useRouteRefresh();

  if (!atlas && isRouteErrorResponse(error) && error.status === 404) {
    return <NotFoundPage />;
  }

  return (
    <ErrorState
      title="페이지를 표시하지 못했습니다"
      description="다시 시도하거나 홈으로 돌아가세요. 문제가 계속되면 잠시 후 다시 방문해 주세요."
      action={
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void refresh()}>다시 시도</Button>
          {atlas && (
            <Link to="/atlas" className={buttonVariants({ variant: "outline" })}>
              IT Atlas 열기
            </Link>
          )}
          <Link to="/" className={buttonVariants({ variant: "outline" })}>
            홈으로
          </Link>
        </div>
      }
    />
  );
}

export function StandardContentErrorBoundary() {
  return (
    <StandardContentLayout>
      <RouteErrorBoundary />
    </StandardContentLayout>
  );
}

export function AtlasContentErrorBoundary() {
  return (
    <AtlasContentLayout>
      <RouteErrorBoundary atlas />
    </AtlasContentLayout>
  );
}

export function RootRouteErrorBoundary() {
  return (
    <RootLayout>
      <StandardContentErrorBoundary />
    </RootLayout>
  );
}

export function MotifinContentErrorBoundary() {
  return (
    <MotifinContentLayout>
      <RouteErrorBoundary />
    </MotifinContentLayout>
  );
}
