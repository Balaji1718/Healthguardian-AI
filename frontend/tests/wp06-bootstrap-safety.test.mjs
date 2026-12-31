import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL("../src/" + relPath, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  new Function("exports", "require", outputText)(exports, (id) => deps[id] ?? {});
  return exports;
}

function createInMemoryStore(initial = {}, { failOnPath = null } = {}) {
  const docs = new Map(Object.entries(initial));
  return {
    docs,
    async getDoc(path) {
      const val = docs.get(path);
      return { exists: val !== undefined, data: val ? structuredClone(val) : undefined };
    },
    async setDoc(path, data) {
      if (failOnPath === path) throw new Error("Simulated write interruption");
      docs.set(path, structuredClone(data));
    },
    async updateDoc(path, patch) {
      if (failOnPath === path) throw new Error("Simulated update interruption");
      const cur = docs.get(path) ?? {};
      docs.set(path, structuredClone({ ...cur, ...patch }));
    },
  };
}

test("WP-06: new account bootstrap initializes v2 root, lifecycleState, checkpoint, profile, and false consents", async () => {
  const store = createInMemoryStore();
  const { bootstrapUserAccount, DEFAULT_CONSENTS } = loadTs("services/firebase/bootstrap.ts");

  await bootstrapUserAccount(store, {
    uid: "demo-user-a",
    email: "demo-a@example.test",
    displayName: "Demo User",
    timezone: "Asia/Kolkata",
  });

  assert.equal(store.docs.get("users/demo-user-a").schemaVersion, 2);
  assert.equal(store.docs.get("users/demo-user-a").role, "user");
  assert.equal(store.docs.get("users/demo-user-a/lifecycleState/main").dataGeneration, 1);
  assert.equal(store.docs.get("users/demo-user-a/lifecycleState/main").deletionState, "none");
  assert.equal(store.docs.get("users/demo-user-a/migrationCheckpoint/main").status, "pending");
  assert.deepEqual(store.docs.get("users/demo-user-a/healthProfile/main").consents, DEFAULT_CONSENTS);
});

test("WP-06: existing account bootstrap preserves consents, profile, deletionState, and migrationCheckpoint", async () => {
  const store = createInMemoryStore({
    "users/demo-user-a": { uid: "demo-user-a", email: "a@example.test", displayName: "A", role: "user", accountStatus: "active", schemaVersion: 1 },
    "users/demo-user-a/lifecycleState/main": { dataGeneration: 4, deletionState: "wiping_health" },
    "users/demo-user-a/migrationCheckpoint/main": { status: "in_progress", lastMigratedDate: "2026-01-10" },
    "users/demo-user-a/profile/main": { firstName: "Existing", lastName: "Name", preferredLanguage: "ta", timezone: "Asia/Kolkata" },
    "users/demo-user-a/healthProfile/main": { consents: { aiCheckin: true }, healthPreferences: { unitPref: "mg/dL" } },
  });
  const { bootstrapUserAccount } = loadTs("services/firebase/bootstrap.ts");

  await bootstrapUserAccount(store, {
    uid: "demo-user-a",
    email: "a@example.test",
    displayName: "A",
  });

  assert.equal(store.docs.get("users/demo-user-a").schemaVersion, 2);
  assert.equal(store.docs.get("users/demo-user-a/lifecycleState/main").deletionState, "wiping_health");
  assert.equal(store.docs.get("users/demo-user-a/lifecycleState/main").dataGeneration, 4);
  assert.equal(store.docs.get("users/demo-user-a/migrationCheckpoint/main").status, "in_progress");
  assert.equal(store.docs.get("users/demo-user-a/profile/main").preferredLanguage, "ta");

  const hp = store.docs.get("users/demo-user-a/healthProfile/main");
  assert.equal(hp.consents.aiCheckin, true);
  assert.equal(hp.consents.remoteOcr, false);
  assert.equal(hp.consents.docBackup, false);
  assert.deepEqual(hp.healthPreferences, { unitPref: "mg/dL" });
});

test("WP-06: concurrent bootstrap coalesces cleanly and interrupted bootstrap recovers idempotently", async () => {
  const store = createInMemoryStore({}, { failOnPath: "users/demo-user-a/profile/main" });
  const { bootstrapUserAccount } = loadTs("services/firebase/bootstrap.ts");

  await assert.rejects(
    () =>
      Promise.all([
        bootstrapUserAccount(store, { uid: "demo-user-a", email: "a@example.test", displayName: "A" }),
        bootstrapUserAccount(store, { uid: "demo-user-a", email: "a@example.test", displayName: "A" }),
      ]),
    /Simulated write interruption/,
  );

  // Recover with a working store without resetting lifecycleState or checkpoint
  const recoveredStore = createInMemoryStore(Object.fromEntries(store.docs));
  await bootstrapUserAccount(recoveredStore, { uid: "demo-user-a", email: "a@example.test", displayName: "A" });
  // 1-char displayName is normalized to satisfy firestore.rules displayName.size() >= 2
  assert.equal(recoveredStore.docs.get("users/demo-user-a").displayName, "HealthGuardian User");
  assert.equal(recoveredStore.docs.get("users/demo-user-a/profile/main").firstName, "HealthGuardian");
  assert.equal(recoveredStore.docs.get("users/demo-user-a/lifecycleState/main").dataGeneration, 1);
});

test("WP-06: legacy snapshot exports completely, preserves ambiguous records, and reports partial failure honestly", async () => {
  const { exportLegacySnapshot, LEGACY_SUPPORTED_COLLECTIONS } = loadTs(
    "services/firebase/legacySnapshot.ts",
    { "@/services/sampleData/sampleProfile": { hasLegacySampleFlag: () => true } },
  );

  const backing = {
    dailyCheckins: [{ id: "2025-12-01", sleepHours: 7 }],
    healthRecords: [{ id: "2025-12-01_sleepHours", numericValue: 7 }],
  };

  const okRes = await exportLegacySnapshot("demo-user-a", {
    async readCollection(_uid, name) {
      return backing[name] ?? [];
    },
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.complete, true);
  assert.equal(Object.keys(okRes.snapshot.collectionInventory).length, LEGACY_SUPPORTED_COLLECTIONS.length);
  assert.equal(okRes.snapshot.ambiguousSampleRecords.legacySampleFlagPresent, true);
  assert.equal(okRes.snapshot.ambiguousSampleRecords.untaggedRecordCount, 1);
  assert.equal(okRes.snapshot.ambiguousSampleRecords.disposition, "preserved_for_user_review");
  assert.equal(backing.dailyCheckins.length, 1);

  const failRes = await exportLegacySnapshot("demo-user-a", {
    async readCollection(_uid, name) {
      if (name === "medicalReports") throw new Error("Network failure");
      return [];
    },
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.complete, false);
  assert.equal(failRes.status, "partial_failure");
  assert.equal(failRes.snapshot, null);
  assert.equal(failRes.failedCollections[0].collection, "medicalReports");
});

test("WP-06: clinical safety gate disables unreviewed scores/patterns/anatomy while preserving non-clinical baselines", () => {
  const constants = loadTs("core/constants/health.ts");
  assert.equal(constants.CLINICAL_REVIEW_APPROVED, false);

  const engine = loadTs("features/healthRisk/engine.ts", {
    "@/core/glucose": loadTs("core/glucose.ts"),
    "@/core/constants/health": constants,
    "@/services/firebase/repositories": { toDate: (v) => (v instanceof Date ? v : new Date(v)) },
    "@/core/adaptive/config": loadTs("core/adaptive/config.ts"),
  });

  const sampleCheckins = Array.from({ length: 10 }, (_, i) => ({
    date: new Date(Date.now() - i * 86400000),
    sleepHours: 5,
    systolicBP: 160,
    diastolicBP: 100,
    bloodGlucose: 220,
    symptoms: ["chest pain"],
  }));

  const patterns = engine.detectPatterns(sampleCheckins, []);
  assert.deepEqual(patterns, []);
  assert.equal(engine.calculateHealthScore(sampleCheckins, patterns).score, 0);
  assert.deepEqual(engine.buildAssessments(patterns, []), []);
  assert.equal(engine.suggestSpecialty(patterns), null);

  // Non-clinical personal baseline tracking remains operational
  const baseline = engine.calculatePersonalBaseline(sampleCheckins, "sleepHours");
  assert.equal(baseline.evidenceCount, 10);
  assert.equal(baseline.recentMean, 5);
  assert.equal(baseline.baseline, 5);

  const anatomy = loadTs("features/anatomy/mapping/anatomy-mapping.ts", {
    "@/core/constants/health": constants,
    "@/core/glucose": loadTs("core/glucose.ts"),
    "../config/anatomy-config": loadTs("features/anatomy/config/anatomy-config.ts"),
  });
  const mapped = anatomy.mapHealthDataToAnatomy(sampleCheckins, [], []);
  for (const state of Object.values(mapped)) {
    assert.equal(state.status, "NO_DATA");
    assert.equal(state.evidence.length, 0);
  }
});
