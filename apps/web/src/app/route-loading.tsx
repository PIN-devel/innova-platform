import { useLocation } from "react-router";
import { MotifinContentLayout } from "./motifin-content-layout";
import RootLayout from "./root-layout";
import { AtlasContentLayout, StandardContentLayout } from "./content-layouts";
import { AtlasLoading } from "@/pages/atlas/atlas-loading";
import { AdminUsersLoading } from "@/pages/admin-users/admin-users-loading";
import { LoadingState } from "@/shared/ui/loading-state";

export function InitialRouteLoading() {
  const { pathname } = useLocation();
  return (
    <RootLayout>
      {pathname.startsWith("/motifin/") ? (
        <MotifinContentLayout>
          <div className="mf-live-card">
            <LoadingState label="금융 기록을 준비하고 있습니다." />
          </div>
        </MotifinContentLayout>
      ) : pathname === "/atlas" ? (
        <AtlasContentLayout>
          <AtlasLoading />
        </AtlasContentLayout>
      ) : (
        <StandardContentLayout>
          {pathname === "/admin/users" ? (
            <AdminUsersLoading />
          ) : (
            <LoadingState label="페이지를 준비하고 있습니다." />
          )}
        </StandardContentLayout>
      )}
    </RootLayout>
  );
}
