import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigation, useRevalidator } from "react-router";
import { useCurrentUser } from "@/features/auth/hooks";
import { LogoutButton } from "@/features/auth/logout-button";
import { attachSessionRevalidationListeners } from "@/features/auth/revalidation-listeners";
import { cn } from "cn";

const navItemClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "touch-target flex min-h-11 items-center rounded-lg px-3 text-sm font-medium",
    isActive ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-muted",
  );

function productName(pathname: string) {
  if (pathname === "/motifin" || pathname.startsWith("/motifin/")) return "MOTIFIN";
  if (pathname === "/exam" || pathname.startsWith("/exam/")) return "Exam Drill";
  if (pathname === "/ai") return "AI Lab";
  if (pathname.startsWith("/admin")) return "관리자";
  if (pathname === "/login") return "로그인";
  if (pathname === "/signup") return "회원가입";
  return "홈";
}

export default function RootLayout({ children }: { children?: ReactNode }) {
  const currentUser = useCurrentUser();
  const location = useLocation();
  const navigation = useNavigation();
  const { revalidate } = useRevalidator();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    return attachSessionRevalidationListeners(window, document, () => {
      void revalidate();
    });
  }, [revalidate]);
  useEffect(() => {
    setMenuOpen(false);
    window.scrollTo(0, 0);
  }, [location.pathname, location.search]);

  const isMotifinRoute =
    location.pathname === "/motifin" || location.pathname.startsWith("/motifin/");
  const isApprovedAdmin =
    currentUser.data?.role === "admin" && currentUser.data.approvalStatus === "approved";
  const showAdminLink =
    currentUser.data?.role === "admin" && currentUser.data.approvalStatus !== "rejected";

  return (
    <div className="flex min-h-dvh flex-col bg-background font-sans text-foreground lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:inline-flex focus:min-h-11 focus:min-w-11 focus:items-center focus:absolute focus:z-50 focus:rounded-md focus:bg-card focus:px-4 focus:py-2 focus:text-primary focus:outline-2 focus:outline-ring"
      >
        본문으로 건너뛰기
      </a>
      <header className="sticky top-0 z-30 flex shrink-0 items-center gap-3 border-b border-border bg-card px-4 py-2 lg:hidden">
        <Link
          to="/"
          className="touch-target relative inline-flex size-11 shrink-0 items-center justify-center rounded-lg"
        >
          <img src="/brand/innova-mark.svg" alt="" className="size-8 shrink-0" />
          <span className="sr-only">Innova Platform</span>
        </Link>
        <p className="min-w-0 flex-1 truncate text-sm font-medium">
          {productName(location.pathname)}
        </p>
        <button
          type="button"
          className="touch-target inline-flex min-h-11 items-center rounded-lg border border-border bg-background px-3 text-sm font-medium"
          aria-expanded={menuOpen}
          aria-controls="app-nav"
          onClick={() => setMenuOpen((open) => !open)}
        >
          메뉴
        </button>
      </header>
      <aside
        id="app-nav"
        className={cn(
          "border-border bg-card lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:border-r",
          menuOpen ? "max-lg:fixed max-lg:inset-0 max-lg:z-40 flex flex-col" : "max-lg:hidden",
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-4">
          <Link
            to="/"
            className="touch-target inline-flex min-h-11 items-center gap-2 rounded-lg text-base font-semibold tracking-tight"
          >
            <img src="/brand/innova-mark.svg" alt="" className="size-8 shrink-0" />
            <span>Innova Platform</span>
          </Link>
          <button
            type="button"
            className="touch-target inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium lg:hidden"
            onClick={() => setMenuOpen(false)}
          >
            닫기
          </button>
        </div>
        <nav className="grid gap-1 px-3 py-4" aria-label="주요 탐색">
          <NavLink to="/" end className={navItemClass}>
            홈
          </NavLink>
          <NavLink to="/exam" className={navItemClass}>
            Exam Drill
          </NavLink>
          <NavLink
            to="/motifin/review"
            className={() => navItemClass({ isActive: isMotifinRoute })}
          >
            MOTIFIN
          </NavLink>
          {isApprovedAdmin && (
            <NavLink to="/ai" className={navItemClass}>
              AI Lab
            </NavLink>
          )}
        </nav>
        <nav className="mt-auto grid gap-1 border-t border-border px-3 py-4" aria-label="계정 메뉴">
          {currentUser.isPending ? (
            <span role="status" className="px-3 text-xs text-muted-foreground">
              계정 확인 중…
            </span>
          ) : currentUser.isError ? (
            <>
              <span
                role="status"
                className="rounded-md bg-warning px-3 py-2 text-xs text-warning-foreground"
              >
                계정 상태 확인 오류
              </span>
              <Link className={navItemClass({ isActive: false })} to="/login">
                로그인
              </Link>
              <Link className={navItemClass({ isActive: false })} to="/signup">
                회원가입
              </Link>
            </>
          ) : currentUser.data ? (
            <>
              <span
                className="truncate px-3 text-sm text-muted-foreground"
                title={currentUser.data.email}
              >
                {currentUser.data.email}
              </span>
              {showAdminLink && (
                <Link
                  className={navItemClass({ isActive: location.pathname.startsWith("/admin") })}
                  to="/admin/users"
                >
                  사용자 승인
                </Link>
              )}
              {currentUser.data.approvalStatus === "rejected" && (
                <Link className={navItemClass({ isActive: false })} to="/signup-rejected">
                  가입 결과
                </Link>
              )}
              <LogoutButton />
            </>
          ) : (
            <>
              <Link
                className={navItemClass({ isActive: location.pathname === "/login" })}
                to="/login"
              >
                로그인
              </Link>
              <Link
                className={navItemClass({ isActive: location.pathname === "/signup" })}
                to="/signup"
              >
                회원가입
              </Link>
            </>
          )}
        </nav>
      </aside>
      <div className="min-w-0">
        {navigation.state !== "idle" && (
          <p role="status" className="px-4 pt-3 text-sm text-muted-foreground">
            페이지 이동 중…
          </p>
        )}
        {children ?? <Outlet />}
      </div>
    </div>
  );
}
