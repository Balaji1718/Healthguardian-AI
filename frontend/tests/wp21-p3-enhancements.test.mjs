import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { executeWebSearch, sanitizePublicHealthQuery } from "../../backend/web-search.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const frontendRequire = createRequire(new URL("../../frontend/package.json", import.meta.url));

function transpileFrontendModule(relPath, stubs) {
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

test("WP-21 Voice Capture: emergency gate in VoiceRecorderWaveform & 403/503 raw transcript fallback", async () => {
  const waveformSrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/features/checkin/VoiceRecorderWaveform.tsx"),
    "utf8",
  );
  assert.match(waveformSrc, /evaluateEmergencyGate/);
  assert.match(waveformSrc, /role="alert"/);

  for (const status of [403, 503]) {
    const { improveTranscriptWithLanguage } = transpileFrontendModule(
      "frontend/src/features/checkin/useSpeechRecognition.ts",
      {
        react: frontendRequire("react"),
        "@/services/ai/request": {
          aiFetch: async () => new Response(JSON.stringify({ ok: false }), { status }),
        },
      },
    );
    const out = await improveTranscriptWithLanguage("slept 7 hours", "en");
    assert.equal(out, "slept 7 hours");
  }
});

test("WP-21 Connected Folder: UID-scoped handle isolation & browser capability guard", () => {
  const folderAccessSrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/services/localStorage/folderAccess.ts"),
    "utf8",
  );
  assert.match(folderAccessSrc, /folder_handle:\$\{uid\}/);
  assert.match(folderAccessSrc, /\$\{uid\}:\$\{rawName\}/);
  assert.match(folderAccessSrc, /isFileSystemAccessSupported/);

  const panelSrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/features/checkin/ConnectedFolderPanel.tsx"),
    "utf8",
  );
  assert.match(panelSrc, /isFileSystemAccessSupported\(\)/);
  assert.match(panelSrc, /role="status"/);
});

test("WP-21 Adaptive Notifications: OAD-005 non-diagnostic habit reminder & daily eventKey dedup", () => {
  const { buildSafeAdaptiveReminder } = transpileFrontendModule(
    "frontend/src/services/notifications/adaptive.ts",
    {
      "./notifications": { pushNotification: async () => {} },
      "@/services/firebase/repositories": {
        toDate: (d) => new Date(d),
        checkinIdForDate: () => "2026-12-31",
      },
      "@/features/healthRisk/engine": { calculateAdaptiveEvidence: () => [] },
      "@/core/adaptive/context": { buildHealthContext: () => ({ supportingEvidence: [] }) },
      "@/core/constants/health": { CLINICAL_REVIEW_APPROVED: false, ENABLE_ADAPTIVE_V2: false },
      "@/core/adaptive/config": { ADAPTIVE_CONFIG: { notificationAlertConfidence: 0.7 } },
    },
  );

  const rem = buildSafeAdaptiveReminder("sleepHours", "2026-12-31", false);
  assert.equal(rem.type, "habit_reminder");
  assert.equal(rem.priority, "low");
  assert.equal(rem.clinicalDiagnostic, false);
  assert.equal(rem.eventKey, "adaptive:sleepHours:2026-12-31");
  assert.doesNotMatch(rem.title + " " + rem.message, /diagnos|diabetes|hypertension|risk/i);

  const adaptiveSrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/services/notifications/adaptive.ts"),
    "utf8",
  );
  assert.match(adaptiveSrc, /CLINICAL_REVIEW_APPROVED/);
  assert.match(adaptiveSrc, /sentEventKeys/);
});

test("WP-21 Web Search: sanitizePublicHealthQuery blocks PII/PHI & oversized queries with 0 live fetches", async () => {
  const clean = sanitizePublicHealthQuery("WHO daily physical activity guidelines");
  assert.equal(clean.ok, true);
  assert.equal(clean.blocked, false);
  assert.equal(clean.query, "WHO daily physical activity guidelines");

  const phiBpEmail = sanitizePublicHealthQuery("my BP is 150/95 email me at user@example.com");
  assert.equal(phiBpEmail.ok, false);
  assert.equal(phiBpEmail.blocked, true);
  assert.equal(phiBpEmail.code, "PHI_DETECTED");

  const phiPhone = sanitizePublicHealthQuery("call +1-555-019-2834 for glucose 180 mg/dL");
  assert.equal(phiPhone.ok, false);
  assert.equal(phiPhone.code, "PHI_DETECTED");

  const tooLong = sanitizePublicHealthQuery("a".repeat(301));
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.code, "QUERY_TOO_LONG");

  let fetchCalled = false;
  const blockedRes = await executeWebSearch("my BP is 150/95", async () => {
    fetchCalled = true;
    throw new Error("Must not perform network fetch for blocked PHI query");
  });
  assert.equal(fetchCalled, false);
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.blocked, true);
  assert.equal(blockedRes.code, "PHI_DETECTED");
  assert.deepEqual(blockedRes.results, []);
});
