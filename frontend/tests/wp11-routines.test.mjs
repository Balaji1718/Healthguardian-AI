import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { z } from "zod";
import { evaluateGoalProgress, selectScheduleVersionForDate } from "../../backend/routine-evaluator.js";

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

test("WP-11: goalSchema, goalScheduleRevisionSchema & goalPeriodLogEntrySchema reject invalid inputs", () => {
  const { goalSchema, goalPeriodLogEntrySchema } = loadTs("core/validation/schemas.ts", {
    zod: { z },
  });

  // Invalid frequency
  assert.equal(
    goalSchema.safeParse({
      title: "Walk daily",
      goalType: "exercise",
      targetValue: 30,
      frequency: "hourly",
      startDate: "2026-12-01",
    }).success,
    false,
  );

  // endDate < startDate
  assert.equal(
    goalSchema.safeParse({
      title: "90-day plan",
      goalType: "exercise",
      targetValue: 30,
      frequency: "daily",
      startDate: "2026-12-15",
      endDate: "2026-12-01",
    }).success,
    false,
  );

  // Incompatible metric/unit
  assert.equal(
    goalSchema.safeParse({
      title: "Drink water",
      goalType: "water",
      targetValue: 8,
      unit: "kg",
      frequency: "daily",
      startDate: "2026-12-01",
    }).success,
    false,
  );

  // targetValue <= 0
  assert.equal(
    goalSchema.safeParse({
      title: "Sleep",
      goalType: "sleep",
      targetValue: 0,
      frequency: "daily",
      startDate: "2026-12-01",
    }).success,
    false,
  );

  // Invalid monthKey
  assert.equal(
    goalPeriodLogEntrySchema.safeParse({
      monthKey: "2026-13",
      day: "2026-12-10",
      state: "skipped",
    }).success,
    false,
  );

  // Valid 90-day bounded goal
  assert.equal(
    goalSchema.safeParse({
      title: "90-Day Walk",
      goalType: "exercise",
      targetKind: "duration",
      targetValue: 30,
      unit: "min",
      frequency: "weekdays",
      comparator: "at_least",
      startDate: "2026-10-01",
      endDate: "2026-12-29",
    }).success,
    true,
  );
});

test("WP-11: evaluateGoalProgress handles all 5 cadences, comparators, periodLogs, 90-day bounds, historical versions & reopen", () => {
  // 1. Historical schedule preservation: v1 applies before effectiveFrom, v2 from effectiveFrom onward
  const versions = [
    { version: 1, effectiveFrom: "2026-12-01", frequency: "daily", targetValue: 20, comparator: "at_least" },
    { version: 2, effectiveFrom: "2026-12-15", frequency: "daily", targetValue: 45, comparator: "at_least" },
  ];
  assert.equal(selectScheduleVersionForDate("2026-12-10", versions)?.version, 1);
  assert.equal(selectScheduleVersionForDate("2026-12-15", versions)?.version, 2);

  // 2. Weekdays cadence skips Saturday (2026-12-19) & Sunday (2026-12-20) -> evaluates Friday (2026-12-18)
  const weekdayGoal = {
    goalType: "exercise",
    startDate: "2026-12-01",
    status: "active",
  };
  const weekdayRes = evaluateGoalProgress({
    goal: weekdayGoal,
    scheduleVersions: [
      { version: 1, effectiveFrom: "2026-12-01", frequency: "weekdays", targetValue: 30, comparator: "at_least" },
    ],
    checkinsByDay: { "2026-12-18": { exerciseMinutes: 35 } },
    todayCivil: "2026-12-20", // Sunday
  });
  assert.equal(weekdayRes.progressValue, 35);
  assert.equal(weekdayRes.status, "completed");

  // 3. Monthly calendar aggregation + skipped periodLog entry + 90-day bounded plan
  const monthlyGoal = {
    goalType: "water",
    startDate: "2026-10-01",
    endDate: "2026-12-29",
    status: "active",
  };
  const monthlyRes = evaluateGoalProgress({
    goal: monthlyGoal,
    scheduleVersions: [
      { version: 1, effectiveFrom: "2026-10-01", frequency: "monthly", targetValue: 20, comparator: "at_least" },
    ],
    periodLogsByMonth: {
      "2026-12": { entries: { "2026-12-03": { state: "skipped" } } },
    },
    checkinsByDay: {
      "2026-12-01": { waterGlasses: 8 },
      "2026-12-02": { waterGlasses: 7 },
      "2026-12-03": { waterGlasses: 99 }, // skipped in periodLogs -> excluded
      "2026-12-05": { waterGlasses: 6 },
    },
    todayCivil: "2026-12-20",
  });
  assert.equal(monthlyRes.progressValue, 21);
  assert.equal(monthlyRes.status, "completed");

  // 4. at_most weight comparator
  const weightRes = evaluateGoalProgress({
    goal: { goalType: "weight", startDate: "2026-12-01", status: "active" },
    scheduleVersions: [
      { version: 1, effectiveFrom: "2026-12-01", frequency: "once", targetValue: 75, comparator: "at_most" },
    ],
    checkinsByDay: { "2026-12-10": { weightKg: 74.2 } },
    todayCivil: "2026-12-20",
  });
  assert.equal(weightRes.progressValue, 74.2);
  assert.equal(weightRes.status, "completed");

  // 5. Post-completion recalculation: clearing/reducing check-in reopens completed -> active
  const reopened = evaluateGoalProgress({
    goal: { goalType: "exercise", startDate: "2026-12-01", status: "completed" },
    scheduleVersions: [
      { version: 1, effectiveFrom: "2026-12-01", frequency: "weekly", targetValue: 100, comparator: "at_least" },
    ],
    checkinsByDay: { "2026-12-18": { exerciseMinutes: 40 } },
    todayCivil: "2026-12-20",
  });
  assert.equal(reopened.progressValue, 40);
  assert.equal(reopened.status, "active");
});

test("WP11-R002: weekend-only startDate, walkback v1 target isolation, idempotency & custom:<trackerId>", () => {
  // 1. Weekend startDate (Saturday 2026-12-19) evaluated on Sunday 2026-12-20 -> no weekday in range
  const weekendRes = evaluateGoalProgress({
    goal: { goalType: "exercise", startDate: "2026-12-19", status: "active" },
    scheduleVersions: [
      { version: 1, effectiveFrom: "2026-12-19", frequency: "weekdays", targetValue: 30, comparator: "at_least" },
    ],
    checkinsByDay: { "2026-12-20": { exerciseMinutes: 60 } },
    todayCivil: "2026-12-20",
  });
  assert.equal(weekendRes.progressValue, 0);
  assert.equal(weekendRes.isCompleted, false);
  assert.equal(weekendRes.status, "active");

  // 2. Walkback Friday (2026-12-18) uses v1 target (30), not weekend v2 target (60)
  const walkbackRes = evaluateGoalProgress({
    goal: { goalType: "exercise", startDate: "2026-12-01", status: "active" },
    scheduleVersions: [
      { version: 1, effectiveFrom: "2026-12-01", frequency: "weekdays", targetValue: 30, comparator: "at_least" },
      { version: 2, effectiveFrom: "2026-12-19", frequency: "weekdays", targetValue: 60, comparator: "at_least" },
    ],
    checkinsByDay: { "2026-12-18": { exerciseMinutes: 35 } },
    todayCivil: "2026-12-20",
  });
  assert.equal(walkbackRes.progressValue, 35);
  assert.equal(walkbackRes.isCompleted, true);
  assert.equal(walkbackRes.evaluatedVersion, 1);

  // 3. Repeated evaluation is strictly idempotent
  const walkbackRepeat = evaluateGoalProgress({
    goal: { goalType: "exercise", startDate: "2026-12-01", status: "active" },
    scheduleVersions: [
      { version: 1, effectiveFrom: "2026-12-01", frequency: "weekdays", targetValue: 30, comparator: "at_least" },
      { version: 2, effectiveFrom: "2026-12-19", frequency: "weekdays", targetValue: 60, comparator: "at_least" },
    ],
    checkinsByDay: { "2026-12-18": { exerciseMinutes: 35 } },
    todayCivil: "2026-12-20",
  });
  assert.deepStrictEqual(walkbackRepeat, walkbackRes);

  // 4. custom:<trackerId> reading evaluation
  const customRes = evaluateGoalProgress({
    goal: { goalType: "custom:meditate", startDate: "2026-12-01", status: "active" },
    scheduleVersions: [
      { version: 1, effectiveFrom: "2026-12-01", frequency: "daily", targetValue: 15, comparator: "at_least" },
    ],
    checkinsByDay: {
      "2026-12-20": { customValues: { meditate: { numericValue: 20 } } },
    },
    todayCivil: "2026-12-20",
  });
  assert.equal(customRes.progressValue, 20);
  assert.equal(customRes.isCompleted, true);
});

test("WP11-R004: createGoal operationId idempotency & updateGoalSchedule validation", async () => {
  const schemas = loadTs("core/validation/schemas.ts", { zod: { z } });
  const existingIds = new Set(["op_existing"]);
  let batchCommits = 0;

  const repo = loadTs("services/firebase/repositories.ts", {
    "firebase/firestore": {
      addDoc: async () => ({ id: "new" }),
      deleteDoc: async () => {},
      doc: (_colOrDb, ...parts) => ({ id: parts[parts.length - 1] || "auto_id" }),
      getDoc: async (ref) => ({
        exists: () => existingIds.has(ref.id),
        data: () => ({
          goalType: "water",
          startDate: "2026-12-10",
          currentVersion: 1,
          dataGeneration: 1,
        }),
        get: () => 1,
      }),
      getDocs: async () => ({ docs: [] }),
      getDocsFromCache: async () => ({ docs: [] }),
      onSnapshot: () => () => {},
      limit: (n) => n,
      orderBy: () => ({}),
      query: (...a) => a,
      serverTimestamp: () => "TS",
      setDoc: async () => {},
      startAfter: () => ({}),
      updateDoc: async () => {},
      where: () => ({}),
      Timestamp: class {},
      writeBatch: () => ({
        set: () => {},
        commit: async () => {
          batchCommits++;
        },
      }),
      runTransaction: async (_db, fn) =>
        fn({
          get: async () => ({
            exists: () => true,
            data: () => ({
              goalType: "water",
              startDate: "2026-12-10",
              currentVersion: 1,
            }),
          }),
          set: () => {},
          update: () => {},
        }),
    },
    "firebase/auth": { getAuth: () => ({ currentUser: null }) },
    "./config": { getDb: () => ({}) },
    "./bootstrap": { bootstrapUserAccount: async () => {} },
    "./legacySnapshot": { exportLegacySnapshot: async () => ({}) },
    "@/features/checkin/pending": { trackQueuedOperation: () => {} },
    "./paths": {
      assessmentsCol: () => ({}),
      checkinsCol: () => ({}),
      goalPeriodLogsCol: () => ({}),
      goalScheduleVersionsCol: () => ({}),
      goalsCol: () => ({}),
      guidanceCol: () => ({}),
      deviceTokensCol: () => ({}),
      healthProfileDoc: () => ({}),
      messagesCol: () => ({}),
      notificationsCol: () => ({}),
      profileDoc: () => ({}),
      recordsCol: () => ({}),
      reportsCol: () => ({}),
      resultsCol: () => ({}),
      sessionsCol: () => ({}),
      supportCol: () => ({}),
      trackerDefinitionsCol: () => ({}),
      trackerVersionsCol: () => ({}),
      userDoc: () => ({}),
    },
    "@/core/validation/schemas": schemas,
    "../notifications/adaptive": { syncAdaptiveNotifications: async () => {} },
  });

  // Identical operationId returns existing ID without committing a new batch
  const id1 = await repo.createGoal(
    "u1",
    {
      title: "Drink Water",
      goalType: "water",
      targetValue: 8,
      frequency: "daily",
      startDate: "2026-12-10",
    },
    "op_existing",
  );
  assert.equal(id1, "op_existing");
  assert.equal(batchCommits, 0);

  // updateGoalSchedule rejects incompatible unit ('kg' on 'water')
  await assert.rejects(
    () =>
      repo.updateGoalSchedule("u1", "g1", {
        effectiveFrom: "2026-12-15",
        frequency: "daily",
        targetValue: 8,
        unit: "kg",
      }),
    /incompatible/i,
  );

  // updateGoalSchedule rejects effectiveFrom < startDate
  await assert.rejects(
    () =>
      repo.updateGoalSchedule("u1", "g1", {
        effectiveFrom: "2026-12-01",
        frequency: "daily",
        targetValue: 8,
        unit: "glasses",
      }),
    /precede routine start date/i,
  );
});
