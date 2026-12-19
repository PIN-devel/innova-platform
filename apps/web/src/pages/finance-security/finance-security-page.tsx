import { useEffect, useLayoutEffect, useRef } from "react";
import { Link, useFetcher, useRevalidator, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentUser, useSessionScope } from "@/features/auth/hooks";
import { pdfPasswordStatusQuery } from "@/entities/finance-pdf-password/queries";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { MotifinHeader, MotifinSection } from "@/shared/ui/motifin/presentation";
import { selectedReviewMonth } from "@/shared/lib/finance-month";
import { ArrowRight } from "lucide-react";
export default function FinanceSecurityPage() {
  const [params] = useSearchParams(),
    month = selectedReviewMonth("https://local?" + params.toString());
  const client = useQueryClient(),
    owner = useCurrentUser().data!.id,
    { epoch } = useSessionScope(),
    query = useQuery({ ...pdfPasswordStatusQuery(client, owner, epoch), enabled: false }),
    fetcher = useFetcher<{ deleted?: boolean; error?: string }>({
      key: `pdf-delete-${owner}-${epoch}`,
    }),
    refresh = useRevalidator(),
    password = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (fetcher.state === "submitting" && password.current) password.current.value = "";
  }, [fetcher.state]);
  useLayoutEffect(() => {
    if (password.current) password.current.value = "";
  }, [epoch]);
  useEffect(() => {
    const clear = () => {
      if (password.current) password.current.value = "";
    };
    window.addEventListener("pagehide", clear);
    return () => {
      window.removeEventListener("pagehide", clear);
      clear();
    };
  }, []);
  const status = query.data;
  return (
    <div className="mf-live-view">
      <MotifinHeader month={month} title="설정" backTo={`/motifin/review?month=${month}`} />
      <MotifinSection title="내 기록 관리">
        <Link className="mf-evidence-link" to={`/motifin/import?month=${month}`}>
          <span>
            <strong>은행·카드 자료 가져오기</strong>
            <small>여러 달 자료 갱신·확인</small>
          </span>
          <ArrowRight size={16} />
        </Link>
        <Link
          className="mf-evidence-link"
          to={`/motifin/spending?manage=categories&month=${month}`}
        >
          <span>
            <strong>카테고리 관리</strong>
            <small>추가·이름 변경·병합·미분류로 이동</small>
          </span>
          <ArrowRight size={16} />
        </Link>
        <Link className="mf-evidence-link" to={`/motifin/schedule?month=${month}`}>
          <span>
            <strong>반복 일정 관리</strong>
            <small>이번 회차와 이후 반복을 구분</small>
          </span>
          <ArrowRight size={16} />
        </Link>
      </MotifinSection>
      <section className="mf-live-card">
        <h2 className="text-lg font-semibold">은행 PDF 암호 선택 저장</h2>
        {!status ? (
          <>
            <p>저장 상태를 확인하지 못했습니다.</p>
            <Button onClick={() => void refresh.revalidate()}>다시 조회</Button>
          </>
        ) : (
          <>
            <p>
              {status.stored
                ? "계정에 PDF 암호가 저장되어 있습니다."
                : "저장된 PDF 암호가 없습니다."}
            </p>
            {status.updatedAt && (
              <p className="text-sm">
                마지막 변경 {new Date(status.updatedAt).toLocaleString("ko-KR")}
              </p>
            )}
            {(!status.available || (status.stored && !status.canUse)) && (
              <p role="status">
                저장 암호를 사용할 수 없는 상태입니다. 수동 입력 가져오기는 계속 사용할 수 있습니다.
                기존 저장값을 자동 삭제하거나 덮어쓰지 않습니다.
              </p>
            )}
            <p>
              암호 값은 이 화면에서 표시하지 않습니다. 파일을 선택하고 가져오기를 실행할 때만
              계정·현재 세션을 확인해 일시 재사용합니다. 원파일은 서버에 보내지 않습니다.
            </p>
            <Link
              className="text-primary underline"
              to={`/motifin/import?pdf-secret=change&month=${month}`}
            >
              PDF를 열어 암호 저장·변경하기
            </Link>
            {status.stored && (
              <fetcher.Form method="post" className="space-y-3">
                <input name="intent" value="delete-pdf-password" type="hidden" />
                <input name="revision" value={status.revision} type="hidden" />
                <label className="block">
                  계정 비밀번호 · 최근 재확인이 필요한 경우
                  <Input
                    ref={password}
                    aria-label="삭제 계정 비밀번호"
                    name="accountPassword"
                    type="password"
                    autoComplete="current-password"
                    maxLength={128}
                    required={status.reauthRequired}
                    disabled={fetcher.state !== "idle"}
                  />
                </label>
                <p className="text-sm">
                  선택 저장을 해제하면 계정의 암호를 삭제하고 진행 중인 재사용을 중단합니다. 이미
                  브라우저에 전달된 값을 물리적으로 회수하는 기능은 아닙니다.
                </p>
                <Button type="submit" variant="destructive" disabled={fetcher.state !== "idle"}>
                  선택 저장 해제·삭제
                </Button>
              </fetcher.Form>
            )}
          </>
        )}
        {fetcher.data?.deleted && <p role="status">계정에서 PDF 암호를 삭제했습니다.</p>}
        {fetcher.data?.error && <p role="alert">{fetcher.data.error}</p>}
      </section>
      <p className="text-sm text-muted-foreground">
        이번만 직접 입력은 저장값 삭제와 다릅니다. 암호·계정 비밀번호는 브라우저 영구 저장소나 금융
        조회 캐시에 보관하지 않습니다. 같은 브라우저의 다른 탭에서 변경·삭제한 경우 진행 중 재사용을
        중단합니다.
      </p>
    </div>
  );
}
