import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker, useFetcher, useLocation, useNavigate } from "react-router";
import type { ActionResult } from "@/shared/lib/router-query/action-result";
import { useRouteRefresh } from "@/shared/lib/router-query/use-route-refresh";
import { examLocation, examPath, type ExamView } from "@/features/start-lesson/model/exam-location";
import type { BankFile, Exercise, LessonSession } from "@/entities/bank";
import { UNITS } from "@/entities/bank";
import type { FinishedSession, SessionAnswer } from "@/entities/progress";
import {
  assembleLesson,
  assembleMock,
  assembleReview,
  recommendLesson,
  selectPrimerConcepts,
} from "@/features/start-lesson";
import {
  expectedLabel,
  getNoteResults,
  givenToString,
  gradeExercise,
} from "@/features/answer-exercise";
import { examBankQuery } from "@/entities/exam-bank/queries";
import { ApiError } from "@/shared/api/client";
import { Button } from "@/shared/ui/button";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { ErrorState } from "@/shared/ui/error-state";
import { useCurrentUser, useSessionScope } from "@/features/auth/hooks";
import { chapterMastery, useProgress } from "@/entities/progress";
import { addDaysKst, todayKst } from "@/shared/lib/file";
import { shuffle } from "@/shared/lib/shuffle";
import { ExamLoading } from "./exam-loading";
import {
  createMockTimingState,
  recordCurrentItemElapsed,
  switchMockExercise,
  type MockTimingState,
} from "./mock-timing";
import "./exam.css";
import "./curriculum.css";
import CurriculumPage from "./curriculum-page";
import { curriculumLocation } from "@/features/study-curriculum/location";
import { CurriculumSubjectNavigation } from "@/features/study-curriculum/subject-navigation";

type View = "home" | "units" | "review" | "mock" | "settings" | "lesson" | "result";
type Given = string | number | boolean | Array<{ leftId: string; rightId: string }> | null;

function examApiErrorMessage(error: unknown) {
  if (!(error instanceof ApiError)) return "문항 데이터를 확인해 주세요.";
  switch (error.code) {
    case "UNAUTHORIZED":
      return "로그인 상태를 확인해 주세요.";
    case "FORBIDDEN":
      return "이 작업을 수행할 권한이 없습니다.";
    case "NOT_FOUND":
      return "문항 은행을 찾지 못했습니다.";
    case "INVALID_INPUT":
      return "문항 데이터를 확인해 주세요.";
    case "CONFLICT":
      return "현재 상태에서는 문항 은행을 변경할 수 없습니다.";
    case "BUSINESS_RULE_VIOLATION":
      return "문항 은행 규칙을 확인해 주세요.";
    case "INTERNAL_ERROR":
      return "서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.";
    default:
      return "문항 요청을 처리하지 못했습니다.";
  }
}

export default function ExamPage() {
  const location = useLocation();
  const curriculum = curriculumLocation(
    new URL(location.pathname + location.search, "https://innova.invalid"),
  );
  if (curriculum)
    return <CurriculumPage key={`${curriculum.subjectId}:${location.key}`} {...curriculum} />;
  const selected = examLocation(
    new URL(location.pathname + location.search, "https://innova.invalid"),
  );
  return (
    <div className="exam-workspace">
      <CurriculumSubjectNavigation />
      <ExamWorkspace
        key={`${selected.bankId}:${location.key}`}
        activeId={selected.bankId}
        urlView={selected.view}
      />
    </div>
  );
}

function ExamWorkspace({ activeId, urlView }: { activeId: string; urlView: ExamView }) {
  const client = useQueryClient();
  const currentUser = useCurrentUser();
  const { epoch } = useSessionScope();
  const navigate = useNavigate();
  const location = useLocation();
  const refresh = useRouteRefresh([examBankQuery(activeId, epoch).queryKey]);
  const fetcher = useFetcher<ActionResult>();
  const { data, isPending, isFetching, isError, error } = useQuery({
    ...examBankQuery(activeId, epoch),
    enabled: false,
  });
  const { progress, record, setGoal, reset } = useProgress(currentUser.data!.id);
  const [localView, setLocalView] = useState<"lesson" | "result" | null>(null);
  const view: View = localView ?? urlView;
  const setView = (next: View) => {
    if (next === "lesson" || next === "result") setLocalView(next);
    else {
      setLocalView(null);
      void navigate(examPath(activeId, next));
    }
  };
  const [session, setSession] = useState<LessonSession | null>(null);
  const [primerDone, setPrimerDone] = useState(false);
  const [message, setMessage] = useState("");
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const bank = data?.bank as BankFile | undefined;

  const selectBank = async (id: string) => {
    await client.invalidateQueries({
      queryKey: examBankQuery(id, epoch).queryKey,
      refetchType: "none",
    });
    void navigate(examPath(id));
  };
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      Boolean(session) &&
      currentLocation.pathname + currentLocation.search !==
        nextLocation.pathname + nextLocation.search,
  );
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    if (window.confirm("진행 중인 학습을 종료하고 이동할까요?")) {
      blocker.proceed();
    } else blocker.reset();
  }, [blocker]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (session) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [session]);
  const start = (next: LessonSession | null, empty: string) => {
    if (!next) {
      setMessage(empty);
      return;
    }
    setMessage("");
    setSession(next);
    setPrimerDone(false);
    setView("lesson");
  };
  const startLesson = (options: { chapter?: number; tag?: string } = {}) =>
    bank && start(assembleLesson(bank, options), "이 범위로 만들 수 있는 레슨이 없습니다.");
  const startMock = (size: 10 | 40) =>
    bank && start(assembleMock(bank, size), "모의고사 문항이 부족합니다.");
  const startReview = () =>
    bank &&
    start(
      assembleReview(bank, progress.wrongIds, progress.wrongTypes),
      "아직 복습할 오답이 없습니다.",
    );
  const finish = (answers: SessionAnswer[]) => {
    if (!session) return;
    const finished: FinishedSession = {
      sessionId: session.sessionId,
      kind: session.kind,
      title: session.title,
      startedAt: session.startedAt,
      endedAt: new Date().toISOString(),
      durationSec: Math.max(
        1,
        Math.round((Date.now() - new Date(session.startedAt).getTime()) / 1000),
      ),
      answers,
    };
    record(finished);
    setSession(null);
    setView("result");
  };
  const importBank = (file: File | undefined) => {
    if (!file || !bank || fetcher.state !== "idle") return;
    const form = new FormData();
    form.set("file", file);
    form.set("mode", importMode);
    fetcher.submit(form, {
      method: "post",
      encType: "multipart/form-data",
      action: location.pathname + location.search,
    });
  };

  if (isPending && !bank) return <ExamLoading />;
  if (
    !bank ||
    (isError &&
      error instanceof ApiError &&
      ["UNAUTHORIZED", "APPROVAL_PENDING", "SIGNUP_REJECTED", "FORBIDDEN"].includes(
        error.code ?? "",
      ))
  ) {
    return (
      <ErrorState
        title="문항 은행을 불러오지 못했습니다"
        description={examApiErrorMessage(error)}
        action={
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void refresh()}>다시 시도</Button>
            <Button variant="outline" onClick={() => selectBank("aws-sap")}>
              기본 은행 열기
            </Button>
          </div>
        }
      />
    );
  }

  const wrong = progress.wrongIds.filter(
    (id) =>
      bank.concepts.some((note) => note.id === id) || bank.scenarios.some((note) => note.id === id),
  );
  const primer =
    session?.kind === "lesson" ? selectPrimerConcepts(session.exercises, bank, progress.notes) : [];
  const hasContent = bank.concepts.length + bank.scenarios.length > 0;
  const today = todayKst();
  const activeStreak =
    progress.lastStudyDate === today || progress.lastStudyDate === addDaysKst(today, -1)
      ? progress.streakDays
      : 0;
  return (
    <div className="exam-shell" aria-busy={isFetching}>
      <header className="exam-head">
        <div>
          <strong>Exam Drill</strong>
          <span>
            {bank.subject} · {bank.concepts.length}개 개념 · {bank.scenarios.length}개 사례
          </span>
        </div>
      </header>
      {view !== "lesson" && (
        <nav className="exam-tabs" aria-label="Exam Drill 메뉴">
          {(
            [
              ["home", "홈"],
              ["units", "유닛"],
              ["review", "오답"],
              ["mock", "모의"],
              ["settings", "설정"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              aria-current={view === id ? "page" : undefined}
              onClick={() => {
                setMessage("");
                setView(id);
              }}
            >
              {label}
            </button>
          ))}
        </nav>
      )}
      <div className="exam-main">
        {isFetching && (
          <p role="status" className="mb-4 text-sm text-muted-foreground">
            문항 은행 갱신 중…
          </p>
        )}
        {isError && !isFetching && (
          <Alert variant="warning" className="mb-4">
            <AlertDescription className="flex flex-wrap items-center gap-2">
              문항 은행을 갱신하지 못했습니다. 마지막 조회 결과를 표시합니다.{" "}
              <Button variant="outline" onClick={() => void refresh()}>
                다시 시도
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {fetcher.state !== "idle" && <p role="status">문항 은행 저장 중…</p>}
        {fetcher.data?.error && (
          <Alert variant="destructive">
            <AlertDescription>{fetcher.data.error}</AlertDescription>
          </Alert>
        )}
        {message && (
          <div className="exam-message" role="status">
            {message}
            <button onClick={() => setMessage("")} aria-label="닫기">
              ×
            </button>
          </div>
        )}
        {view === "home" && !hasContent && (
          <section className="exam-stack">
            <div className="exam-panel">
              <h1>학습할 문항이 없습니다</h1>
              <p>문항 은행에 학습 콘텐츠가 등록되면 레슨과 모의고사를 시작할 수 있습니다.</p>
              <div className="exam-actions">
                <button onClick={() => setView("settings")}>문항 은행 설정</button>
              </div>
            </div>
          </section>
        )}
        {view === "home" && hasContent && (
          <section className="exam-stack">
            <div className="exam-hero">
              <p className="exam-eyebrow">AWS SAP · 오늘 학습</p>
              <h1>오늘 이어서</h1>
              <p>짧은 레슨으로 개념을 익히고, 바로 문제에 적용하세요.</p>
              <button
                className="exam-primary"
                onClick={() => startLesson(recommendLesson(bank, progress.notes, today))}
              >
                레슨 시작
              </button>
            </div>
            <div className="exam-summary">
              <div>
                <strong>{progress.todayDate === today ? progress.todayMinutes : 0}분</strong>
                <span>오늘 학습 · 목표 {progress.dailyGoalMin}분</span>
              </div>
              <div>
                <strong>{activeStreak}일</strong>
                <span>연속 학습</span>
              </div>
              <div>
                <strong>{wrong.length}개</strong>
                <span>오답 노트</span>
              </div>
            </div>
            <div className="exam-actions">
              <button onClick={() => setView("units")}>유닛 선택</button>
              <button onClick={() => setView("review")}>오답 복습</button>
              <button onClick={() => startMock(10)}>미니 모의 · 10문항</button>
            </div>
          </section>
        )}
        {view === "units" && (
          <section className="exam-stack">
            <div>
              <h1>유닛</h1>
              <p>원하는 범위를 골라 바로 학습할 수 있습니다.</p>
            </div>
            <div className="exam-unit-grid">
              {UNITS.map((unit) => {
                const ids = [...bank.concepts, ...bank.scenarios]
                  .filter((note) => note.chapter === unit.id)
                  .map((note) => note.id);
                return (
                  <button
                    key={unit.id}
                    className="exam-unit"
                    onClick={() => startLesson({ chapter: unit.id })}
                  >
                    <span>Unit {unit.id}</span>
                    <strong>{unit.title}</strong>
                    <small>
                      노트 {ids.length}개 · 숙련 {chapterMastery(progress.notes, ids)}%
                    </small>
                  </button>
                );
              })}
            </div>
          </section>
        )}
        {view === "review" && (
          <section className="exam-stack">
            <div>
              <h1>오답 복습</h1>
              <p>틀린 개념을 더 어려운 유형으로 다시 풀어 봅니다.</p>
            </div>
            <button className="exam-primary" disabled={!wrong.length} onClick={startReview}>
              오답 다시 풀기 · {wrong.length}개
            </button>
            <div className="exam-list">
              {wrong.length ? (
                wrong.slice(0, 30).map((id) => {
                  const concept = bank.concepts.find((note) => note.id === id);
                  const scenario = bank.scenarios.find((note) => note.id === id);
                  return (
                    <div key={id}>
                      <strong>{concept?.term ?? "사례 문제"}</strong>
                      <span>
                        Unit {concept?.chapter ?? scenario?.chapter} ·{" "}
                        {progress.notes[id]?.wrong ?? 1}회 오답
                      </span>
                    </div>
                  );
                })
              ) : (
                <p>아직 틀린 문항이 없습니다.</p>
              )}
            </div>
          </section>
        )}
        {view === "mock" && (
          <section className="exam-stack">
            <div>
              <h1>모의고사</h1>
              <p>종료할 때 일괄 채점합니다. 제한 시간이 지나면 자동 제출됩니다.</p>
            </div>
            <div className="exam-actions">
              <button onClick={() => startMock(10)}>10문항 · 15분</button>
              <button onClick={() => startMock(40)}>40문항 · 60분</button>
            </div>
            {progress.lastMock && (
              <p>
                최근 모의: {progress.lastMock.answers.filter((answer) => answer.correct).length}/
                {progress.lastMock.answers.length}
              </p>
            )}
          </section>
        )}
        {view === "lesson" &&
          session &&
          (primer.length && !primerDone ? (
            <section className="exam-stack">
              <div>
                <p className="exam-eyebrow">먼저 알아보기</p>
                <h1>이번 레슨의 개념</h1>
              </div>
              <div className="exam-list">
                {primer.map((note) => (
                  <div key={note.id}>
                    <strong>{note.term}</strong>
                    <p>{note.definition}</p>
                  </div>
                ))}
              </div>
              <div className="exam-actions">
                <button
                  onClick={() => {
                    setSession(null);
                    setView("home");
                  }}
                >
                  나가기
                </button>
                <button className="exam-primary" onClick={() => setPrimerDone(true)}>
                  문제 풀기
                </button>
              </div>
            </section>
          ) : (
            <ExamPlayer
              key={session.sessionId}
              session={session}
              onFinish={finish}
              onExit={() => {
                setSession(null);
                setView("home");
              }}
            />
          ))}
        {view === "result" && (
          <section className="exam-stack">
            <div>
              <p className="exam-eyebrow">학습 결과</p>
              <h1>{progress.lastSession?.title ?? "결과"}</h1>
            </div>
            <div className="exam-score">
              {progress.lastSession?.answers.filter((answer) => answer.correct).length ?? 0}
              <span> / {progress.lastSession?.answers.length ?? 0}</span>
            </div>
            <div className="exam-list">
              {progress.lastSession?.answers
                .filter((answer) => !answer.correct)
                .map((answer) => (
                  <div key={answer.exerciseId}>
                    <strong>{answer.prompt}</strong>
                    <p>정답: {answer.expected}</p>
                  </div>
                ))}
            </div>
            <div className="exam-actions">
              <button onClick={startReview}>오답 다시 풀기</button>
              <button
                onClick={() => startLesson(recommendLesson(bank, progress.notes, todayKst()))}
              >
                다음 레슨
              </button>
              <button onClick={() => setView("home")}>홈</button>
            </div>
          </section>
        )}
        {view === "settings" && (
          <section className="exam-stack">
            <div>
              <h1>설정 · 데이터</h1>
              <p>
                문항 은행은 PostgreSQL에 저장됩니다. 학습 기록의 통계와 ID만 현재 브라우저에
                저장됩니다.
              </p>
            </div>
            <div className="exam-panel">
              <h2>오늘 목표</h2>
              <div className="exam-actions">
                <button aria-pressed={progress.dailyGoalMin === 5} onClick={() => setGoal(5)}>
                  5분
                </button>
                <button aria-pressed={progress.dailyGoalMin === 15} onClick={() => setGoal(15)}>
                  15분
                </button>
              </div>
            </div>
            <div className="exam-panel">
              <h2>문항 은행</h2>
              <label>
                불러오기 방식{" "}
                <select
                  value={importMode}
                  onChange={(event) => setImportMode(event.target.value as "merge" | "replace")}
                >
                  <option value="merge">병합</option>
                  <option value="replace">교체</option>
                </select>
              </label>
              <input
                type="file"
                accept=".json,application/json"
                aria-label="문항 JSON 불러오기"
                disabled={fetcher.state !== "idle"}
                onChange={(event) => {
                  void importBank(event.target.files?.[0]);
                  event.currentTarget.value = "";
                }}
              />
              <div className="exam-actions">
                <button onClick={() => selectBank("aws-sap")}>기본 은행으로 돌아가기</button>
              </div>
            </div>
            <div className="exam-panel">
              <h2>학습 기록</h2>
              <p>문제 본문과 정답은 브라우저에 영구 저장하지 않습니다.</p>
              <button
                className="exam-danger"
                onClick={() => {
                  if (window.confirm("학습 기록을 지울까요? 문항 은행은 유지됩니다.")) reset();
                }}
              >
                학습 기록 초기화
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function ExamPlayer({
  session,
  onFinish,
  onExit,
}: {
  session: LessonSession;
  onFinish: (answers: SessionAnswer[]) => void;
  onExit: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, Given>>({});
  const [saved, setSaved] = useState<Record<string, SessionAnswer>>({});
  const [feedback, setFeedback] = useState<ReturnType<typeof gradeExercise> | null>(null);
  const [hints, setHints] = useState<string[]>([]);
  const [nearMisses, setNearMisses] = useState<string[]>([]);
  const [remain, setRemain] = useState(session.timeLimitSec ?? 0);
  const started = useRef(new Date(session.startedAt).getTime());
  const itemStarted = useRef(new Date(session.startedAt).getTime());
  const timing = useRef<MockTimingState>(
    createMockTimingState(session.exercises[0]!.id, new Date(session.startedAt).getTime()),
  );
  const finished = useRef(false);
  const mock = session.kind.startsWith("mock");
  const exercise = session.exercises[index]!;
  const given = drafts[exercise.id] ?? null;
  const pairChoices = useMemo(
    () => (exercise.type === "pair" ? shuffle(exercise.pairs) : []),
    [exercise],
  );

  const answer = useCallback(
    (ex: Exercise, value: Given, forceWrong = false, overrideMs?: number): SessionAnswer => {
      const result = gradeExercise({ exercise: ex, given: value ?? "" });
      const correct = !forceWrong && result.correct;
      return {
        exerciseId: ex.id,
        noteId: ex.noteId,
        type: ex.type,
        chapter: ex.chapter,
        tags: ex.tags,
        prompt:
          ex.type === "pair"
            ? "짝을 연결하세요"
            : ex.type === "cloze"
              ? ex.template
              : ex.type === "short"
                ? ex.prompt
                : ex.type === "ox"
                  ? ex.statement
                  : ex.stem,
        correct,
        noteResults: getNoteResults(ex, value, correct),
        given: givenToString(value ?? "", ex),
        expected: expectedLabel(ex),
        ms: overrideMs ?? Math.max(0, Date.now() - itemStarted.current),
        hintUsed: hints.includes(ex.id),
        at: new Date().toISOString(),
      };
    },
    [hints],
  );
  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    const mockElapsed = mock ? recordCurrentItemElapsed(timing.current) : undefined;
    onFinish(
      session.exercises.map(
        (ex) =>
          saved[ex.id] ??
          answer(ex, drafts[ex.id] ?? null, false, mock ? (mockElapsed?.[ex.id] ?? 0) : undefined),
      ),
    );
  }, [answer, drafts, mock, onFinish, saved, session.exercises]);
  const moveMockTo = useCallback(
    (nextPosition: number) => {
      timing.current = switchMockExercise(timing.current, session.exercises[nextPosition]!.id);
      itemStarted.current = timing.current.itemStartedAt;
      setIndex(nextPosition);
    },
    [session.exercises],
  );
  useEffect(() => {
    if (!session.timeLimitSec) return;
    const timer = window.setInterval(
      () =>
        setRemain(
          Math.max(0, session.timeLimitSec! - Math.floor((Date.now() - started.current) / 1000)),
        ),
      500,
    );
    return () => window.clearInterval(timer);
  }, [session.timeLimitSec]);
  useEffect(() => {
    if (session.timeLimitSec && remain === 0) finish();
  }, [session.timeLimitSec, remain, finish]);
  const update = (value: Given) => {
    if (!mock && feedback && !feedback.nearMiss) return;
    setDrafts((old) => ({ ...old, [exercise.id]: value }));
  };
  const check = (forceWrong = false) => {
    if (feedback && !feedback.nearMiss) return;
    const result = gradeExercise({ exercise, given: given ?? "" });
    if (!forceWrong && result.nearMiss && !nearMisses.includes(exercise.id)) {
      setNearMisses((old) => [...old, exercise.id]);
      setFeedback(result);
      update("");
      return;
    }
    const final =
      forceWrong || result.nearMiss
        ? {
            correct: false as const,
            nearMiss: false as const,
            message: `오답 — ${exercise.rationale}`,
            expected: expectedLabel(exercise),
          }
        : result;
    setSaved((old) => ({
      ...old,
      [exercise.id]: answer(exercise, given, forceWrong || result.nearMiss),
    }));
    setFeedback(final);
  };
  const next = () => {
    setFeedback(null);
    itemStarted.current = Date.now();
    if (index + 1 === session.exercises.length) finish();
    else setIndex(index + 1);
  };
  const locked = !mock && Boolean(feedback) && !feedback?.nearMiss;
  const hasAnswer =
    exercise.type === "pair"
      ? Array.isArray(given) &&
        given.length === exercise.pairs.length &&
        given.every((link) => link.rightId !== "")
      : given !== null && String(given).trim() !== "";
  const isDraftAnswered = (ex: Exercise) => {
    const value = drafts[ex.id];
    if (ex.type === "pair")
      return (
        Array.isArray(value) &&
        value.length === ex.pairs.length &&
        value.every((link) => link.rightId !== "")
      );
    return value !== undefined && value !== null && String(value).trim() !== "";
  };
  return (
    <section className="exam-stack exam-player">
      <div className="exam-player-head">
        <div>
          <button className="exam-link" onClick={onExit}>
            ← 나가기
          </button>
          <p>
            {session.title} · {index + 1}/{session.exercises.length}
          </p>
        </div>
        {mock && (
          <strong>
            {String(Math.floor(remain / 60)).padStart(2, "0")}:
            {String(remain % 60).padStart(2, "0")}
          </strong>
        )}
      </div>
      {mock && (
        <div className="exam-dots">
          {session.exercises.map((ex, position) => {
            const answered = isDraftAnswered(ex);
            return (
              <button
                key={ex.id}
                aria-label={`${position + 1}번 문항${answered ? ", 답변 완료" : ", 미응답"}`}
                aria-current={position === index ? "step" : undefined}
                className={answered ? "answered" : ""}
                onClick={() => moveMockTo(position)}
              >
                {position + 1}
                {answered && <span aria-hidden="true">✓</span>}
              </button>
            );
          })}
        </div>
      )}
      <div className="exam-question">
        <p className="exam-eyebrow">
          {exercise.type === "scenario_mcq"
            ? "사례"
            : exercise.type === "pair"
              ? "짝맞추기"
              : exercise.type === "cloze"
                ? "빈칸"
                : exercise.type === "short"
                  ? "짧은 답"
                  : exercise.type === "ox"
                    ? "참 · 거짓"
                    : "객관식"}
        </p>
        <h1>
          {exercise.type === "pair"
            ? "용어와 설명을 연결하세요"
            : exercise.type === "cloze"
              ? exercise.template.replace(/\{\{[^}]+\}\}/g, "______")
              : exercise.type === "short"
                ? exercise.prompt
                : exercise.type === "ox"
                  ? exercise.statement
                  : exercise.stem}
        </h1>
      </div>
      {(exercise.type === "mcq" || exercise.type === "scenario_mcq") && (
        <div className="exam-choices">
          {exercise.choices.map((choice, choiceIndex) => (
            <button
              key={choiceIndex}
              aria-pressed={given === choiceIndex}
              disabled={locked}
              onClick={() => update(choiceIndex)}
            >
              <span>{choiceIndex + 1}</span>
              {choice}
            </button>
          ))}
        </div>
      )}
      {exercise.type === "ox" && (
        <div className="exam-actions">
          <button aria-pressed={given === true} disabled={locked} onClick={() => update(true)}>
            참
          </button>
          <button aria-pressed={given === false} disabled={locked} onClick={() => update(false)}>
            거짓
          </button>
        </div>
      )}
      {(exercise.type === "short" || exercise.type === "cloze") && (
        <>
          <input
            aria-label="답 입력"
            className="exam-input"
            disabled={locked}
            value={typeof given === "string" ? given : ""}
            onChange={(event) => update(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                !mock &&
                (!feedback || feedback.nearMiss)
              )
                check();
            }}
            placeholder={
              exercise.type === "cloze" && exercise.answers.length > 1
                ? "답을 | 로 구분하세요"
                : "답 입력"
            }
          />
          <div className="exam-actions">
            {exercise.type === "cloze" && (
              <button
                disabled={locked}
                onClick={() =>
                  setHints((old) => (old.includes(exercise.id) ? old : [...old, exercise.id]))
                }
              >
                힌트 보기
              </button>
            )}
            {exercise.type === "short" && !mock && (
              <button disabled={locked} onClick={() => check(true)}>
                모르겠어요
              </button>
            )}
          </div>
          {exercise.type === "cloze" && hints.includes(exercise.id) && (
            <p>첫 글자: {exercise.answers.map((values) => values[0]?.slice(0, 1)).join(" · ")}</p>
          )}
        </>
      )}
      {exercise.type === "pair" && (
        <div className="exam-pairs">
          {exercise.pairs.map((pair) => {
            const links = Array.isArray(given) ? given : [];
            return (
              <label key={pair.noteId}>
                <span>{pair.term}</span>
                <select
                  disabled={locked}
                  value={links.find((link) => link.leftId === pair.noteId)?.rightId ?? ""}
                  onChange={(event) => {
                    const rest = links.filter((link) => link.leftId !== pair.noteId);
                    update(
                      event.target.value
                        ? [...rest, { leftId: pair.noteId, rightId: event.target.value }]
                        : rest,
                    );
                  }}
                >
                  <option value="">설명 선택</option>
                  {pairChoices.map((candidate) => (
                    <option key={candidate.noteId} value={candidate.noteId}>
                      {candidate.definition}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
        </div>
      )}
      {feedback && !mock && (
        <div className={feedback.correct ? "exam-feedback correct" : "exam-feedback"}>
          <strong>
            {feedback.nearMiss
              ? "거의 맞았습니다. 다시 시도해 보세요."
              : feedback.correct
                ? "정답"
                : "오답"}
          </strong>
          <p>{feedback.message}</p>
          {!feedback.nearMiss && <p>정답: {feedback.expected}</p>}
          {"extra" in feedback && feedback.extra && <p>{feedback.extra}</p>}
        </div>
      )}
      <div className="exam-actions exam-player-actions">
        {mock ? (
          <>
            <button disabled={index === 0} onClick={() => moveMockTo(index - 1)}>
              이전
            </button>
            {index + 1 < session.exercises.length ? (
              <button className="exam-primary" onClick={() => moveMockTo(index + 1)}>
                다음
              </button>
            ) : (
              <button className="exam-primary" onClick={finish}>
                채점
              </button>
            )}
          </>
        ) : feedback && !feedback.nearMiss ? (
          <button className="exam-primary" onClick={next}>
            {index + 1 === session.exercises.length ? "결과 보기" : "다음"}
          </button>
        ) : (
          <button className="exam-primary" disabled={!hasAnswer} onClick={() => check()}>
            확인
          </button>
        )}
      </div>
    </section>
  );
}
