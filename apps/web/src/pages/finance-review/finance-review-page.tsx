import { useState } from "react";
import { Link, useLocation, useSearchParams, useRevalidator } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Sparkles } from "lucide-react";
import type { ReviewFlowId } from "@innova/contracts";
import { useCurrentUser, useSessionScope } from "@/features/auth/hooks";
import { reviewQuery } from "@/entities/finance-review/queries";
import { Button } from "@/shared/ui/button";
import {
  MotifinHeader,
  MotifinMonth,
  MotifinSection,
  MotifinSheet,
} from "@/shared/ui/motifin/presentation";
import { financeMoney as money, visualRatio } from "@/shared/ui/motifin/format";
import { selectedReviewMonth } from "@/shared/lib/finance-month";
const labels: Record<ReviewFlowId, string> = {
  "in-salary": "급여 표시 입금 · 소득 후보",
  "in-transfer": "다른 계좌에서 받은 돈",
  "in-other": "기타 입금 · 소득 미확정",
  "out-card": "카드대금 출금 후보",
  "out-transfer": "다른 계좌로 보낸 돈",
  "out-other": "기타 출금 · 소비 미확정",
};
const stateLabel = {
  missing: "자료 없음",
  partial: "일부 기간 확보",
  "reported-month": "통장 조회기간 확인",
  conflict: "정정·중복 또는 잔액 재확인 필요",
};
export default function FinanceReviewPage() {
  const client = useQueryClient(),
    user = useCurrentUser().data!,
    { epoch } = useSessionScope(),
    location = useLocation(),
    [params, setParams] = useSearchParams(),
    refresh = useRevalidator(),
    [limit, setLimit] = useState(100);
  const month = selectedReviewMonth("http://local" + location.pathname + location.search),
    query = useQuery({ ...reviewQuery(client, user.id, epoch, month), enabled: false }),
    view = query.data;
  if (!view)
    return (
      <div>
        <h1>월간 리뷰</h1>
        <p>자료를 확인하지 못했습니다.</p>
        <Button onClick={() => void refresh.revalidate()}>다시 조회</Button>
      </div>
    );
  const { bank, card } = view.current,
    flow = params.get("flow"),
    part = bank.flows.find((f) => f.id === flow),
    validFlow = Boolean(part) || flow === "all-in" || flow === "all-out",
    bankRows = part
      ? view.bankEvidence.filter((r) => part.eventIds.includes(r.event.id))
      : flow === "all-in"
        ? view.bankEvidence.filter((r) => BigInt(r.event.inflow ?? "0") > 0n)
        : flow === "all-out"
          ? view.bankEvidence.filter((r) => BigInt(r.event.outflow ?? "0") > 0n)
          : view.bankEvidence,
    category = params.get("category"),
    cardRows = category
      ? view.cardEvidence.filter((t) =>
          t.effective?.allocations.some((a) => a.categoryId === category),
        )
      : view.cardEvidence;
  const select = (key: string, value: string | null) => {
      setLimit(100);
      setParams((p) => {
        const n = new URLSearchParams(p);
        if (value) n.set(key, value);
        else n.delete(key);
        if (key === "month") {
          n.delete("flow");
          n.delete("category");
        }
        return n;
      });
    },
    closeFlow = () =>
      setParams(
        (p) => {
          const n = new URLSearchParams(p);
          n.delete("flow");
          return n;
        },
        { replace: true },
      );
  const outgoing = bank.flows.filter((f) => f.id.startsWith("out-") && f.eventIds.length),
    incoming = bank.flows.filter((f) => f.id.startsWith("in-") && f.eventIds.length),
    empty = !view.sourceDocumentIds.length && !view.current.manual?.transactionCount;
  return (
    <div className="mf-live-view">
      <MotifinHeader
        month={month}
        title="월간 리뷰"
        review
        monthControl={
          <MotifinMonth
            label="리뷰 월"
            value={month}
            onChange={(value) => select("month", value)}
          />
        }
      />
      <Link className="mf-primary-link" to={`/motifin/transactions?month=${month}`}>
        수기 거래·거래 삭제·XLSX 내보내기
      </Link>
      {view.current.manual && (
        <section className="rounded border p-4">
          <h2>수기 기록 · 은행 잔액에 합산하지 않음</h2>
          <p>
            수입 {money(view.current.manual.income)} / 소비 {money(view.current.manual.expense)}
          </p>
          <p>
            카드 관측 + 수기 소비:{" "}
            {money(
              card.observedTotal !== null || view.current.manual.transactionCount
                ? (
                    BigInt(card.observedTotal ?? "0") + BigInt(view.current.manual.expense)
                  ).toString()
                : null,
            )}
          </p>
        </section>
      )}
      {query.isError && (
        <p role="status">
          갱신에 실패해 마지막 확인 값을 표시합니다.{" "}
          <Button variant="outline" onClick={() => void refresh.revalidate()}>
            다시 조회
          </Button>
        </p>
      )}
      {empty ? (
        <section className="mf-onboarding">
          <span className="mf-eyebrow">한 달에 한 번, 내 돈의 흐름</span>
          <h2>
            흩어진 기록을
            <br />한 달의 이야기로.
          </h2>
          <p>
            월급·소비 통장과 카드 자료로
            <br />
            어디에 쓰고, 얼마나 남았는지 살펴보세요.
          </p>
          <ol>
            <li>은행·카드 자료 선택</li>
            <li>확인된 기록을 월별로 정리</li>
            <li>소비와 현금 흐름 함께 보기</li>
          </ol>
          <Link className="mf-primary-link" to={`/motifin/import?month=${month}`}>
            첫 자료 가져오기 <ArrowRight size={16} />
          </Link>
        </section>
      ) : (
        <>
          <p className="mf-review-status">
            <span aria-hidden="true" />
            은행 · {stateLabel[bank.state]} / 카드 ·{" "}
            {card.coverage === "missing" ? "자료 없음" : "전체 이용월 미확인"}{" "}
            <Link className="mf-text-action" to={`/motifin/import?month=${month}`}>
              자료 갱신
            </Link>
          </p>
          <section className="mf-review-summary" aria-label="이번 달의 결론">
            <span className="mf-eyebrow">이번 달의 결론</span>
            <h2>
              {bank.state === "missing"
                ? "통장 현금 흐름은\n자료가 더 필요해요."
                : card.coverage === "missing"
                  ? "통장에 남은 돈과\n카드 자료를 따로 확인해요."
                  : "통장에 남은 돈,\n사용한 카드 기록을 함께."}
            </h2>
            <dl className="mf-summary-changes">
              <div>
                <dt>통장 현금 변화 · 거래일</dt>
                <dd>{money(bank.change)}</dd>
              </div>
              <div>
                <dt>전월 대비 전체 소비</dt>
                <dd>비교 보류</dd>
              </div>
            </dl>
            <dl className="mf-summary-context">
              <div>
                <dt>확인한 카드 소비 · 이용일</dt>
                <dd>{money(card.observedTotal)}</dd>
              </div>
              <div>
                <dt>자료 기준 월말 통장 잔액</dt>
                <dd>{money(bank.closing)}</dd>
              </div>
            </dl>
            <p>확보한 카드 거래 기준이에요. 월 전체 소비·다른 계좌의 자산은 확정하지 않아요.</p>
          </section>
          <section className="mf-cash-journey" aria-label="한 달의 자금 흐름">
            <div className="mf-section-heading">
              <h2>한 달의 자금 흐름</h2>
              <span className="mf-tag">본 계좌 1개</span>
            </div>
            <ol className="mf-flow-journey">
              <li>
                <span>시작 잔액</span>
                <strong>{money(bank.opening)}</strong>
              </li>
              <li>
                <button onClick={() => select("flow", "all-in")}>
                  <span>들어온 돈</span>
                  <strong>{bank.inflow === null ? "확인 불가" : `+${money(bank.inflow)}`}</strong>
                </button>
              </li>
              <li>
                <button onClick={() => select("flow", "all-out")}>
                  <span>나간 돈</span>
                  <strong>{bank.outflow === null ? "확인 불가" : `−${money(bank.outflow)}`}</strong>
                </button>
              </li>
              <li>
                <span>남은 잔액</span>
                <strong>{money(bank.closing)}</strong>
              </li>
            </ol>
            {incoming.length > 0 && (
              <div className="mf-flow-incoming">
                <span>유입</span>
                {incoming.map((f) => (
                  <button key={f.id} onClick={() => select("flow", f.id)}>
                    {labels[f.id]}
                    <strong>{money(f.amount)}</strong>
                  </button>
                ))}
              </div>
            )}
            <div className="mf-flow-outgoing-heading">
              <h3>나간 돈은 어디로?</h3>
              <span>눌러서 근거 확인</span>
            </div>
            {bank.outflow && BigInt(bank.outflow) > 0n && (
              <div className="mf-flow-outgoing-bar" aria-hidden="true">
                {outgoing.map((f, index) => (
                  <span
                    key={f.id}
                    className={`mf-fill-${index}`}
                    style={{ flexBasis: `${visualRatio(f.amount, bank.outflow!)}%` }}
                  />
                ))}
              </div>
            )}
            <ul className="mf-flow-outgoing-legend">
              {outgoing.map((f, index) => (
                <li key={f.id}>
                  <button onClick={() => select("flow", f.id)}>
                    <span>
                      <i className={`mf-dot mf-dot-${index}`} />
                      {labels[f.id]}
                    </span>
                    <strong>{money(f.amount)}</strong>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mf-flow-explanation">
              카드대금은 통장 자금 이동으로 카드 소비와 다시 더하지 않습니다. 다른 계좌의
              송금·수취만으로 투자 목적이나 확정 소득을 단정하지 않습니다.
            </p>
            {bank.state !== "reported-month" && (
              <p className="mf-inline-warning">
                기간 결측·검산 문제가 있어 한 달의 잔액 연결을 확정하지 않습니다.
              </p>
            )}
          </section>
          <section className="mf-review-findings" aria-label="왜 달라졌나요">
            <div className="mf-section-heading">
              <h2>왜 달라졌나요</h2>
              <Sparkles size={17} />
            </div>
            {view.observedDifference === null ? (
              <div className="mf-findings-empty">
                <h3>자료가 충분해지면 비교할 수 있어요</h3>
                <p>미확인·정정 자료나 비교 기록이 부족하면 변화의 원인을 단정하지 않아요.</p>
              </div>
            ) : (
              <>
                <p className="mf-muted">
                  {view.previous.month} → {month} · 관측 소비 차이 {money(view.observedDifference)}.
                  전체 월 증감은 아닙니다.
                </p>
                <ol>
                  {view.categoryChanges.map((c, index) => (
                    <li key={c.categoryId}>
                      <span className="mf-finding-number">0{index + 1}</span>
                      <div>
                        <h3>
                          {c.name} · 관측 차이 {money(c.amount)}
                        </h3>
                        <Link
                          className="mf-text-action"
                          to={`/motifin/analysis?month=${month}&category=${encodeURIComponent(c.categoryId)}&focus=changes`}
                        >
                          카테고리 변화와 거래 보기 <ArrowRight size={14} />
                        </Link>
                      </div>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </section>
          <MotifinSection
            title="다음 확인"
            aside={
              <Link className="mf-text-action" to={`/motifin/schedule?month=${month}`}>
                자금 일정 <ArrowRight size={14} />
              </Link>
            }
          >
            {view.billing.slice(0, 2).map((b) => (
              <div key={b.documentId} className="mf-upcoming-line">
                <span>
                  <small>{b.dueDate ?? "결제일 미확인"}</small>카드 청구 ·{" "}
                  {b.settlement?.state === "matched" ? "출금 연결" : "출금 미확인"}
                </span>
                <strong>{money(b.billedTotal)}</strong>
              </div>
            ))}
            {!view.billing.length && <p className="mf-muted">아직 확인된 청구 기록이 없어요.</p>}
            {view.attention.map((d) => (
              <Link className="mf-text-action" key={d.id} to={`/motifin/import?document=${d.id}`}>
                중복·정정·검산 보류 자료 확인 <ArrowRight size={14} />
              </Link>
            ))}
            <p className="mf-muted">
              예정액은 실제 잔액에서 미리 차감하지 않아요. 연결 기록이 없다는 이유로 미납으로
              단정하지 않아요.
            </p>
            <Link className="mf-primary-link" to={`/motifin/analysis?month=${month}`}>
              소비 구성·거래 더 살펴보기 <ArrowRight size={16} />
            </Link>
          </MotifinSection>
          <details className="mf-live-details">
            <summary>카드·수기 소비 근거 · 반영 {card.transactionCount}건</summary>
            <p className="mf-muted">
              확인 전 제외 {card.excludedCount}건 · 전체 이용월 완전성 미확인
            </p>
            {card.sourceReview && (
              <p role="status">
                정정 후보가 있어 자료 재확인이 필요합니다. 기존 사용자 보정을 보존했습니다.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {card.categories.length > 0 && (
                <Button
                  variant={category ? "outline" : "default"}
                  onClick={() => select("category", null)}
                >
                  전체
                </Button>
              )}
              {card.categories.map((c) => (
                <Button
                  key={c.id}
                  variant={category === c.id ? "default" : "outline"}
                  onClick={() => select("category", category === c.id ? null : c.id)}
                >
                  {c.name} {money(c.amount)}
                </Button>
              ))}
            </div>
            {cardRows.slice(0, limit).map((t) => (
              <Link
                className="mf-evidence-link"
                key={t.event.id}
                to={`/motifin/spending?event=${encodeURIComponent(t.event.id)}&month=${month}`}
              >
                <span>
                  <strong>{t.effective?.description ?? t.event.description}</strong>
                  <small>
                    {t.effective?.occurredOn ?? t.basisDate ?? "시점 미확인"} ·{" "}
                    {t.event.source === "manual"
                      ? "수기 기록"
                      : `${t.event.sourcePage ?? "원천 삭제"}페이지 · ${t.event.sourceRow ?? "-"}행`}
                  </small>
                </span>
                <b>{money(t.effective?.amount ?? null)}</b>
              </Link>
            ))}
            {cardRows.length > limit && (
              <Button variant="outline" onClick={() => setLimit((n) => n + 100)}>
                소비 근거 더 보기
              </Button>
            )}
          </details>
        </>
      )}
      <Link className="mf-review-refresh" to={`/motifin/import?month=${month}`}>
        자료 갱신·가져오기 기록 확인 <ArrowRight size={14} />
      </Link>
      <p className="mf-footnote">
        기준 확인: {new Date(view.computedAt).toLocaleString("ko-KR")}. 현재 저장값으로 재계산하며
        과거 리뷰를 고정 보존한 결과가 아닙니다.
      </p>
      {validFlow && (
        <MotifinSheet
          title={part ? labels[part.id] : flow === "all-in" ? "들어온 돈의 근거" : "나간 돈의 근거"}
          onClose={closeFlow}
        >
          <p className="mf-large-amount">
            {money(part?.amount ?? (flow === "all-in" ? bank.inflow : bank.outflow))}
          </p>
          <p className="mf-muted">
            은행 자료의 거래 기록이며 소비 분류나 전체 자산을 뜻하지 않습니다.
          </p>
          {bankRows.slice(0, limit).map((r) => (
            <Link
              key={r.event.id}
              className="mf-evidence-link"
              to={`/motifin/import?document=${r.documentId}`}
            >
              <span>
                <strong>{r.event.description}</strong>
                <small>
                  {r.event.occurredAt?.replace("T", " ")} · {r.event.sourcePage}페이지 ·{" "}
                  {r.event.sourceRow}행
                </small>
                <small>
                  입금 {money(r.event.inflow)} / 출금 {money(r.event.outflow)}
                </small>
              </span>
              <b>잔액 {money(r.event.balance)}</b>
            </Link>
          ))}
          {!bankRows.length && <p>확인한 거래가 없습니다.</p>}
          {bankRows.length > limit && (
            <Button onClick={() => setLimit((n) => n + 100)}>입출금 근거 더 보기</Button>
          )}
        </MotifinSheet>
      )}
    </div>
  );
}
