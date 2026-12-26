import { Skeleton } from "@/shared/ui/skeleton";

export function AtlasLoading() {
  return (
    <div className="grid gap-6" role="status" aria-busy="true">
      <p className="sr-only">IT Atlas 지식 지도를 불러오는 중입니다.</p>
      <div className="grid gap-2">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Skeleton className="h-[520px] w-full rounded-xl" />
        <Skeleton className="h-[420px] w-full rounded-xl" />
      </div>
    </div>
  );
}
