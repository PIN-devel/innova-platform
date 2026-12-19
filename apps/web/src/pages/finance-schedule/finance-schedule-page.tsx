import { useState } from "react";
import { Link, useLocation, useSearchParams, useNavigation, useRevalidator } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentUser, useSessionScope } from "@/features/auth/hooks";
import { scheduleQuery } from "@/entities/finance-schedule/queries";
import { selectedReviewMonth } from "@/shared/lib/finance-month";
import { Button } from "@/shared/ui/button";
import { MotifinHeader, MotifinMonth } from "@/shared/ui/motifin/presentation";
import { PlanEditor, OccurrenceEditor, ScheduleCommandButton } from "./schedule-forms";
const money = (v: string | null) =>
  v === null ? "미확인 금액 포함" : `${BigInt(v).toLocaleString("ko-KR")}원`;
export default function FinanceSchedulePage() {
  const client = useQueryClient(),
    owner = useCurrentUser().data!.id,
    { epoch } = useSessionScope(),
    location = useLocation(),
    [params, setParams] = useSearchParams(),
    navigation = useNavigation(),
    busy = navigation.state !== "idle",
    refresh = useRevalidator(),
    month = selectedReviewMonth("http://local" + location.pathname + location.search),
    query = useQuery({ ...scheduleQuery(client, owner, epoch, month), enabled: false }),
    view = query.data;
  const [managerOpen, setManagerOpen] = useState(() => Boolean(params.get("plan")));
  const [openOccurrenceIds, setOpenOccurrenceIds] = useState<Record<string, boolean>>({});
  if (!view)
    return (
      <div>
        <h1 className="text-2xl font-semibold">자금 일정</h1>
        <p>일정을 조회하지 못했습니다.</p>
        <Button onClick={() => void refresh.revalidate()}>다시 조회</Button>
      </div>
    );
  const id = params.get("plan") ?? undefined,
    plan = view.plans.find((p) => p.id === id),
    current = plan
      ? [...plan.versions]
          .filter((v) => v.fromMonth <= month)
          .sort((a, b) => b.fromMonth.localeCompare(a.fromMonth))[0]
      : undefined;
  const year = Number(month.slice(0, 4)),
    monthNum = Number(month.slice(5)),
    selectedDay = params.get("day"),
    days = new Date(Date.UTC(year, monthNum, 0)).getUTCDate(),
    offset = new Date(Date.UTC(year, monthNum - 1, 1)).getUTCDay();
  const selectDay = (date: string | null) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (date) n.set("day", date);
      else n.delete("day");
      return n;
    });
  return (
    <div className="mf-live-view" aria-busy={busy}>
      <MotifinHeader
        month={month}
        title="자금 일정"
        monthControl={
          <MotifinMonth
            label="일정 월"
            value={month}
            disabled={busy}
            onChange={(value) =>
              setParams((p) => {
                const n = new URLSearchParams(p);
                n.set("month", value);
                n.delete("day");
                return n;
              })
            }
          />
        }
      />
      <p className="mf-period">등록한 계획과 실제 거래를 구분해서 살펴봐요.</p>
      {query.isError && (
        <p role="status">최신 일정을 확인하지 못했습니다. 마지막 확인 값을 표시합니다.</p>
      )}
      <section className="mf-live-card mf-plan-summary">
        <span className="mf-eyebrow">이번 달 등록한 계획</span>
        <h2>등록한 계획 · 실제 기록과 분리</h2>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt>발생 확인 전 통장 유입 계획</dt>
          <dd>{money(view.summary.bankIncome)}</dd>
          <dt>발생 확인 전 통장 출금 계획</dt>
          <dd>{money(view.summary.bankOut)}</dd>
          <dt>카드 이용 계획 · 이후 납부</dt>
          <dd>{money(view.summary.cardUse)}</dd>
        </dl>
        <p className="text-sm">
          금액 미확인 {view.summary.unknownCount}건 · 포인트 제외 {view.summary.pointsExcluded}건.
          등록한 계획의 합계이며 모든 지출을 포함하지 않습니다. 예정액을 실제 소비·잔액에 더하거나
          미리 차감하지 않습니다.
        </p>
        <p className="text-sm text-muted-foreground">
          발생 확인·연결은 선택입니다. 예정일이 지났거나 연결 기록이 없어도 미납으로 단정하지
          않습니다. 휴일 이동·납부 알림·재고/구매 간격 예측은 제공하지 않습니다.
        </p>
      </section>
      <section className="mf-live-card mf-calendar-card" aria-label="월간 자금 일정">
        <div className="mf-section-heading">
          <h2>한 달의 일정</h2>
          <button className="mf-text-action" disabled={busy} onClick={() => selectDay(null)}>
            전체 보기
          </button>
        </div>
        <div className="mf-live-calendar">
          {["일", "월", "화", "수", "목", "금", "토"].map((day) => (
            <span key={day} className="mf-calendar-weekday">
              {day}
            </span>
          ))}
          {Array.from({ length: offset }, (_, i) => (
            <span key={`empty-${i}`} aria-hidden="true" />
          ))}
          {Array.from({ length: days }, (_, i) => {
            const date = `${month}-${String(i + 1).padStart(2, "0")}`,
              count =
                view.occurrences.filter((o) => o.date === date && !o.skipped).length +
                view.bills.filter((b) => b.dueDate === date).length;
            return (
              <button
                key={date}
                disabled={busy}
                aria-label={`${date} · 일정 ${count}건`}
                aria-pressed={selectedDay === date}
                className={count ? "has-event" : ""}
                onClick={() => selectDay(selectedDay === date ? null : date)}
              >
                <span>{i + 1}</span>
                {count > 0 && <i aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <p className="mf-muted">
          날짜를 눌러 등록한 일정과 자료의 청구를 살펴보세요. 일정이 없다는 것이 지출이 없다는 뜻은
          아닙니다.
        </p>
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">
          {selectedDay ? `${selectedDay} 일정` : "이번 조회월의 일정"}
        </h2>
        {selectedDay && (
          <button className="mf-text-action" onClick={() => selectDay(null)}>
            이번 달 전체 일정
          </button>
        )}
        {!view.occurrences.length && (
          <p>등록된 회차가 없습니다. 필요한 반복비·일회 계획만 추가하세요.</p>
        )}
        {view.occurrences
          .filter((item) => !selectedDay || item.date === selectedDay)
          .map((item) => (
            <OccurrenceEditor
              key={`${item.id}-${view.revision}`}
              fetcherKey={`finance-occ-${owner}-${epoch}-${item.id}`}
              open={Boolean(openOccurrenceIds[item.id])}
              onToggle={(isOpen) => setOpenOccurrenceIds((old) => ({ ...old, [item.id]: isOpen }))}
              view={view}
              item={item}
            />
          ))}
      </section>
      <section className="mf-live-card">
        <h2 className="text-lg font-semibold">자료에서 확인한 카드 청구</h2>
        {!view.bills.length && (
          <p>결제일 근거가 있는 청구가 없습니다. 미확인 청구를 0으로 간주하지 않습니다.</p>
        )}
        {view.bills
          .filter((b) => !selectedDay || b.dueDate === selectedDay)
          .map((b) => (
            <div key={b.documentId}>
              <p>
                {b.dueDate} · 명세 청구액 {money(b.amount)} ·{" "}
                {b.state === "matched" ? "은행 출금 연결 확인" : "실제 출금 연결 미확인"}
              </p>
              <Link
                className="text-primary underline"
                to={`/motifin/import?document=${b.documentId}`}
              >
                청구·출금 근거 확인
              </Link>
            </div>
          ))}
        <p className="text-sm text-muted-foreground">
          자료 청구는 계획 편집으로 덮어쓰지 않습니다. 청구 확인만으로 실제 통장 출금·납부 완료를
          확정하지 않습니다.
        </p>
      </section>
      <details
        className="mf-live-details"
        open={managerOpen}
        onToggle={(e) => setManagerOpen(e.currentTarget.open)}
      >
        <summary className="cursor-pointer py-2">일정 추가·이후 반복 관리</summary>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setManagerOpen(true);
              setParams((p) => {
                const n = new URLSearchParams(p);
                n.delete("plan");
                return n;
              });
            }}
          >
            새 일정
          </Button>
          {view.plans.map((p) => (
            <Button
              key={p.id}
              variant={p.id === id ? "default" : "outline"}
              disabled={busy}
              onClick={() => {
                setManagerOpen(true);
                setParams((old) => {
                  const n = new URLSearchParams(old);
                  n.set("plan", p.id);
                  return n;
                });
              }}
            >
              {p.versions.at(-1)!.title}
            </Button>
          ))}
        </div>
        <PlanEditor
          key={`${id ?? "new"}-${month}-${view.revision}`}
          fetcherKey={`finance-plan-${owner}-${epoch}-${id ?? "new"}-${month}`}
          view={view}
          id={id}
        />
        {plan && current?.active && (
          <ScheduleCommandButton
            key={`end-${plan.id}-${view.revision}`}
            fetcherKey={`finance-plan-stop-${owner}-${epoch}-${plan.id}-${month}`}
            view={view}
            change={{
              type: "plan",
              id: plan.id,
              terms: { ...current, fromMonth: month, active: false },
            }}
          >
            이번 조회월부터 이후 반복 중단
          </ScheduleCommandButton>
        )}
      </details>
      <section className="space-y-3" aria-label="이번 달 발견">
        <h2 className="text-lg font-semibold">이번 달 발견</h2>
        {!view.findings.length && (
          <p>
            지금 근거로 추가할 발견이 없습니다. 비교 기간 부족·관측 변화 없음도 정상 상태입니다.
          </p>
        )}
        {view.findings.map((f, index) => (
          <article key={`${f.type}-${index}`} className="space-y-2 rounded-md border p-4">
            <h3 className="font-semibold">{f.title}</h3>
            <p className="text-sm">{f.description}</p>
            {f.categoryId && (
              <>
                <Link
                  className="text-primary underline"
                  to={`/motifin/analysis?month=${month}&category=${f.categoryId}&focus=changes`}
                >
                  이번 달 카테고리 근거
                </Link>{" "}
                ·{" "}
                <Link
                  className="text-primary underline"
                  to={`/motifin/analysis?month=${new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 1)).toISOString().slice(0, 7)}&category=${f.categoryId}&focus=changes`}
                >
                  이전 달 근거
                </Link>
              </>
            )}
            {f.documentIds.map((doc) => (
              <Link
                key={doc}
                className="block text-primary underline"
                to={`/motifin/import?document=${doc}`}
              >
                연결한 실제 자료 확인
              </Link>
            ))}
          </article>
        ))}
      </section>
    </div>
  );
}
