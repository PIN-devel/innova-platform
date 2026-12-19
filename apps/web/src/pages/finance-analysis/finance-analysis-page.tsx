import { Link, useLocation, useSearchParams, useRevalidator, useNavigation } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, SlidersHorizontal } from "lucide-react";
import { useCurrentUser, useSessionScope } from "@/features/auth/hooks";
import { analysisQuery } from "@/entities/finance-analysis/queries";
import { financeMoney as money, visualRatio } from "@/shared/ui/motifin/format";
import { selectedReviewMonth } from "@/shared/lib/finance-month";
import { Button } from "@/shared/ui/button";
import { MotifinHeader, MotifinMonth, MotifinSection } from "@/shared/ui/motifin/presentation";
const percent = (value: string | number | null) => {
  if (value === null) return "비율 확인 불가";
  const v = BigInt(value),
    abs = v < 0n ? -v : v;
  return `${v < 0n ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}%`;
};
const lenses = [
  ["size", "어디에 썼나", "큰 구성부터 거래까지"],
  ["changes", "무엇이 달라졌나", "관측 변화의 근거"],
  ["recurrence", "반복·일회성", "예정과 실제 구분"],
  ["classification", "분류 확인", "미분류·복합 결제 정리"],
];
export default function FinanceAnalysisPage() {
  const client = useQueryClient(),
    owner = useCurrentUser().data!.id,
    { epoch } = useSessionScope(),
    location = useLocation(),
    [params, setParams] = useSearchParams(),
    refresh = useRevalidator(),
    navigation = useNavigation(),
    busy = navigation.state !== "idle";
  const month = selectedReviewMonth("http://local" + location.pathname + location.search),
    query = useQuery({ ...analysisQuery(client, owner, epoch, month), enabled: false }),
    view = query.data;
  if (!view)
    return (
      <div>
        <h1>소비 분석</h1>
        <p>분석을 확인하지 못했습니다.</p>
        <Button disabled={busy} onClick={() => void refresh.revalidate()}>
          다시 조회
        </Button>
      </div>
    );
  const focus = params.get("focus") ?? "size",
    sort = params.get("sort") ?? "amount",
    selected =
      params.get("category") ??
      (focus === "classification" && view.categories.some((c) => c.id === "unclassified")
        ? "unclassified"
        : null),
    category = view.categories.find((c) => c.id === selected);
  const set = (key: string, value: string | null) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  const categories = [...view.categories].sort((a, b) => {
    const x = BigInt(
        sort === "increase" || sort === "decrease" ? (a.observedChange ?? "0") : a.net,
      ),
      y = BigInt(sort === "increase" || sort === "decrease" ? (b.observedChange ?? "0") : b.net);
    return x === y
      ? a.name.localeCompare(b.name)
      : sort === "decrease"
        ? x < y
          ? -1
          : 1
        : x > y
          ? -1
          : 1;
  });
  const merchants = view.merchants.filter((m) => !selected || m.categoryIds.includes(selected)),
    returnTo = encodeURIComponent(location.pathname + location.search),
    maxTrend = view.trend
      .reduce((max, p) => {
        const amount = selected
          ? p.total === null
            ? null
            : (p.categories.find((c) => c.categoryId === selected)?.amount ?? "0")
          : p.total;
        const n = BigInt(amount ?? "0");
        return (n < 0n ? -n : n) > max ? (n < 0n ? -n : n) : max;
      }, 1n)
      .toString();
  return (
    <div aria-busy={busy} className="mf-live-view">
      <MotifinHeader
        month={month}
        title="소비 분석"
        monthControl={
          <MotifinMonth
            label="분석 월"
            value={month}
            disabled={busy}
            onChange={(v) => set("month", v)}
          />
        }
      />
      {busy && <p role="status">분석을 갱신하고 있습니다.</p>}
      {query.isError && <p role="status">갱신에 실패해 마지막 확인 값을 표시합니다.</p>}
      <div className="mf-spending-toolbar">
        {category ? (
          <button className="mf-text-action" disabled={busy} onClick={() => set("category", null)}>
            <ArrowLeft size={15} />
            전체 소비로
          </button>
        ) : (
          <span className="mf-eyebrow">규모에서 원인으로</span>
        )}
        <Link className="mf-text-action" to={`/motifin/spending?month=${month}&manage=categories`}>
          <SlidersHorizontal size={15} />
          카테고리 관리
        </Link>
      </div>
      <p className="mf-muted">
        카드 관측 {money(view.sources.card)} / 수기 지출 {money(view.sources.manual)} · 출처별 확보
        금액이며 은행 잔액에 합산하지 않습니다.
      </p>
      <div className="mf-page-intro">
        <h2>{category?.name ?? "어디서 달라졌는지 살펴보세요."}</h2>
        <p>확보한 거래에서 카테고리·가맹점과 실제 거래를 함께 봐요.</p>
      </div>
      <div className="mf-inline-warning">
        {view.coverage === "missing"
          ? "선택한 이용월의 자료가 없습니다."
          : "명세는 전체 이용월을 증명하지 않습니다. 비중·증감은 확보한 거래 안에서만 해석해 주세요."}
        {view.sourceReview && " 자료 정정·중복 후보가 있어 비교를 보류합니다."}
      </div>
      <section className="mf-spending-overview" aria-label="관측 소비 요약">
        <div className="mf-total-line">
          <span>{category ? "이 카테고리" : "확보한 거래의 소비 순액"}</span>
          <strong>{money(category?.net ?? view.total)}</strong>
        </div>
        <p className="mf-spending-delta">
          관측 차이 {category ? money(category.observedChange) : "전체 월 비교 보류"} · 전체 월
          증감과 다릅니다.
        </p>
        <dl className="mf-spending-metrics">
          <div>
            <dt>구매 · 취소 전</dt>
            <dd>{category?.purchaseCount ?? view.stats.purchaseCount}건</dd>
          </div>
          <div>
            <dt>건당 평균 · 취소 전</dt>
            <dd>{money(category ? category.averagePurchase : view.stats.averagePurchase)}</dd>
          </div>
          <div>
            <dt>연결 환불</dt>
            <dd>{category?.refundCount ?? view.stats.refundCount}건</dd>
          </div>
        </dl>
        <p className="mf-muted">
          원거래 {category?.transactionCount ?? view.stats.transactionCount}건 · 확인 전 제외{" "}
          {view.excludedCount}건. 분할 배분행은 원거래 건수를 늘리지 않습니다.
        </p>
      </section>
      <nav aria-label="소비 분석 관점" className="mf-analysis-lenses">
        {lenses.map(([id, label, hint]) => (
          <button
            disabled={busy}
            key={id}
            aria-pressed={focus === id}
            onClick={() =>
              setParams((p) => {
                const n = new URLSearchParams(p);
                n.set("focus", id);
                n.delete("category");
                return n;
              })
            }
          >
            <strong>{label}</strong>
            <small>{hint}</small>
          </button>
        ))}
      </nav>
      {focus === "recurrence" && (
        <MotifinSection title="반복과 일회성은 확인이 필요해요">
          <p>
            같은 가맹점이나 할부 청구만으로 반복 구매를 단정하지 않습니다. 확인한 반복비·일회 계획은
            자금 일정에서 등록해 실제 기록과 연결할 수 있어요.
          </p>
          <Link className="mf-text-action" to={`/motifin/schedule?month=${month}`}>
            자금 일정 확인 <ArrowRight size={14} />
          </Link>
        </MotifinSection>
      )}
      {focus === "classification" && (
        <Link
          className="mf-classification-cta"
          to={`/motifin/spending?month=${month}&category=unclassified`}
        >
          <span>
            목적을 확인할 거래<strong>미분류 · 금액 나누기</strong>
          </span>
          <ArrowRight size={17} />
        </Link>
      )}
      {!category && (
        <MotifinSection
          className="mf-side"
          title={focus === "changes" ? "변화를 만든 카테고리" : "카테고리에서 더 알아보기"}
        >
          <label className="mf-field">
            정렬
            <select
              disabled={busy}
              aria-label="카테고리 정렬"
              value={sort}
              onChange={(e) => set("sort", e.target.value)}
            >
              <option value="amount">관측 금액 큰 순</option>
              <option value="increase">관측 증가 큰 순</option>
              <option value="decrease">관측 감소 큰 순</option>
            </select>
          </label>
          <ul className="mf-category-ranking">
            {categories.map((c, index) => (
              <li key={c.id}>
                <button disabled={busy} onClick={() => set("category", c.id)}>
                  <span className="mf-rank">{index + 1}</span>
                  <span className="mf-category-ranking-name">
                    <strong>{c.name}</strong>
                    <small>
                      원거래 {c.transactionCount}건 · {percent(c.shareBasisPoints)}
                    </small>
                    <i className="mf-category-mini-track" aria-hidden="true">
                      <i
                        style={{
                          width:
                            c.shareBasisPoints === null
                              ? "0%"
                              : `${Number(BigInt(c.shareBasisPoints)) / 100}%`,
                        }}
                      />
                    </i>
                  </span>
                  <span className="mf-category-ranking-value">
                    <strong>{money(c.net)}</strong>
                    <small>관측 차이 {money(c.observedChange)}</small>
                  </span>
                  <ArrowRight size={14} />
                </button>
              </li>
            ))}
          </ul>
          {!categories.length && <p className="mf-muted">비교할 카테고리 기록이 없습니다.</p>}
        </MotifinSection>
      )}
      {category && (
        <MotifinSection
          className="mf-side"
          title={`${category.name} · 상세`}
          label="선택 카테고리 상세"
        >
          <dl className="mf-calendar-calculation">
            {[
              ["취소 전 구매액", money(category.grossPurchases)],
              ["연결 환불액", money(category.refundAmount)],
              ["확인한 수수료", money(category.fees)],
              ["관측 순액 중 비중", percent(category.shareBasisPoints)],
              ["관측 변화율", percent(category.observedChangeBasisPoints)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mf-muted">
            평균은 구매 배분액 ÷ 해당 원구매 건수, 원 단위 반올림입니다. 환불·수수료는 평균 분모에서
            제외합니다. 음수 분류·미확인 자료·전월 0이면 비율 계산을 보류합니다.
          </p>
        </MotifinSection>
      )}
      <MotifinSection title={`${category?.name ?? "전체"} 관측 월별 추이`}>
        <div className="mf-spending-trend mf-live-trend">
          {view.trend.map((point) => {
            const amount = selected
                ? point.total === null
                  ? null
                  : (point.categories.find((c) => c.categoryId === selected)?.amount ?? "0")
                : point.total,
              absolute =
                amount === null
                  ? "0"
                  : (BigInt(amount) < 0n ? -BigInt(amount) : BigInt(amount)).toString();
            return (
              <button
                key={point.month}
                disabled={busy}
                aria-pressed={month === point.month}
                onClick={() => set("month", point.month)}
              >
                <strong>{money(amount)}</strong>
                <span className="mf-trend-track" aria-hidden="true">
                  <i style={{ height: `${visualRatio(absolute, maxTrend)}%` }} />
                </span>
                <span>{point.month.slice(5)}월</span>
                {point.sourceReview && <small>재확인 필요</small>}
                {point.excludedCount > 0 && <small>확인 전 제외 {point.excludedCount}건</small>}
              </button>
            );
          })}
        </div>
        <p className="mf-muted">
          빈 달은 0으로 채우지 않습니다. 막대는 관측 순액의 절댓값이며 양수·음수는 표시 금액으로
          구분합니다. 전체 월의 추세나 평소 패턴을 뜻하지 않습니다.
        </p>
      </MotifinSection>
      <MotifinSection title="가맹점 → 원거래" label="가맹점별 근거">
        <ol className="mf-merchant-list">
          {merchants.map((m, index) => (
            <li key={m.name}>
              <details>
                <summary className="mf-merchant-summary">
                  <span className="mf-rank">{index + 1}</span>
                  <span>
                    <strong>{m.name}</strong>
                    <small>
                      원거래{" "}
                      {selected
                        ? (m.allocations.find((a) => a.categoryId === selected)?.transactionCount ??
                          0)
                        : m.transactionCount}
                      건
                    </small>
                  </span>
                  <b>
                    {money(
                      selected
                        ? (m.allocations.find((a) => a.categoryId === selected)?.amount ?? "0")
                        : m.net,
                    )}
                  </b>
                  <ArrowRight size={13} />
                </summary>
                {view.transactions
                  .filter(
                    (t) =>
                      t.effective &&
                      (t.event.description || "원천 가맹점 미기재") === m.name &&
                      (!selected || t.effective.allocations.some((a) => a.categoryId === selected)),
                  )
                  .map((t) => (
                    <Link
                      key={t.event.id}
                      className="mf-evidence-link"
                      to={`/motifin/spending?month=${month}&event=${t.event.id}&returnTo=${returnTo}`}
                    >
                      <span>
                        <strong>{t.effective!.description}</strong>
                        <small>
                          {t.effective!.occurredOn} ·{" "}
                          {t.event.source === "manual"
                            ? "수기"
                            : `${t.event.sourcePage ?? "원천 삭제"}페이지 · ${t.event.sourceRow ?? "-"}행`}{" "}
                          · 분류 수정·분할 보기
                        </small>
                      </span>
                      <b>{money(t.effective!.amount)}</b>
                    </Link>
                  ))}
              </details>
            </li>
          ))}
        </ol>
        {!merchants.length && <p className="mf-muted">확인한 가맹점 거래가 없습니다.</p>}
      </MotifinSection>
      {(focus === "classification" || view.excludedCount > 0) && (
        <MotifinSection title="성격·금액 확인 전 자료">
          {view.transactions
            .filter((t) => !t.effective)
            .map((t) => (
              <Link
                className="mf-evidence-link"
                key={t.event.id}
                to={`/motifin/spending?month=${month}&event=${t.event.id}&returnTo=${returnTo}`}
              >
                <span>
                  <strong>{t.event.description || "자료 조정"}</strong>
                  <small>소비 합계 제외 · 자료 확인</small>
                </span>
                <ArrowRight size={14} />
              </Link>
            ))}
        </MotifinSection>
      )}
      <p className="mf-footnote">
        기준 확인 {new Date(view.computedAt).toLocaleString("ko-KR")}. 현재 사용자 분류·보정으로
        과거 월도 재계산합니다. 과거 확인한 리뷰를 고정 보존한 결과가 아닙니다.
      </p>
    </div>
  );
}
