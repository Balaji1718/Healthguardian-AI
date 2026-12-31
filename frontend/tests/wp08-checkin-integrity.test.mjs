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

test("WP-08: checkinSchema rejects invalid calendar date, future date, unpaired/inverted BP, and invalid glucose unit", () => {
  const { checkinSchema } = loadTs("core/validation/schemas.ts", { zod: { z } });

  // Invalid calendar date (Feb 30)
  const badDate = checkinSchema.safeParse({ dateCivil: "2026-02-30", sleepHours: 7 });
  assert.equal(badDate.success, false);

  // Future date
  const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const futureRes = checkinSchema.safeParse({ dateCivil: future, sleepHours: 7 });
  assert.equal(futureRes.success, false);

  // Unpaired BP (systolic without diastolic)
  const unpaired = checkinSchema.safeParse({ systolicBP: 120 });
  assert.equal(unpaired.success, false);

  // Inverted BP (systolic <= diastolic)
  const inverted = checkinSchema.safeParse({ systolicBP: 80, diastolicBP: 90 });
  assert.equal(inverted.success, false);

  // Invalid bloodGlucoseUnit
  const badUnit = checkinSchema.safeParse({ bloodGlucose: 105, bloodGlucoseUnit: "stones" });
  assert.equal(badUnit.success, false);

  // Valid paired BP + unit + 0 sleepHours
  const valid = checkinSchema.safeParse({
    dateCivil: "2026-12-20",
    sleepHours: 0,
    systolicBP: 118,
    diastolicBP: 76,
    bloodGlucose: 98,
    bloodGlucoseUnit: "mg/dL",
    glucoseContext: "fasting",
  });
  assert.equal(valid.success, true);
  assert.equal(valid.data.sleepHours, 0);
});

test("WP-08: reviewPatch distinguishes explicit 0, excluded (preserve), and explicit null clear", () => {
  const { reviewPatch } = loadTs("features/checkin/reviewPatch.ts");
  const { checkinSchema } = loadTs("core/validation/schemas.ts", { zod: { z } });

  const patch = reviewPatch(
    {
      sleepHours: 0,
      waterGlasses: 6,
      weightKg: 70,
      systolicBP: 120,
      diastolicBP: 80,
      bloodGlucose: 110,
      bloodGlucoseUnit: "mg/dL",
    },
    {
      sleepHours: true,
      waterGlasses: false, // excluded -> must not appear in patch
      weightKg: false,
      bloodPressure: false,
      bloodGlucose: false,
    },
    {
      weightKg: true, // explicit clear -> null
      bloodPressure: true, // explicit clear -> both systolicBP & diastolicBP null
    },
  );

  assert.equal(patch.sleepHours, 0);
  assert.equal("waterGlasses" in patch, false);
  assert.equal("bloodGlucose" in patch, false);
  assert.equal(patch.weightKg, null);
  assert.equal(patch.systolicBP, null);
  assert.equal(patch.diastolicBP, null);

  const parsed = checkinSchema.safeParse(patch);
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.sleepHours, 0);
  assert.equal(parsed.data.weightKg, null);
  assert.equal(parsed.data.systolicBP, null);
  assert.equal(parsed.data.diastolicBP, null);
});

test("WP-08 (WP08-R001..R004): clear-only Confirm enabled, resetVersion stable, extraction resets tags/symptoms & validates date", () => {
  const { reviewPatch } = loadTs("features/checkin/reviewPatch.ts");
  const clearOnly = reviewPatch(
    { weightKg: 70 },
    { weightKg: false },
    { weightKg: true },
  );
  assert.deepEqual(clearOnly, { weightKg: null });
  assert.equal(Object.keys(clearOnly).length, 1);

  const reviewSrc = readFileSync(path.resolve("frontend/src/features/checkin/CaptureReview.tsx"), "utf8");
  const checkinSrc = readFileSync(path.resolve("frontend/src/routes/app/checkin.tsx"), "utf8");

  assert.equal(reviewSrc.includes("setEditedValues((prev) => ({ ...data, ...prev }))"), false);
  assert.equal(reviewSrc.includes("useMemo(() => ({ current: data })"), false);
  assert.ok(reviewSrc.includes("reviewPatch(editedValues, includedFields, clearedFields)"));
  assert.ok(reviewSrc.includes("[date, resetVersion]);"));
  assert.ok(reviewSrc.includes("setClearedFields({})"));

  assert.ok(checkinSrc.includes("resetCaptureStateForDate"));
  assert.ok(checkinSrc.includes("validateSearch"));
  assert.ok(checkinSrc.includes("setSelectedTags(Array.isArray(extracted.tags) ? extracted.tags : [])"));
  assert.ok(checkinSrc.includes("setSymptoms(Array.isArray(extracted.symptoms) ? extracted.symptoms : [])"));
  assert.ok(checkinSrc.includes("isValidCivilDate(extracted.date) && !isFutureCivilDate(extracted.date)"));
  assert.ok(checkinSrc.includes("sleepHours: d.sleepHours ?? undefined"));
});
