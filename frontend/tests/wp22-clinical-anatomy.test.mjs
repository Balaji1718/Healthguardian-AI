import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const frontendRequire = createRequire(new URL("../../frontend/package.json", import.meta.url));

function transpileModule(relPath, stubs = {}) {
  const ts = frontendRequire("typescript");
  const src = fs.readFileSync(path.join(repoRoot, relPath), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const localRequire = (id) => {
    if (Object.hasOwn(stubs, id)) return stubs[id];
    return frontendRequire(id);
  };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, localRequire, mod);
  return mod.exports;
}

test("WP-22 OAD-005 Clinical Promotion Gate fails closed by default and requires all 6 criteria + clinician attestation", () => {
  const healthConstants = transpileModule("frontend/src/core/constants/health.ts");
  assert.equal(healthConstants.CLINICAL_REVIEW_APPROVED, false);

  const gate = transpileModule("frontend/src/core/clinicalReviewGate.ts", {
    "@/core/constants/health": healthConstants,
  });

  assert.equal(gate.CLINICAL_PROMOTION_CRITERIA.length, 6);
  assert.equal(gate.isClinicalInterpretationEnabled(), false);

  const nullEval = gate.evaluateClinicalPromotionGate(null);
  assert.equal(nullEval.approved, false);
  assert.equal(nullEval.missingCriteria.length, 6);

  const fullAttestations = Object.fromEntries(
    gate.CLINICAL_PROMOTION_CRITERIA.map((c) => [c.id, { passed: true, evidence: `ev-${c.id}` }]),
  );

  const partial = { ...fullAttestations };
  delete partial.C06;
  assert.equal(
    gate.evaluateClinicalPromotionGate({
      clinicianName: "Dr. A. Clinician",
      clinicianCredential: "MD",
      reviewedAt: "2026-12-31T00:00:00.000Z",
      nonDiagnosticVerified: true,
      attestations: partial,
    }).approved,
    false,
  );

  assert.equal(
    gate.evaluateClinicalPromotionGate({
      clinicianName: "",
      clinicianCredential: "MD",
      reviewedAt: "2026-12-31T00:00:00.000Z",
      nonDiagnosticVerified: true,
      attestations: fullAttestations,
    }).approved,
    false,
  );

  assert.equal(
    gate.evaluateClinicalPromotionGate({
      clinicianName: "Dr. A. Clinician",
      clinicianCredential: "MD",
      reviewedAt: "invalid-date",
      nonDiagnosticVerified: true,
      attestations: fullAttestations,
    }).approved,
    false,
  );

  const validEval = gate.evaluateClinicalPromotionGate({
    clinicianName: "Dr. A. Clinician",
    clinicianCredential: "MD",
    reviewedAt: "2026-12-31T00:00:00.000Z",
    nonDiagnosticVerified: true,
    attestations: fullAttestations,
  });
  assert.equal(validEval.approved, true);
  assert.equal(validEval.passedCount, 6);
  // Even with a valid attestation object, runtime remains gated while CLINICAL_REVIEW_APPROVED === false
  assert.equal(gate.isClinicalInterpretationEnabled(), false);
});

test("WP-22 Default Runtime Gating: engine and anatomy-mapping remain gated by CLINICAL_REVIEW_APPROVED=false", () => {
  const healthConstants = transpileModule("frontend/src/core/constants/health.ts");
  const glucose = transpileModule("frontend/src/core/glucose.ts");
  const engine = transpileModule("frontend/src/features/healthRisk/engine.ts", {
    "@/core/glucose": glucose,
    "@/core/constants/health": healthConstants,
    "@/services/firebase/repositories": { toDate: (d) => new Date(d) },
    "@/core/adaptive/config": { ADAPTIVE_CONFIG: { recentCount: 5 } },
  });

  const sampleCheckins = [
    { id: "2026-12-31", date: "2026-12-31", systolicBP: 165, diastolicBP: 105, sleepHours: 4 },
  ];
  const patterns = engine.detectPatterns(sampleCheckins, []);
  assert.deepEqual(patterns, []);
  assert.deepEqual(engine.buildAssessments(patterns, ["2026-12-31"]), []);
  assert.equal(engine.suggestSpecialty(patterns), null);
  const healthScore = engine.calculateHealthScore(sampleCheckins, patterns);
  assert.equal(healthScore.score, 0);
  assert.match(healthScore.contributions[0]?.label ?? "", /OAD-005/);

  const anatomyConfig = transpileModule("frontend/src/features/anatomy/config/anatomy-config.ts");
  const anatomyMap = transpileModule("frontend/src/features/anatomy/mapping/anatomy-mapping.ts", {
    "@/core/constants/health": healthConstants,
    "@/core/glucose": glucose,
    "../config/anatomy-config": anatomyConfig,
  });
  const mapped = anatomyMap.mapHealthDataToAnatomy(sampleCheckins, [], []);
  for (const state of Object.values(mapped)) {
    assert.equal(state.status, "NO_DATA");
    assert.match(state.explanation, /OAD-005/);
  }
});

test("WP-22 3D Anatomy WebGL/ErrorBoundary & risk.tsx OAD-005 notice + web-search finally cleanup + i18n parity", () => {
  const webglSrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/features/anatomy/services/webgl.ts"),
    "utf8",
  );
  assert.match(webglSrc, /export function isWebGlAvailable/);
  const boundarySrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/features/anatomy/components/AnatomyErrorBoundary.tsx"),
    "utf8",
  );
  assert.match(boundarySrc, /export function AccessibleAnatomyFallback/);
  assert.match(boundarySrc, /export class AnatomyErrorBoundary/);
  assert.match(boundarySrc, /role="region"/);

  const dashboardSrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/routes/app/dashboard.tsx"),
    "utf8",
  );
  assert.match(dashboardSrc, /<AnatomyErrorBoundary/);
  assert.match(dashboardSrc, /<AccessibleAnatomyFallback/);
  assert.match(dashboardSrc, /anatomyFallback\.toggleTo2D/);
  assert.match(dashboardSrc, /anatomyFallback\.toggleTo3D/);

  const riskSrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/routes/app/risk.tsx"),
    "utf8",
  );
  assert.match(riskSrc, /role="status"/);
  assert.match(riskSrc, /OAD-005/);

  const webSearchSrc = fs.readFileSync(path.join(repoRoot, "backend/web-search.js"), "utf8");
  assert.match(webSearchSrc, /finally\s*\{\s*clearTimeout\(timer\);\s*\}/);

  const en = JSON.parse(fs.readFileSync(path.join(repoRoot, "frontend/src/locales/en.json"), "utf8"));
  const ta = JSON.parse(fs.readFileSync(path.join(repoRoot, "frontend/src/locales/ta.json"), "utf8"));
  const hi = JSON.parse(fs.readFileSync(path.join(repoRoot, "frontend/src/locales/hi.json"), "utf8"));
  const expectedKeys = [
    "regionTitle",
    "selectRegionPrompt",
    "toggleTo2D",
    "toggleTo3D",
    "webglUnavailable",
  ];
  assert.deepEqual(Object.keys(en.anatomyFallback || {}).sort(), expectedKeys);
  assert.deepEqual(Object.keys(ta.anatomyFallback || {}).sort(), expectedKeys);
  assert.deepEqual(Object.keys(hi.anatomyFallback || {}).sort(), expectedKeys);
});
