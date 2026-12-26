import type { ReactNode } from "react";
import { Outlet } from "react-router";

export function StandardContentLayout({ children }: { children?: ReactNode }) {
  return (
    <main id="main-content" className="mx-auto w-full max-w-[1120px] px-4 py-8 sm:px-6">
      {children ?? <Outlet />}
    </main>
  );
}

export function AtlasContentLayout({ children }: { children?: ReactNode }) {
  return (
    <main
      id="main-content"
      className="mx-auto w-full max-w-[1280px] px-4 pb-16 pt-6 sm:px-6 lg:pb-10 lg:pt-8"
    >
      {children ?? <Outlet />}
    </main>
  );
}
