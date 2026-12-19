import { useState } from "react";
import { Link, useFetcher, useRevalidator, useNavigation } from "react-router";
import type {
  ScheduleCommand,
  ScheduleView,
  ScheduleTerms,
  ScheduleOverride,
} from "@innova/contracts";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { financeMoney } from "@/shared/ui/motifin/format";
type SaveResult = { revision?: number; verified?: boolean; error?: string; conflict?: boolean };
function Status({ result }: { result?: SaveResult }) {
  const refresh = useRevalidator();
  return (
    <>
      {result?.error && (
        <p role="alert" className="text-destructive">
          {result.error}
        </p>
      )}
      {result?.revision && (
        <p role="status">
          {result.verified
            ? "일정을 저장·재조회했습니다."
            : "저장은 완료했습니다. 재조회를 다시 확인해 주세요."}
        </p>
      )}
      {result?.conflict && (
        <Button type="button" variant="outline" onClick={() => void refresh.revalidate()}>
          최신 일정 다시 조회
        </Button>
      )}
    </>
  );
}
export function ScheduleCommandButton({
  view,
  change,
  fetcherKey,
  children,
}: {
  view: ScheduleView;
  change: ScheduleCommand["change"];
  fetcherKey?: string;
  children: React.ReactNode;
}) {
  const fetcher = useFetcher<SaveResult>(fetcherKey ? { key: fetcherKey } : undefined),
    [operationId] = useState(() => crypto.randomUUID()),
    navigation = useNavigation();
  return (
    <fetcher.Form method="post">
      <input
        name="command"
        type="hidden"
        value={JSON.stringify({ operationId, expectedRevision: view.revision, change })}
      />
      <Button
        type="submit"
        variant="outline"
        disabled={fetcher.state !== "idle" || navigation.state !== "idle"}
      >
        {fetcher.state === "idle" ? children : "저장 중…"}
      </Button>
      <Status result={fetcher.data} />
    </fetcher.Form>
  );
}
export function PlanEditor({
  view,
  id,
  fetcherKey,
}: {
  view: ScheduleView;
  id?: string;
  fetcherKey?: string;
}) {
  const plan = view.plans.find((p) => p.id === id),
    terms = plan
      ? ([...plan.versions]
          .filter((v) => v.fromMonth <= view.month)
          .sort((a, b) => b.fromMonth.localeCompare(a.fromMonth))[0] ?? plan.versions[0])
      : undefined,
    [planId] = useState(() => id ?? crypto.randomUUID()),
    [value, setValue] = useState<ScheduleTerms>(() => ({
      ...terms,
      fromMonth: view.month,
      active: true,
      title: terms?.title ?? "",
      day: terms?.day ?? 1,
      amount: terms?.amount ?? null,
      direction: terms?.direction ?? "expense",
      method: terms?.method ?? "bank",
      certainty: terms?.certainty ?? "estimate",
      repeat: terms?.repeat ?? "monthly",
      note: terms?.note ?? "",
    })),
    fetcher = useFetcher<SaveResult>(fetcherKey ? { key: fetcherKey } : undefined),
    [operationId] = useState(() => crypto.randomUUID()),
    navigation = useNavigation(),
    busy = fetcher.state !== "idle" || navigation.state !== "idle";
  return (
    <fetcher.Form
      method="post"
      className="space-y-3 rounded-md border p-4"
      aria-label="일정 등록·반복 변경"
    >
      <h2 className="text-lg font-semibold">
        {plan ? "조회월부터 이후 반복 변경" : "입출금 계획 추가"}
      </h2>
      {terms?.active === false && (
        <p role="status">중단된 반복입니다. 반영하면 적용 시작 월부터 다시 활성화합니다.</p>
      )}
      <input
        name="command"
        type="hidden"
        value={JSON.stringify({
          operationId,
          expectedRevision: view.revision,
          change: { type: "plan", id: planId, terms: value },
        })}
      />
      <label className="block">
        일정 이름
        <Input
          aria-label="일정 이름"
          required
          maxLength={100}
          value={value.title}
          disabled={busy}
          onChange={(e) => setValue((v) => ({ ...v, title: e.target.value }))}
        />
      </label>
      <label className="block">
        적용 시작 월
        <Input
          aria-label="적용 시작 월"
          type="month"
          required
          min="1900-01"
          max="2199-12"
          value={value.fromMonth}
          disabled={busy}
          onChange={(e) => setValue((v) => ({ ...v, fromMonth: e.target.value }))}
        />
      </label>
      <label className="block">
        매월 예정일 (1~31일)
        <Input
          aria-label="예정일"
          type="number"
          min={1}
          max={31}
          required
          value={value.day}
          disabled={busy}
          onChange={(e) => setValue((v) => ({ ...v, day: Number(e.target.value) }))}
        />
      </label>
      <label className="block">
        예정 금액 · 모르면 비워두세요
        <Input
          aria-label="예정 금액"
          pattern="0|[1-9][0-9]{0,24}"
          value={value.amount ?? ""}
          disabled={busy}
          onChange={(e) =>
            setValue((v) => ({ ...v, amount: e.target.value === "" ? null : e.target.value }))
          }
        />
      </label>
      <TermsFields
        value={value}
        set={(patch) => setValue((v) => ({ ...v, ...patch }))}
        disabled={busy}
      />
      <label className="block">
        주기
        <select
          aria-label="일정 주기"
          className="ml-2 min-h-11 rounded-md border bg-background p-2"
          value={value.repeat}
          disabled={busy}
          onChange={(e) =>
            setValue((v) => ({ ...v, repeat: e.target.value as ScheduleTerms["repeat"] }))
          }
        >
          <option value="monthly">매월 · 직접 정한 일정</option>
          <option value="once">한 번</option>
        </select>
      </label>
      <p className="text-sm text-muted-foreground">
        {value.fromMonth} 회차부터 이후 반복에 적용합니다. 이전 회차와 사용자가 따로 수정한
        회차·연결 거래는 보존합니다. 31일처럼 없는 날짜는 해당 월 말일로 제한하며 휴일은 자동
        이동하지 않습니다.
      </p>
      <Button type="submit" disabled={busy}>
        {busy ? "저장 중…" : "일정 반영"}
      </Button>
      <Status result={fetcher.data} />
    </fetcher.Form>
  );
}
function TermsFields({
  value,
  set,
  disabled,
}: {
  value: Pick<ScheduleTerms, "direction" | "method" | "certainty" | "note">;
  set: (patch: Partial<ScheduleTerms>) => void;
  disabled: boolean;
}) {
  return (
    <>
      <label className="block">
        자금 구분
        <select
          aria-label="자금 구분"
          className="ml-2 min-h-11 rounded-md border bg-background p-2"
          value={value.direction}
          disabled={disabled}
          onChange={(e) =>
            set({
              direction: e.target.value as ScheduleTerms["direction"],
              ...(e.target.value !== "expense" ? { method: "bank" as const } : {}),
            })
          }
        >
          <option value="income">수입 계획</option>
          <option value="expense">지출 계획</option>
          <option value="transfer">다른 계좌로 이체</option>
        </select>
      </label>
      <label className="block">
        결제·지급 방식
        <select
          aria-label="결제 방식"
          className="ml-2 min-h-11 rounded-md border bg-background p-2"
          value={value.method}
          disabled={disabled}
          onChange={(e) => set({ method: e.target.value as ScheduleTerms["method"] })}
        >
          <option value="bank">월급·소비 통장</option>
          {value.direction === "expense" && (
            <>
              <option value="card">카드 이용 · 이후 납부</option>
              <option value="points">포인트 · 현금 계산 제외</option>
            </>
          )}
        </select>
      </label>
      <label className="block">
        금액 근거
        <select
          aria-label="금액 근거"
          className="ml-2 min-h-11 rounded-md border bg-background p-2"
          value={value.certainty}
          disabled={disabled}
          onChange={(e) => set({ certainty: e.target.value as ScheduleTerms["certainty"] })}
        >
          <option value="estimate">예상액</option>
          <option value="confirmed">사용자가 확인한 예정액</option>
        </select>
      </label>
      <label className="block">
        메모
        <Input
          aria-label="일정 메모"
          maxLength={1000}
          value={value.note}
          disabled={disabled}
          onChange={(e) => set({ note: e.target.value })}
        />
      </label>
    </>
  );
}
export function OccurrenceEditor({
  view,
  item,
  fetcherKey,
  open,
  onToggle,
}: {
  view: ScheduleView;
  item: ScheduleView["occurrences"][number];
  fetcherKey?: string;
  open?: boolean;
  onToggle?: (open: boolean) => void;
}) {
  const {
      planId,
      originMonth,
      title,
      date,
      amount,
      direction,
      method,
      certainty,
      note,
      skipped,
      evidenceId,
    } = item,
    [value, setValue] = useState<ScheduleOverride>({
      planId,
      originMonth,
      title,
      date,
      amount,
      direction,
      method,
      certainty,
      note,
      skipped,
      evidenceId,
    }),
    fetcher = useFetcher<SaveResult>(fetcherKey ? { key: fetcherKey } : undefined),
    [operationId] = useState(() => crypto.randomUUID()),
    navigation = useNavigation(),
    busy = fetcher.state !== "idle" || navigation.state !== "idle";
  const candidates = view.evidence.filter((e) =>
    value.direction === "income"
      ? e.kind === "bank-in" || e.kind === "manual-income"
      : value.direction === "transfer"
        ? e.kind === "bank-out"
        : value.method === "card"
          ? e.kind === "card-purchase"
          : value.method === "bank"
            ? e.kind === "bank-out" || e.kind === "card-bill" || e.kind === "manual-expense"
            : false,
  );
  return (
    <details
      className="space-y-3 rounded-md border p-3"
      open={open}
      onToggle={(e) => onToggle?.(e.currentTarget.open)}
    >
      <summary className="cursor-pointer py-2">
        {item.date} · {item.title} ·{" "}
        {item.amount === null ? "금액 미확인" : financeMoney(item.amount)} ·{" "}
        {item.skipped
          ? "건너뜀"
          : item.linked?.sourceReview
            ? "자료 재확인 필요"
            : item.linked?.kind === "card-bill"
              ? "청구 확인 · 출금 미확인"
              : item.linked
                ? "실제 기록 연결"
                : item.datePassed
                  ? "예정일 지남 · 발생 미확인"
                  : "발생 확인 전"}
      </summary>
      {item.stopped && (
        <p className="text-sm">반복은 중단되었으며 이전에 연결한 실제 기록을 보존합니다.</p>
      )}
      {item.clamped && <p className="text-sm">원래 예정일이 없어 이달 말일로 제한했습니다.</p>}
      {item.linked && (
        <div className="space-y-1 text-sm">
          <p>
            {item.linked.kind === "card-bill"
              ? "명세 청구 근거 · 실제 출금 아님"
              : "연결한 실제 기록"}
            : {item.linked.date} · {financeMoney(item.linked.amount)}
            {item.linked.refundAmount !== "0"
              ? ` · 연결 환불 ${financeMoney(item.linked.refundAmount)} 반영`
              : ""}
          </p>
          {item.difference !== null && (
            <p>계획 대비 연결 기록의 차이: {financeMoney(item.difference)}</p>
          )}
          {item.linked.documentId ? (
            <Link
              className="text-primary underline"
              to={`/motifin/import?document=${encodeURIComponent(item.linked.documentId)}`}
            >
              연결한 자료 보기
            </Link>
          ) : (
            <Link
              className="text-primary underline"
              to={`/motifin/transactions?event=${encodeURIComponent(item.linked.id)}&month=${view.month}`}
            >
              연결한 수기 거래 보기
            </Link>
          )}
        </div>
      )}
      {item.linkMissing && (
        <p role="status">연결했던 자료를 조회하지 못했습니다. 발생을 확정하지 않습니다.</p>
      )}
      <fetcher.Form method="post" className="space-y-3">
        <input
          name="command"
          type="hidden"
          value={JSON.stringify({
            operationId,
            expectedRevision: view.revision,
            change: { type: "occurrence", override: value },
          })}
        />
        <p className="text-sm">
          이번 회차만 변경합니다. 다음 반복에는 적용하지 않습니다. 이전/다음 달로 직접 옮긴 회차는
          실제 예정일의 달에서 표시합니다.
        </p>
        <label className="block">
          이번 회차 이름
          <Input
            aria-label="이번 회차 이름"
            required
            maxLength={100}
            value={value.title}
            disabled={busy}
            onChange={(e) => setValue((v) => ({ ...v, title: e.target.value }))}
          />
        </label>
        <label className="block">
          이번 회차 날짜
          <Input
            aria-label="이번 회차 날짜"
            type="date"
            required
            value={value.date}
            disabled={busy}
            onChange={(e) => setValue((v) => ({ ...v, date: e.target.value }))}
          />
        </label>
        <label className="block">
          이번 회차 금액
          <Input
            aria-label="이번 회차 금액"
            pattern="0|[1-9][0-9]{0,24}"
            value={value.amount ?? ""}
            disabled={busy}
            onChange={(e) =>
              setValue((v) => ({ ...v, amount: e.target.value === "" ? null : e.target.value }))
            }
          />
        </label>
        <TermsFields
          value={value}
          set={(patch) => setValue((v) => ({ ...v, ...patch }))}
          disabled={busy}
        />
        <label className="block">
          실제 거래·청구 근거 연결 (선택)
          <select
            aria-label="실제 거래 연결"
            className="mt-1 min-h-11 w-full min-w-0 rounded-md border bg-background p-2"
            value={value.evidenceId ?? ""}
            disabled={busy || value.skipped}
            onChange={(e) => setValue((v) => ({ ...v, evidenceId: e.target.value || null }))}
          >
            <option value="">아직 연결하지 않음 · 미납 판정 아님</option>
            {candidates.map((e) => (
              <option key={e.id} value={e.id} disabled={e.sourceReview}>
                {e.date} · {e.description.slice(0, 45)} · {financeMoney(e.amount)} ·{" "}
                {e.kind === "card-bill"
                  ? "청구 근거/실출금 아님"
                  : e.kind === "card-purchase"
                    ? "카드 이용"
                    : e.kind === "bank-in"
                      ? "은행 입금"
                      : e.kind === "manual-income"
                        ? "수기 수입"
                        : e.kind === "manual-expense"
                          ? "수기 지출"
                          : "은행 출금"}
                {e.refundAmount !== "0" ? " · 연결 환불 반영" : ""}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" disabled={busy}>
          {busy ? "저장 중…" : "이번 회차 저장"}
        </Button>
        <Status result={fetcher.data} />
      </fetcher.Form>
      <ScheduleCommandButton
        view={view}
        fetcherKey={fetcherKey ? `${fetcherKey}-skip` : undefined}
        change={{
          type: "occurrence",
          override: { ...value, skipped: !value.skipped, evidenceId: null },
        }}
      >
        {value.skipped ? "이번 회차 다시 포함" : "이번 회차 건너뛰기 · 연결 해제"}
      </ScheduleCommandButton>
    </details>
  );
}
