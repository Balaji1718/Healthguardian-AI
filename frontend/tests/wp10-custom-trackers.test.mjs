import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { z } from "zod";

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

test("WP-10: trackerDefinitionInputSchema & validateCustomTrackerValue cover all 6 valueKind types and reject invalid inputs", () => {
  const { trackerDefinitionInputSchema, validateCustomTrackerValue } = loadTs(
    "core/validation/schemas.ts",
    { zod: { z } },
  );

  // Reject invalid trackerId, empty label, inverted rating, empty categorical
  assert.equal(
    trackerDefinitionInputSchema.safeParse({ trackerId: "Bad ID", label: "Test", valueKind: "number" }).success,
    false,
  );
  assert.equal(
    trackerDefinitionInputSchema.safeParse({ trackerId: "energy", label: "", valueKind: "number" }).success,
    false,
  );
  assert.equal(
    trackerDefinitionInputSchema.safeParse({
      trackerId: "mood_rating",
      label: "Mood",
      valueKind: "rating",
      scaleMin: 5,
      scaleMax: 1,
    }).success,
    false,
  );
  assert.equal(
    trackerDefinitionInputSchema.safeParse({
      trackerId: "diet_tag",
      label: "Diet",
      valueKind: "categorical",
      categories: [],
    }).success,
    false,
  );

  // Valid definitions & value checks across all 6 kinds
  assert.equal(
    validateCustomTrackerValue({ version: 1, valueKind: "number", unit: "steps" }, 8500).ok,
    true,
  );
  assert.equal(
    validateCustomTrackerValue({ version: 1, valueKind: "duration", unit: "min" }, 30).ok,
    true,
  );
  assert.equal(
    validateCustomTrackerValue({ version: 1, valueKind: "duration" }, 2000).ok,
    false,
  );
  assert.equal(validateCustomTrackerValue({ version: 1, valueKind: "boolean" }, true).ok, true);
  assert.equal(
    validateCustomTrackerValue({ version: 1, valueKind: "rating", scaleMin: 1, scaleMax: 5 }, 4).ok,
    true,
  );
  assert.equal(
    validateCustomTrackerValue({ version: 1, valueKind: "rating", scaleMin: 1, scaleMax: 5 }, 6).ok,
    false,
  );
  assert.equal(
    validateCustomTrackerValue(
      { version: 1, valueKind: "categorical", categories: ["Low", "High"] },
      "High",
    ).ok,
    true,
  );
  assert.equal(
    validateCustomTrackerValue(
      { version: 1, valueKind: "categorical", categories: ["Low", "High"] },
      "Unknown",
    ).ok,
    false,
  );
  assert.equal(validateCustomTrackerValue({ version: 1, valueKind: "text" }, "Felt calm").ok, true);
  assert.equal(validateCustomTrackerValue({ version: 1, valueKind: "text" }, "   ").ok, false);
});

test("WP-10: updateTrackerDefinitionSchema creates immutable versions/v+1 while preserving versions/1 and archiving preserves history", async () => {
  const store = new Map();
  store.set("users/u1/lifecycleState/main", { dataGeneration: 1 });

  const schemasMod = loadTs("core/validation/schemas.ts", { zod: { z } });
  const repo = loadTs("services/firebase/repositories.ts", {
    "firebase/firestore": {
      Timestamp: class {},
      orderBy: () => "orderBy",
      where: () => "where",
      startAfter: () => "startAfter",
      limit: (n) => n,
      query: (c) => c,
      serverTimestamp: () => "SERVER_TS",
      doc: (_dbOrCol, ...parts) => ({
        path: typeof _dbOrCol === "string" ? `${_dbOrCol}/${parts.join("/")}` : parts.join("/"),
      }),
      getDoc: async (ref) => ({
        exists: () => store.has(ref.path),
        id: ref.path.split("/").pop(),
        data: () => store.get(ref.path),
        get: (k) => store.get(ref.path)?.[k],
      }),
      writeBatch: () => {
        const ops = [];
        return {
          set: (ref, data) => ops.push(() => store.set(ref.path, data)),
          commit: async () => ops.forEach((fn) => fn()),
        };
      },
      runTransaction: async (_db, fn) =>
        fn({
          get: async (ref) => ({
            exists: () => store.has(ref.path),
            data: () => store.get(ref.path),
          }),
          set: (ref, data) => store.set(ref.path, data),
          update: (ref, patch) =>
            store.set(ref.path, { ...(store.get(ref.path) || {}), ...patch }),
        }),
      updateDoc: async (ref, patch) =>
        store.set(ref.path, { ...(store.get(ref.path) || {}), ...patch }),
    },
    "firebase/auth": { getAuth: () => ({}) },
    "./config": { getDb: () => ({}) },
    "./bootstrap": {},
    "./legacySnapshot": {},
    "../notifications/adaptive": {},
    "@/features/checkin/pending": {},
    "@/core/validation/schemas": schemasMod,
    "./paths": {
      trackerDefinitionsCol: (uid) => `users/${uid}/trackerDefinitions`,
      trackerVersionsCol: (uid, tId) => `users/${uid}/trackerDefinitions/${tId}/versions`,
    },
  });

  await repo.createTrackerDefinition("u1", {
    trackerId: "meditation",
    label: "Meditation",
    valueKind: "duration",
    unit: "min",
    isSensitive: true,
  });
  assert.equal(store.get("users/u1/trackerDefinitions/meditation").currentVersion, 1);
  assert.equal(store.get("users/u1/trackerDefinitions/meditation/versions/1").valueKind, "duration");

  const bumped = await repo.updateTrackerDefinitionSchema("u1", "meditation", {
    label: "Meditation Quality",
    valueKind: "rating",
    scaleMin: 1,
    scaleMax: 5,
    isSensitive: true,
  });
  assert.equal(bumped.version, 2);
  // Version 1 remains completely untouched
  assert.equal(store.get("users/u1/trackerDefinitions/meditation/versions/1").valueKind, "duration");
  assert.equal(store.get("users/u1/trackerDefinitions/meditation/versions/2").valueKind, "rating");

  await repo.archiveTrackerDefinition("u1", "meditation", true);
  assert.equal(store.get("users/u1/trackerDefinitions/meditation").archived, true);
  assert.equal(store.get("users/u1/trackerDefinitions/meditation").visible, false);
});

test("WP09-OBS-003: groupUnitSafeBiomarkerSeries rejects mixed concrete + empty/missing unit rows", () => {
  const helpers = loadTs("features/health/historyHelpers.ts");
  const mixedWithEmpty = helpers.groupUnitSafeBiomarkerSeries([
    { metric: "glucose", numericValue: 100, unit: "mg/dL", recordedAt: new Date("2026-12-01") },
    { metric: "glucose", numericValue: 95, unit: "", recordedAt: new Date("2026-12-02") },
  ]);
  assert.equal(mixedWithEmpty.compatible, false);
  assert.deepEqual(mixedWithEmpty.points, []);
  assert.deepEqual(mixedWithEmpty.units, ["mg/dL", "unspecified"]);
});

test("WP10-R001 & WP10-R002: single TrackerManager mount in settings.tsx and custom-tracker Confirm/reset wiring", () => {
  const settingsSrc = readFileSync(path.resolve("frontend/src/routes/app/settings.tsx"), "utf8");
  const reviewSrc = readFileSync(
    path.resolve("frontend/src/features/checkin/CaptureReview.tsx"),
    "utf8",
  );
  const checkinSrc = readFileSync(path.resolve("frontend/src/routes/app/checkin.tsx"), "utf8");

  const mountMatches = settingsSrc.match(/<TrackerManager\b/g) ?? [];
  assert.equal(mountMatches.length, 1);

  assert.ok(reviewSrc.includes("hasCustomChanges"));
  assert.ok(reviewSrc.includes("!hasCustomChanges"));
  assert.ok(checkinSrc.includes("hasCustomChanges={"));
  assert.ok(checkinSrc.includes("setCustomInputs({});"));
  assert.ok(checkinSrc.includes("setCustomClears({});"));
});
