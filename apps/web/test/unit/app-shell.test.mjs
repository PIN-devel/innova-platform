import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router";
import { createServer } from "vite";
import {
  ATLAS_CANONICAL_EDGES,
  ATLAS_CANONICAL_TOPICS,
  buildFinanceReview,
  buildFinanceAnalysis,
  buildSchedule,
  emptySchedule,
  classificationView,
  emptyClassification,
} from "@innova/contracts";

let vite;
let createAppRoutes;
let currentUserQuery;
let atlasGraphQuery;
let pendingUsersQuery;
let ApiError;
let attachSessionRevalidationListeners;

const sampleGraph = () => ({
  nodes: ATLAS_CANONICAL_TOPICS.map((topic) => ({
    ...topic,
    tier: "tier1_seed",
    parentTopicId: null,
    keywords: [...topic.keywords],
    tags: [...topic.tags],
    status: "empty",
    theorySummary: null,
    theorySource: null,
    references: [],
    revision: 0,
    updatedAt: null,
  })),
  edges: ATLAS_CANONICAL_EDGES.map((edge) => ({
    ...edge,
    isCanonical: true,
    createdAt: null,
  })),
});

before(async () => {
  vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  ({ createAppRoutes } = await vite.ssrLoadModule("/src/app/router.tsx"));
  ({ attachSessionRevalidationListeners } = await vite.ssrLoadModule(
    "/src/features/auth/revalidation-listeners.ts",
  ));
  ({ currentUserQuery } = await vite.ssrLoadModule("/src/entities/auth/queries.ts"));
  ({ atlasGraphQuery } = await vite.ssrLoadModule("/src/entities/atlas/queries.ts"));
  ({ pendingUsersQuery } = await vite.ssrLoadModule("/src/entities/admin-users/queries.ts"));
  ({ ApiError } = await vite.ssrLoadModule("/src/shared/api/client.ts"));
});
after(async () => {
  await vite?.close();
});

async function renderRoute(path, user, graph, customizeRoutes, configureQuery) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  if (user !== undefined) queryClient.setQueryData(currentUserQuery().queryKey, user);
  if (graph && user) queryClient.setQueryData(atlasGraphQuery(user.id, 0).queryKey, graph);
  configureQuery?.(queryClient);
  const routes = createAppRoutes(queryClient);
  async function loadLazy(routes) {
    for (const route of routes) {
      if (route.lazy) {
        Object.assign(route, await route.lazy());
        delete route.lazy;
      }
      delete route.loader;
      delete route.middleware;
      if (route.children) await loadLazy(route.children);
    }
  }
  await loadLazy(routes);
  const hydrationData = customizeRoutes?.(routes) ?? {
    loaderData: { root: null, admin: null, atlas: null },
  };
  const router = createMemoryRouter(routes, {
    initialEntries: [path],
    ...(hydrationData ? { hydrationData } : {}),
  });
  const html = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(RouterProvider, { router }),
    ),
  );
  void router.dispose();
  queryClient.clear();
  return html;
}

test("platform shell persists across standard routes and atlas loading, with a single main landmark", async () => {
  const user = { id: "1", email: "admin@example.com", role: "admin", approvalStatus: "approved" };
  for (const path of ["/", "/login", "/admin/users", "/missing", "/exam", "/atlas"]) {
    const html = await renderRoute(path, user);
    assert.match(html, /Innova Platform/);
    assert.match(html, /aria-label="주요 탐색"/);
    assert.match(html, /href="\/atlas"/);
    assert.doesNotMatch(html, /href="\/exam"/);
    assert.equal((html.match(/<main\b/g) ?? []).length, 1, path);
  }
  const retiredExam = await renderRoute("/exam", user);
  assert.match(retiredExam, /페이지를 찾을 수 없습니다/);
});

test("atlas and admin first queries show page-shaped skeletons without interactive content", async () => {
  const user = { id: "1", email: "admin@example.com", role: "admin", approvalStatus: "approved" };
  const atlas = await renderRoute("/atlas", user);
  assert.match(atlas, /IT Atlas 지식 지도를 불러오는 중입니다/);
  assert.match(atlas, /data-slot="skeleton"/);

  const admin = await renderRoute("/admin/users", user);
  assert.match(admin, /승인 대기 사용자를 불러오는 중입니다/);
  assert.match(admin, /data-slot="skeleton"/);
  assert.doesNotMatch(admin, /현재 승인 대기 중인 사용자가 없습니다|>승인<\/button>/);
});

test("existing atlas and admin data remain visible during fetch and after recoverable fetch errors", async () => {
  const user = { id: "1", email: "admin@example.com", role: "admin", approvalStatus: "approved" };
  const graph = sampleGraph();
  const users = [{ id: "2", email: "pending@example.com", approvalStatus: "pending" }];

  const refreshAtlas = await renderRoute("/atlas", user, graph, undefined, (client) => {
    client
      .getQueryCache()
      .find({ queryKey: atlasGraphQuery(user.id, 0).queryKey })
      .setState({ fetchStatus: "fetching" });
  });
  assert.match(refreshAtlas, /지식 지도 갱신 중…/);
  assert.match(refreshAtlas, /현대 IT Engineering 지식 지도/);
  assert.doesNotMatch(refreshAtlas, /data-slot="skeleton"/);

  const failedAtlas = await renderRoute("/atlas", user, graph, undefined, (client) => {
    client
      .getQueryCache()
      .find({ queryKey: atlasGraphQuery(user.id, 0).queryKey })
      .setState({ status: "error", error: new Error("offline") });
  });
  assert.match(failedAtlas, /마지막 조회 결과를 표시합니다/);
  assert.match(failedAtlas, /다시 시도/);

  const refreshAdmin = await renderRoute("/admin/users", user, undefined, undefined, (client) => {
    client.setQueryData(pendingUsersQuery().queryKey, users);
    client
      .getQueryCache()
      .find({ queryKey: pendingUsersQuery().queryKey })
      .setState({ fetchStatus: "fetching" });
  });
  assert.match(refreshAdmin, /사용자 목록 갱신 중…/);
  assert.match(refreshAdmin, /pending@example.com/);
  assert.doesNotMatch(refreshAdmin, /data-slot="skeleton"/);

  const failedAdmin = await renderRoute("/admin/users", user, undefined, undefined, (client) => {
    client.setQueryData(pendingUsersQuery().queryKey, users);
    client
      .getQueryCache()
      .find({ queryKey: pendingUsersQuery().queryKey })
      .setState({ status: "error", error: new Error("offline") });
  });
  assert.match(failedAdmin, /마지막 조회 결과를 표시합니다/);
  assert.match(failedAdmin, /pending@example.com/);
  assert.match(failedAdmin, /다시 시도/);
});

test("atlas renders 28 topics inside the common shell without duplicate account actions", async () => {
  const user = { id: "1", email: "admin@example.com", role: "admin", approvalStatus: "approved" };
  const html = await renderRoute("/atlas", user, sampleGraph());
  assert.match(html, /전체 계층 \(28\)/);
  assert.match(html, /AI로 이론 초안 채우기/);
  assert.match(html, /추상화된 설계\/학습 질문/);
  assert.equal((html.match(/<main\b/g) ?? []).length, 1);
  assert.equal((html.match(/로그아웃/g) ?? []).length, 1);
  assert.equal((html.match(/사용자 승인/g) ?? []).length, 1);
});

test("member user sees IT Atlas graph without admin-only AI fill button", async () => {
  const user = { id: "2", email: "member@example.com", role: "member", approvalStatus: "approved" };
  const html = await renderRoute("/atlas", user, sampleGraph());
  assert.match(html, /전체 계층 \(28\)/);
  assert.doesNotMatch(html, /AI로 이론 초안 채우기/);
});

test("auth check and nested route errors render within the common shell", async () => {
  const checking = await renderRoute("/atlas");
  assert.match(checking, /계정 정보를 확인하고 있습니다/);
  assert.equal((checking.match(/<main\b/g) ?? []).length, 1);

  const user = { id: "1", email: "admin@example.com", role: "admin", approvalStatus: "approved" };
  const failed = await renderRoute("/admin/users", user, undefined, (routes) => {
    routes[0].children[0].id = "standard-layout";
    return { loaderData: {}, errors: { "standard-layout": new Error("render failed") } };
  });
  assert.match(failed, /페이지를 표시하지 못했습니다/);
  assert.match(failed, /Innova Platform/);
  assert.equal((failed.match(/<main\b/g) ?? []).length, 1);

  const atlasFailed = await renderRoute("/atlas", user, undefined, (routes) => {
    assert.ok(routes[0].children.some((route) => route.id === "atlas-layout"));
    return { loaderData: {}, errors: { "atlas-layout": new Error("atlas failed") } };
  });
  assert.match(atlasFailed, /페이지를 표시하지 못했습니다/);
  assert.match(atlasFailed, /<a\b[^>]*href="\/atlas"[^>]*>IT Atlas 열기<\/a>/);
  assert.match(atlasFailed, /<a\b[^>]*href="\/"[^>]*>홈으로<\/a>/);
  assert.match(atlasFailed, /aria-label="주요 탐색"/);
  assert.equal((atlasFailed.match(/<main\b/g) ?? []).length, 1);

  const rootFailed = await renderRoute("/", user, undefined, (routes) => {
    routes[0].id = "root-layout";
    return { loaderData: {}, errors: { "root-layout": new Error("root failed") } };
  });
  assert.match(rootFailed, /페이지를 표시하지 못했습니다/);
  assert.match(rootFailed, /aria-label="주요 탐색"/);
  assert.equal((rootFailed.match(/<main\b/g) ?? []).length, 1);
});

test("rejected admin responses hide cached pending users inside the shell", async () => {
  const user = { id: "1", email: "admin@example.com", role: "admin", approvalStatus: "approved" };
  const rejected = new ApiError("rejected", 403, {
    error: { code: "SIGNUP_REJECTED", message: "rejected" },
  });
  const html = await renderRoute("/admin/users", user, undefined, undefined, (client) => {
    client.setQueryData(pendingUsersQuery().queryKey, [{ id: "2", email: "private@example.com" }]);
    client
      .getQueryCache()
      .find({ queryKey: pendingUsersQuery().queryKey })
      .setState({ status: "error", error: rejected });
  });
  assert.match(html, /Innova Platform/);
  assert.match(html, /승인 대기 사용자를 불러오지 못했습니다/);
  assert.doesNotMatch(html, /private@example.com/);
});

test("MOTIFIN live routes keep one themed main and three product tabs with the selected month", async () => {
  const user = {
    id: "1",
    email: "synthetic@example.invalid",
    role: "member",
    approvalStatus: "approved",
  };
  for (const path of ["review", "analysis", "spending", "schedule", "import", "security"]) {
    const html = await renderRoute(`/motifin/${path}?month=2026-02`, user);
    assert.equal((html.match(/<main\b/g) ?? []).length, 1, path);
    assert.match(html, /class="motifin mf-main mf-live"/);
    assert.match(html, /aria-label="MOTIFIN 주요 탐색"/);
    for (const target of ["review", "analysis", "schedule"])
      assert.match(html, new RegExp(`href="/motifin/${target}\\?month=2026-02"`));
  }
});

test("MOTIFIN data-backed review, analysis and schedule render their main content", async () => {
  const user = {
      id: "1",
      email: "synthetic@example.invalid",
      role: "member",
      approvalStatus: "approved",
    },
    month = "2026-02",
    now = "2026-10-27T00:00:00Z";
  const classification = classificationView(emptyClassification(), []),
    analysis = buildFinanceAnalysis(month, classification, now);
  const cases = [
    [
      "review",
      buildFinanceReview(month, { documents: [], settlements: [] }, [], classification, now),
      "한 달의 이야기로",
    ],
    ["analysis", analysis, "확보한 거래의 소비 순액"],
    ["schedule", buildSchedule(month, emptySchedule(), [], [], analysis, 0, now), "한 달의 일정"],
  ];
  for (const [page, view, text] of cases) {
    const html = await renderRoute(
      `/motifin/${page}?month=${month}`,
      user,
      undefined,
      undefined,
      (client) => client.setQueryData([`finance-${page}`, user.id, 0, month], view),
    );
    assert.ok(html.includes(text), page);
    assert.doesNotMatch(html, /페이지를 표시하지 못했습니다/);
  }
});

test("session revalidation listeners fire on visible focus/online/visibilitychange and persisted pageshow only", () => {
  const winListeners = new Map();
  const docListeners = new Map();
  const fakeWindow = {
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => {
      winListeners.get(type)?.delete(fn);
    },
  };
  const fakeDocument = {
    visibilityState: "visible",
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => {
      docListeners.get(type)?.delete(fn);
    },
  };
  let calls = 0;
  const detach = attachSessionRevalidationListeners(fakeWindow, fakeDocument, () => {
    calls += 1;
  });

  for (const fn of winListeners.get("focus")) fn();
  for (const fn of winListeners.get("online")) fn();
  for (const fn of docListeners.get("visibilitychange")) fn();
  assert.equal(calls, 3);

  fakeDocument.visibilityState = "hidden";
  for (const fn of winListeners.get("focus")) fn();
  for (const fn of docListeners.get("visibilitychange")) fn();
  assert.equal(calls, 3);

  for (const fn of winListeners.get("pageshow")) fn({ persisted: false });
  assert.equal(calls, 3);
  for (const fn of winListeners.get("pageshow")) fn({ persisted: true });
  assert.equal(calls, 4);

  detach();
  fakeDocument.visibilityState = "visible";
  for (const fn of winListeners.get("focus") ?? []) fn();
  for (const fn of winListeners.get("online") ?? []) fn();
  for (const fn of winListeners.get("pageshow") ?? []) fn({ persisted: true });
  for (const fn of docListeners.get("visibilitychange") ?? []) fn();
  assert.equal(calls, 4);
});
