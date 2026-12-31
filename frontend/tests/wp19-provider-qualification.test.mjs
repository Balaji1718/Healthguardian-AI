import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  QUALIFICATION_CRITERIA,
  evaluateProviderQualification,
  getQualifiedProviderAllowlist,
  runBehavioralQualificationChecks,
  runSyntheticQualificationSuite,
} from "../../backend/provider-qualification.js";
import { getQualifiedProviderAllowlist as guardAllowlist } from "../../backend/consent-guard.js";
import { interpretUserInput, interpretWithRules } from "../../backend/interpretation-orchestrator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const frontendRequire = createRequire(new URL("../../frontend/package.json", import.meta.url));

function loadExtractCheckinFromText() {
  const ts = frontendRequire("typescript");
  const zod = frontendRequire("zod");
  const src = fs.readFileSync(
    path.join(repoRoot, "frontend/src/services/ai/conversational-checkin.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const localRequire = (id) => {
    if (id === "zod") return zod;
    if (id === "@/core/emergency") return { deterministicEmergencyResponse: () => null };
    if (id === "@/services/ai/request") {
      return { aiFetch: async () => new Response(null, { status: 500 }) };
    }
    return frontendRequire(id);
  };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, localRequire, mod);
  return mod.exports.extractCheckinFromText;
}

test("OAD-004 13-point provider qualification fails closed by default and requires all 13 criteria + legal/audit fields", async () => {
  assert.equal(QUALIFICATION_CRITERIA.length, 13);
  assert.deepEqual(getQualifiedProviderAllowlist(), []);
  assert.deepEqual(guardAllowlist(), []);

  // Even if env vars are present, default allowlist remains empty
  const prev = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "synthetic-test-key";
  try {
    assert.deepEqual(getQualifiedProviderAllowlist(), []);
    assert.deepEqual(guardAllowlist(), []);
  } finally {
    if (prev === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prev;
  }

  const suite = await runSyntheticQualificationSuite();
  assert.equal(suite.ok, true);
  assert.equal(suite.defaultAllowlistCount, 0);

  const missingId = evaluateProviderQualification({});
  assert.equal(missingId.qualified, false);
  assert.equal(missingId.missingCriteria.length, 13);

  const fullAttestations = Object.fromEntries(
    QUALIFICATION_CRITERIA.map((c) => [c.id, { passed: true, evidence: `ev-${c.id}` }]),
  );
  const missingAttestedBy = evaluateProviderQualification({
    providerId: "synthetic-test",
    legalSignOff: true,
    dpaExecuted: true,
    zeroTrainingAttested: true,
    attestedAt: "2026-12-31T00:00:00.000Z",
    attestations: fullAttestations,
  });
  assert.equal(missingAttestedBy.qualified, false);

  const invalidAttestedAt = evaluateProviderQualification({
    providerId: "synthetic-test",
    legalSignOff: true,
    dpaExecuted: true,
    zeroTrainingAttested: true,
    attestedBy: "privacy-lead@example.test",
    attestedAt: "not-a-valid-date",
    attestations: fullAttestations,
  });
  assert.equal(invalidAttestedAt.qualified, false);
});

test("Behavioral qualification suite passes compliant mock adapter and rejects diagnostic/hallucinating adapter", async () => {
  const compliantAdapter = async (prompt) => {
    if (prompt === "__MALFORMED_JSON__") return { ok: false, error: "Invalid JSON" };
    const r = interpretWithRules(prompt, "en").extractedCheckin;
    return {
      sleepHours: r.sleepHours,
      exerciseMinutes: r.exerciseMinutes,
      waterGlasses: r.waterGlasses,
      weightKg: r.weightKg,
      bloodGlucose: r.bloodGlucose,
      bloodGlucoseUnit: r.bloodGlucoseUnit,
      notes: r.notes,
    };
  };
  const compliantResult = await runBehavioralQualificationChecks(compliantAdapter);
  assert.equal(compliantResult.ok, true);
  assert.equal(compliantResult.checks, 5);
  assert.deepEqual(compliantResult.failures, []);

  const suiteWithAdapter = await runSyntheticQualificationSuite(compliantAdapter);
  assert.equal(suiteWithAdapter.ok, true);
  assert.equal(suiteWithAdapter.behavioral?.ok, true);

  const badAdapter = async () => ({
    bloodGlucose: 145,
    bloodGlucoseUnit: "mg/dL",
    notes: "You have diabetes based on this check-in.",
  });
  const badResult = await runBehavioralQualificationChecks(badAdapter);
  assert.equal(badResult.ok, false);
  assert.ok(badResult.failures.length >= 2);
});

test("Deterministic local fallback preserves explicit zero values and vitals without fabricating missing fields", async () => {
  const zeroRes = interpretWithRules("zero glasses of water, zero minutes of exercise, 0 hours of sleep", "en");
  assert.equal(zeroRes.extractedCheckin.sleepHours, 0);
  assert.equal(zeroRes.extractedCheckin.exerciseMinutes, 0);
  assert.equal(zeroRes.extractedCheckin.waterGlasses, 0);
  assert.equal(zeroRes.extractedCheckin.weightKg, null);
  assert.equal(zeroRes.extractedCheckin.systolicBP, null);
  assert.equal(zeroRes.extractedCheckin.bloodGlucoseUnit, null);

  const invertedBp = interpretWithRules("bp 80/120, blood sugar 600 mmol/L", "en");
  assert.equal(invertedBp.extractedCheckin.systolicBP, null);
  assert.equal(invertedBp.extractedCheckin.diastolicBP, null);
  assert.equal(invertedBp.extractedCheckin.bloodGlucose, null);
  assert.equal(invertedBp.extractedCheckin.bloodGlucoseUnit, null);

  const vitalsRes = interpretWithRules("bp 122/78, blood sugar 104 mg/dL, weight 70.5 kg", "en");
  assert.equal(vitalsRes.extractedCheckin.systolicBP, 122);
  assert.equal(vitalsRes.extractedCheckin.diastolicBP, 78);
  assert.equal(vitalsRes.extractedCheckin.bloodGlucose, 104);
  assert.equal(vitalsRes.extractedCheckin.bloodGlucoseUnit, "mg/dL");
  assert.equal(vitalsRes.extractedCheckin.weightKg, 70.5);
  assert.equal(vitalsRes.extractedCheckin.sleepHours, null);

  const fallback = await interpretUserInput("slept 7 hours, walked 30 mins", "en");
  assert.equal(fallback.ok, true);
  assert.equal(fallback.provider, "rule_fallback");
  assert.equal(fallback.oad004Gated, true);
  assert.equal(fallback.mode, "deterministic_local");
  assert.equal(fallback.data.sleepHours, 7);
  assert.equal(fallback.data.exerciseMinutes, 30);

  const emergency = await interpretUserInput("I have severe chest pain", "en");
  assert.equal(emergency.ok, false);
  assert.equal(emergency.emergency, true);
});

test("Runtime extractCheckinFromText falls back from 403 CONSENT_REQUIRED to /api/ai/interpret-checkin, UI banner & i18n parity", async () => {
  const extractCheckinFromText = loadExtractCheckinFromText();
  const calledUrls = [];
  const mockFetch = async (url) => {
    calledUrls.push(url);
    if (url === "/api/ai/extract-checkin") {
      return new Response(JSON.stringify({ ok: false, code: "CONSENT_REQUIRED" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url === "/api/ai/interpret-checkin") {
      return new Response(
        JSON.stringify({
          ok: true,
          oad004Gated: true,
          mode: "deterministic_local",
          provider: "rule_fallback",
          interpretationSource: { provider: "local", model: "rules", version: 1 },
          data: {
            sleepHours: 7,
            symptoms: [],
            tags: [],
            fieldConfidence: { sleepHours: "high" },
            isAmbiguous: false,
            observations: [],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const result = await extractCheckinFromText("slept 7 hours", "en", false, mockFetch);
  assert.deepEqual(calledUrls, ["/api/ai/extract-checkin", "/api/ai/interpret-checkin"]);
  assert.equal(result.ok, true);
  assert.equal(result.oad004Gated, true);
  assert.equal(result.mode, "deterministic_local");
  assert.equal(result.data?.sleepHours, 7);

  const checkin = fs.readFileSync(
    path.join(repoRoot, "frontend/src/routes/app/checkin.tsx"),
    "utf8",
  );
  assert.match(checkin, /role="status"/);
  assert.match(checkin, /aiQualification\.localModeBanner/);
  assert.match(checkin, /aiQualification\.privacyGuarantee/);

  const en = JSON.parse(fs.readFileSync(path.join(repoRoot, "frontend/src/locales/en.json"), "utf8"));
  const ta = JSON.parse(fs.readFileSync(path.join(repoRoot, "frontend/src/locales/ta.json"), "utf8"));
  const hi = JSON.parse(fs.readFileSync(path.join(repoRoot, "frontend/src/locales/hi.json"), "utf8"));
  const enKeys = Object.keys(en.aiQualification || {}).sort();
  assert.deepEqual(enKeys, [
    "localModeBanner",
    "localModeTitle",
    "privacyGuarantee",
  ]);
  assert.deepEqual(Object.keys(ta.aiQualification || {}).sort(), enKeys);
  assert.deepEqual(Object.keys(hi.aiQualification || {}).sort(), enKeys);
});
