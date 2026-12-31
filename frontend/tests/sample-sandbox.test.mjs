import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

function loadSampleProfileModule() {
  const sourcePath = new URL("../src/services/sampleData/sampleProfile.ts", import.meta.url);
  const source = readFileSync(sourcePath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  const importedModules = [];
  new Function("exports", "require", outputText)(exports, (id) => {
    importedModules.push(id);
    return {};
  });
  return { mod: exports, source, importedModules };
}

test("repository call boundaries: sampleProfile.ts has zero repository imports or destructive calls", () => {
  const { source, importedModules } = loadSampleProfileModule();
  assert.equal(importedModules.length, 0);
  assert.equal(source.includes("deleteAllHealthData"), false);
  assert.equal(source.includes("saveCheckin"), false);
  assert.equal(source.includes("createGoal"), false);

  const dashboardSource = readFileSync(
    new URL("../src/routes/app/dashboard.tsx", import.meta.url),
    "utf8",
  );
  assert.equal(dashboardSource.includes("selectDashboardDemoScope"), true);
  assert.equal(dashboardSource.includes("demoScope.allowNotificationSync"), true);
  assert.equal(dashboardSource.includes("mapHealthDataToAnatomy(checkins, verifiedResults, patterns)"), true);
  assert.equal(dashboardSource.includes("verifiedResults: realVerifiedResults"), true);
});

test("FCC-WP001: successful load followed by failing localStorage.removeItem still clears demo sandbox", async () => {
  globalThis.localStorage = {
    getItem(k) {
      return k.startsWith("hg_demo_sandbox_v2:") ? JSON.stringify({ active: true, uid: "demo-user-a" }) : null;
    },
    setItem() {},
    removeItem() {
      throw new Error("Simulated removeItem failure");
    },
  };
  const { mod } = loadSampleProfileModule();

  await mod.loadSampleHealthProfile("demo-user-a");
  assert.equal(mod.isSampleProfileActive("demo-user-a"), true);

  await mod.clearSampleHealthProfile("demo-user-a");
  assert.equal(mod.isSampleProfileActive("demo-user-a"), false);
  assert.equal(mod.getSampleCheckins("demo-user-a").length, 0);
  assert.equal(mod.getSampleGoals("demo-user-a").length, 0);
});

test("FCC-WP001: successful load/read when localStorage.setItem throws", async () => {
  globalThis.localStorage = {
    getItem() {
      return null;
    },
    setItem() {
      throw new Error("QuotaExceededError");
    },
    removeItem() {},
  };
  const { mod } = loadSampleProfileModule();

  await mod.loadSampleHealthProfile("demo-user-a");
  assert.equal(mod.isSampleProfileActive("demo-user-a"), true);
  assert.equal(mod.getSampleCheckins("demo-user-a").length, 7);
  assert.equal(mod.getSampleGoals("demo-user-a").length, 1);
});

test("FCC-WP001: repeated load/clear is idempotent and fresh module reload resets demo state", async () => {
  const { mod: session1 } = loadSampleProfileModule();
  await session1.loadSampleHealthProfile("demo-user-a");
  await session1.loadSampleHealthProfile("demo-user-a");
  assert.equal(session1.isSampleProfileActive("demo-user-a"), true);

  await session1.clearSampleHealthProfile("demo-user-a");
  await session1.clearSampleHealthProfile("demo-user-a");
  assert.equal(session1.isSampleProfileActive("demo-user-a"), false);

  await session1.loadSampleHealthProfile("demo-user-a");
  const { mod: session2AfterReload } = loadSampleProfileModule();
  assert.equal(session2AfterReload.isSampleProfileActive("demo-user-a"), false);
  assert.equal(session2AfterReload.getSampleCheckins("demo-user-a").length, 0);
});

test("FCC-WP003 & FCC-WP004: demo scope excludes real medical results, real records, and notification sync", async () => {
  const { mod } = loadSampleProfileModule();
  await mod.loadSampleHealthProfile("demo-user-a");

  const realCheckins = [{ id: "2026-01-10", date: new Date("2026-01-10"), symptoms: [] }];
  const realVerifiedResults = [{ id: "lab-1", testName: "HbA1c", value: 6.1, unit: "%" }];
  const realGoals = [{ id: "real-goal-1", title: "Real Goal" }];

  const activeScope = mod.selectDashboardDemoScope({
    isSampleActive: mod.isSampleProfileActive("demo-user-a"),
    sampleCheckins: mod.getSampleCheckins("demo-user-a"),
    sampleGoals: mod.getSampleGoals("demo-user-a"),
    realCheckins,
    realVerifiedResults,
    realGoals,
  });

  assert.equal(activeScope.checkins.length, 7);
  assert.equal(activeScope.verifiedResults.length, 0);
  assert.equal(activeScope.goals[0].id, "demo-goal-1");
  assert.equal(activeScope.allowNotificationSync, false);

  await mod.clearSampleHealthProfile("demo-user-a");
  const restoredScope = mod.selectDashboardDemoScope({
    isSampleActive: mod.isSampleProfileActive("demo-user-a"),
    sampleCheckins: mod.getSampleCheckins("demo-user-a"),
    sampleGoals: mod.getSampleGoals("demo-user-a"),
    realCheckins,
    realVerifiedResults,
    realGoals,
  });

  assert.equal(restoredScope.checkins, realCheckins);
  assert.equal(restoredScope.verifiedResults, realVerifiedResults);
  assert.equal(restoredScope.goals, realGoals);
  assert.equal(restoredScope.allowNotificationSync, true);
});

test("cross-account isolation and legacy sample flag preservation", async () => {
  let legacyFlag = "true";
  globalThis.localStorage = {
    getItem(k) {
      return k === "healthguardian_is_sample_profile" ? legacyFlag : null;
    },
    setItem() {},
    removeItem() {
      legacyFlag = null;
    },
  };
  const { mod } = loadSampleProfileModule();

  assert.equal(mod.hasLegacySampleFlag(), true);
  await mod.loadSampleHealthProfile("demo-user-a");
  assert.equal(mod.isSampleProfileActive("demo-user-a"), true);
  assert.equal(mod.isSampleProfileActive("demo-user-b"), false);
  assert.equal(mod.getSampleCheckins("demo-user-b").length, 0);

  await mod.clearSampleHealthProfile("demo-user-a");
  assert.equal(legacyFlag, "true");
});
