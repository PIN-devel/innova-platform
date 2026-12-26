import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { QueryClient } from "@tanstack/react-query";
import { createServer } from "vite";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const entitiesDir = path.join(webRoot, "src/entities");

let vite;
let createAppRoutes;
let RequireAuth;
let RequireAdmin;
let RequireAiAdmin;
let safeReturnTo;
let SAFE_RETURN_TO_PATHS;
let clearProtectedQueries;
let isProtectedQueryKey;

before(async () => {
  vite = await createServer({
    root: webRoot,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  ({ createAppRoutes } = await vite.ssrLoadModule("/src/app/router.tsx"));
  ({ RequireAuth, RequireAdmin, RequireAiAdmin } = await vite.ssrLoadModule(
    "/src/features/auth/auth-boundary.tsx",
  ));
  ({ safeReturnTo, SAFE_RETURN_TO_PATHS } = await vite.ssrLoadModule(
    "/src/features/auth/route-session.ts",
  ));
  ({ clearProtectedQueries, isProtectedQueryKey } = await vite.ssrLoadModule(
    "/src/features/auth/clear-protected-queries.ts",
  ));
});

after(async () => {
  await vite?.close();
});

test("every non-auth entity query key prefix is registered as protected and cleared", async () => {
  const entries = await readdir(entitiesDir, { withFileTypes: true });
  const queryModules = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === "auth") continue;
    const files = await readdir(path.join(entitiesDir, entry.name));
    if (files.includes("queries.ts")) {
      queryModules.push(entry.name);
    }
  }
  queryModules.sort();
  assert.ok(queryModules.length > 0, "Expected at least one non-auth entity queries.ts module");

  const queryClient = new QueryClient({
    defaultOptions: { queries: { enabled: false } },
  });
  const discovered = [];

  for (const entityName of queryModules) {
    const mod = await vite.ssrLoadModule(`/src/entities/${entityName}/queries.ts`);
    const keyObjects = Object.entries(mod).filter(
      ([exportName, value]) =>
        exportName.endsWith("Keys") &&
        value !== null &&
        typeof value === "object" &&
        Array.isArray(value.all),
    );
    assert.ok(
      keyObjects.length > 0,
      `entities/${entityName}/queries.ts must export at least one *Keys object with an 'all' array`,
    );
    for (const [exportName, keys] of keyObjects) {
      discovered.push({ entityName, exportName, prefix: keys.all });
      assert.equal(
        isProtectedQueryKey(keys.all),
        true,
        `${entityName}.${exportName}.all (${JSON.stringify(keys.all)}) must be registered in PROTECTED_QUERY_KEY_PREFIXES`,
      );
      queryClient.setQueryData(keys.all, { sentinel: `${entityName}.${exportName}` });
    }
  }

  clearProtectedQueries(queryClient);

  for (const { entityName, exportName, prefix } of discovered) {
    assert.equal(
      queryClient.getQueryData(prefix),
      undefined,
      `${entityName}.${exportName}.all (${JSON.stringify(prefix)}) must be removed by clearProtectedQueries`,
    );
  }
});

test("safeReturnTo allowlist stays in sync with protected routes in createAppRoutes", () => {
  const protectedBoundaries = new Set([RequireAuth, RequireAdmin, RequireAiAdmin]);
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false } },
  });
  const routes = createAppRoutes(client);
  const protectedPaths = [];

  function walk(nodes, inProtectedBranch) {
    for (const route of nodes) {
      const nextProtected = inProtectedBranch || protectedBoundaries.has(route.Component);
      if (route.path && route.path !== "*" && nextProtected) {
        protectedPaths.push(route.path.startsWith("/") ? route.path : `/${route.path}`);
      }
      if (route.children) {
        walk(route.children, nextProtected);
      }
    }
  }

  walk(routes, false);
  assert.ok(protectedPaths.length > 0, "Expected at least one protected route in createAppRoutes");

  for (const routePath of protectedPaths) {
    assert.equal(
      safeReturnTo(routePath),
      routePath,
      `Protected route ${routePath} must be allowed by safeReturnTo`,
    );
    const withQuery = `${routePath}?month=2026-01`;
    assert.equal(
      safeReturnTo(withQuery),
      withQuery,
      `Protected route ${withQuery} must preserve query in safeReturnTo`,
    );
  }

  const protectedSet = new Set(protectedPaths);
  for (const allowedPath of SAFE_RETURN_TO_PATHS) {
    if (allowedPath === "/") continue;
    assert.equal(
      protectedSet.has(allowedPath),
      true,
      `SAFE_RETURN_TO_PATHS entry ${allowedPath} does not match any protected route in createAppRoutes`,
    );
  }

  for (const nonReturnPath of [
    "/login",
    "/signup",
    "/logout",
    "/approval-pending",
    "/signup-rejected",
  ]) {
    assert.equal(
      SAFE_RETURN_TO_PATHS.includes(nonReturnPath),
      false,
      `${nonReturnPath} must not be included in SAFE_RETURN_TO_PATHS`,
    );
    assert.equal(safeReturnTo(nonReturnPath), "/atlas");
  }
});
