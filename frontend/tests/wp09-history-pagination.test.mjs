import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

function loadTs(relPath, mocks = {}) {
  const fullPath = path.resolve("frontend/src", relPath);
  const src = readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "module", "require", outputText);
  fn(mod.exports, mod, (spec) => {
    if (spec in mocks) return mocks[spec];
    throw new Error(`Unexpected require(${spec}) in ${relPath}`);
  });
  return mod.exports;
}

test("WP-09 (GAP-013): listAllVerifiedResults and paginated queries propagate Firestore errors instead of returning []", async () => {
  const repo = loadTs("services/firebase/repositories.ts", {
    "firebase/firestore": {
      Timestamp: class {},
      orderBy: () => "orderBy",
      where: () => "where",
      startAfter: () => "startAfter",
      limit: (n) => n,
      query: (...args) => args,
      getDocs: async () => {
        throw new Error("FAILED_PRECONDITION: missing composite index");
      },
      getDocsFromCache: async () => {
        throw new Error("FAILED_PRECONDITION: missing composite index");
      },
    },
    "firebase/auth": { getAuth: () => ({}) },
    "./config": { getDb: () => ({}) },
    "./bootstrap": {},
    "./legacySnapshot": {},
    "../notifications/adaptive": {},
    "@/features/checkin/pending": {},
    "@/core/validation/schemas": {},
    "./paths": {
      recordsCol: () => "records",
      checkinsCol: () => "checkins",
    },
  });

  await assert.rejects(() => repo.listAllVerifiedResults("u1"), /FAILED_PRECONDITION/);
  await assert.rejects(() => repo.listCheckinsPage("u1"), /FAILED_PRECONDITION/);
  await assert.rejects(() => repo.listVerifiedLabRecordsPage("u1"), /FAILED_PRECONDITION/);
});

test("WP-09 (GAP-013): shared healthQueryKeys invalidates verifiedMedicalResults/reports/healthRecords & useAnalysis refetch refreshes both", async () => {
  const invalidated = [];
  const qc = {
    invalidateQueries: async ({ queryKey }) => {
      invalidated.push(queryKey);
    },
  };

  let checkinRefetches = 0;
  let labRefetches = 0;
  const queriesMod = loadTs("features/health/queries.ts", {
    react: { useMemo: (fn) => fn() },
    "@tanstack/react-query": {
      useInfiniteQuery: () => ({}),
      useQuery: ({ queryKey }) => ({
        data: [],
        isLoading: false,
        isError: false,
        error: null,
        refetch: async () => {
          if (queryKey[0] === "checkins") checkinRefetches += 1;
          if (queryKey[0] === "verifiedMedicalResults") labRefetches += 1;
        },
      }),
    },
    "@/services/firebase/repositories": {},
    "./queryKeys": loadTs("features/health/queryKeys.ts"),
    "@/features/healthRisk/engine": {
      calculateHealthScore: () => ({ score: 80, band: "good", breakdown: [] }),
      detectPatterns: () => [],
    },
  });

  await queriesMod.invalidateReportRelatedQueries(qc, "u-cache-1");
  const keyNames = invalidated.map((k) => k[0]);
  for (const required of [
    "reports",
    "verifiedMedicalResults",
    "healthRecords",
    "analysis",
    "dashboard",
    "risk",
    "assessments",
  ]) {
    assert.ok(keyNames.includes(required), `Missing invalidated key: ${required}`);
  }

  const analysis = queriesMod.useAnalysis("u-cache-1");
  await analysis.refetch();
  assert.equal(checkinRefetches, 1);
  assert.equal(labRefetches, 1);
});

test("WP-09 (GAP-014): date-range window validation & unit-safe biomarker series grouping (mixed units blocked, 0 preserved)", () => {
  const helpers = loadTs("features/health/historyHelpers.ts");

  // Date range windows
  const w5y = helpers.resolveHistoryDateWindow("5y", "", "", new Date("2026-12-24T12:00:00Z"));
  assert.equal(w5y.ok, true);
  assert.ok(w5y.startDate.getFullYear() <= 2021);

  const wBadOrder = helpers.resolveHistoryDateWindow("custom", "2026-12-10", "2026-12-01");
  assert.equal(wBadOrder.ok, false);

  const wBadDate = helpers.resolveHistoryDateWindow("custom", "2026-02-30", "2026-12-01");
  assert.equal(wBadDate.ok, false);

  // Mixed units must NOT be plotted on one axis
  const mixed = helpers.groupUnitSafeBiomarkerSeries([
    { metric: "glucose", numericValue: 100, unit: "mg/dL", recordedAt: new Date("2026-12-01") },
    { metric: "glucose", numericValue: 5.5, unit: "mmol/L", recordedAt: new Date("2026-12-02") },
  ]);
  assert.equal(mixed.compatible, false);
  assert.deepEqual(mixed.points, []);

  // Compatible units preserve explicit 0 and omit missing null/undefined
  const compat = helpers.groupUnitSafeBiomarkerSeries([
    { metric: "sleep", numericValue: 0, unit: "h", recordedAt: new Date("2026-12-02") },
    { metric: "sleep", numericValue: null, unit: "h", recordedAt: new Date("2026-12-01") },
  ]);
  assert.equal(compat.compatible, true);
  assert.equal(compat.points.length, 1);
  assert.equal(compat.points[0].value, 0);
});
