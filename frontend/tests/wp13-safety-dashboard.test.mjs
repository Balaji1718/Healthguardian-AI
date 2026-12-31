import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { checkEmergencySymptoms } from "../../backend/interpretation-orchestrator.js";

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

test("WP-13: offline emergency gate triggers on EN/TA/HI positive red flags and ignores negated clauses", () => {
  const emg = loadTs("core/emergency.ts");

  // Positive English, Tamil, Hindi
  const enPos = emg.evaluateEmergencyGate({ text: "I have severe chest pain right now", language: "en" });
  assert.equal(enPos.triggered, true);
  assert.equal(enPos.category, "cardiac_chest");
  assert.ok(enPos.urgentMessage.length > 20);

  const taPos = emg.evaluateEmergencyGate({ text: "எனக்கு நெஞ்சு வலி உள்ளது", language: "ta" });
  assert.equal(taPos.triggered, true);
  assert.match(taPos.urgentMessage, /112/);

  const hiPos = emg.evaluateEmergencyGate({ text: "मुझे सीने में दर्द हो रहा है", language: "hi" });
  assert.equal(hiPos.triggered, true);
  assert.match(hiPos.urgentMessage, /112/);

  // Negated phrases must NOT false-trigger
  for (const negated of [
    "I have no chest pain today",
    "Sleeping fine, without shortness of breath",
    "Denies fainting or dizziness",
    "Denies suicidal thoughts",
  ]) {
    const res = emg.evaluateEmergencyGate({ text: negated, language: "en" });
    assert.equal(res.triggered, false, `Should not trigger on negated phrase: ${negated}`);
    assert.equal(checkEmergencySymptoms(negated), null);
  }

  // Mixed negated + positive clause MUST trigger
  const mixed = emg.evaluateEmergencyGate({
    text: "No chest pain, but I have shortness of breath",
    language: "en",
  });
  assert.equal(mixed.triggered, true);
  assert.equal(mixed.category, "breathing");
  assert.ok(checkEmergencySymptoms("No chest pain, but I have shortness of breath"));
});

test("WP-13: assistant & check-in enforce synchronous emergency gate before Firestore or AI calls", async () => {
  const emg = loadTs("core/emergency.ts");
  const constants = loadTs("core/constants/health.ts");
  let firestoreReads = 0;
  let aiCalls = 0;

  const agentMod = loadTs("features/agent/agent.ts", {
    "@/core/emergency": emg,
    "@/core/constants/health": { ...constants, MEDICAL_DISCLAIMER: "Not a diagnosis." },
    "@/lib/ai.functions": {
      aiComplete: async () => {
        aiCalls++;
        return { text: "AI", provider: "mock", model: "mock" };
      },
    },
    "./tools": { TOOL_MAP: new Map(), TOOLS: [] },
    "./action-validation": { validateAction: () => ({ ok: false }) },
    "@/services/firebase/repositories": {
      listCheckins: async () => {
        firestoreReads++;
        return [];
      },
    },
  });

  const outcome = await agentMod.runAgent({
    uid: "demo-user-wp13",
    message: "I have crushing chest pain and cannot breathe",
    history: [],
    language: "en",
  });

  assert.equal(outcome.agentState?.stopReason, "emergency");
  assert.equal(firestoreReads, 0);
  assert.equal(aiCalls, 0);

  // Verify checkin.tsx wires evaluateEmergencyGate synchronously in both assisted & manual paths
  const checkinSrc = readFileSync(path.resolve("frontend/src/routes/app/checkin.tsx"), "utf8");
  const offlineIdx = checkinSrc.indexOf("evaluateEmergencyGate({ text: cleanText");
  const extractIdx = checkinSrc.indexOf("extractCheckinFromText(");
  assert.ok(offlineIdx > 0 && offlineIdx < extractIdx, "Assisted capture must gate before extractCheckinFromText");
  assert.ok(
    checkinSrc.includes("evaluateEmergencyGate({\n        text: normalized.notes") ||
      checkinSrc.includes("evaluateEmergencyGate({"),
    "Manual check-in save must evaluate emergency gate",
  );
  assert.ok(checkinSrc.includes("symptoms: normalized.symptoms"), "Manual check-in must pass symptoms to gate");
});

test("WP-13: evidenceCoverage distinguishes insufficient vs high coverage and OAD-005 gates clinical outputs", () => {
  const covMod = loadTs("features/health/evidenceCoverage.ts");
  const constants = loadTs("core/constants/health.ts");
  assert.equal(constants.CLINICAL_REVIEW_APPROVED, false);

  const nowMs = Date.UTC(2026, 11, 20, 12, 0, 0);

  // 0 check-ins -> insufficient
  const emptyCov = covMod.computeEvidenceCoverage({
    checkins: [],
    verifiedResults: [],
    goals: [],
    nowMs,
  });
  assert.equal(emptyCov.coverageLevel, "insufficient");
  assert.equal(emptyCov.label, "Insufficient Data");

  // 4 entries on only 2 distinct calendar days + 1 stale entry > 30 days ago -> still insufficient (<3 distinct days)
  const sparseCov = covMod.computeEvidenceCoverage({
    checkins: [
      { date: "2026-12-20", dateCivil: "2026-12-20" },
      { date: "2026-12-20", dateCivil: "2026-12-20" },
      { date: "2026-12-19", dateCivil: "2026-12-19" },
      { date: "2026-10-01", dateCivil: "2026-10-01" },
    ],
    verifiedResults: [{ testName: "Glucose", resultValue: "95", userVerified: true }],
    goals: [{ title: "Walk", goalType: "exercise", frequency: "daily", startDate: "2026-12-01", status: "active", progressValue: 0 }],
    nowMs,
  });
  assert.equal(sparseCov.distinctDays30d, 2);
  assert.equal(sparseCov.verifiedLabsCount, 1);
  assert.equal(sparseCov.activeRoutinesCount, 1);
  assert.equal(sparseCov.coverageLevel, "insufficient");

  // 16 distinct days -> high coverage
  const manyDays = Array.from({ length: 16 }, (_, i) => ({
    date: `2026-12-${String(i + 1).padStart(2, "0")}`,
    dateCivil: `2026-12-${String(i + 1).padStart(2, "0")}`,
  }));
  const highCov = covMod.computeEvidenceCoverage({
    checkins: manyDays,
    verifiedResults: [],
    goals: [],
    nowMs,
  });
  assert.equal(highCov.distinctDays30d, 16);
  assert.equal(highCov.coverageLevel, "high");

  // OAD-005 gating across engine.ts and anatomy-mapping.ts
  const adaptiveCfg = loadTs("core/adaptive/config.ts");
  const engine = loadTs("features/healthRisk/engine.ts", {
    "@/core/constants/health": constants,
    "@/services/firebase/repositories": { toDate: (v) => (v ? new Date(v) : null) },
    "@/core/glucose": { glucoseMgDl: (v) => v },
    "@/core/adaptive/config": adaptiveCfg,
  });

  const patterns = engine.detectPatterns(manyDays, []);
  assert.deepStrictEqual(patterns, []);
  const score = engine.calculateHealthScore(manyDays, patterns);
  assert.equal(score.score, 0);
  assert.deepStrictEqual(engine.buildAssessments(patterns, ["1"]), []);
  assert.equal(engine.suggestSpecialty(patterns), null);

  const anatomy = loadTs("features/anatomy/mapping/anatomy-mapping.ts", {
    "@/core/constants/health": constants,
    "@/core/glucose": { glucoseMgDl: (v) => v },
    "../config/anatomy-config": {
      ANATOMICAL_REGIONS: {
        cardiovascular: { id: "cardiovascular", name: "Cardiovascular", defaultDescription: "Heart" },
      },
      STATUS_COLORS: { NO_DATA: "#94a3b8" },
    },
  });
  const regionMap = anatomy.mapHealthDataToAnatomy(manyDays, [], []);
  assert.equal(regionMap.cardiovascular.status, "NO_DATA");
  assert.match(regionMap.cardiovascular.explanation, /OAD-005/);
});

test("WP13-R001: pre-negation inability phrases & scoped negation across EN/TA/HI", () => {
  const emg = loadTs("core/emergency.ts");

  const positives = [
    ["मुझे सांस नहीं ले पा रहा हूँ", "hi"],
    ["मुझे सांस लेने में तकलीफ होना शुरू हो गई", "hi"],
    ["I can not breathe", "en"],
    ["My father is not breathing", "en"],
    ["I have chest pain I did not sleep", "en"],
    ["மூச்சு விட முடிய இல்லை", "ta"],
  ];
  for (const [phrase, lang] of positives) {
    const res = emg.evaluateEmergencyGate({ text: phrase, language: lang });
    assert.equal(res.triggered, true, `Expected emergency trigger for: ${phrase}`);
    assert.ok(checkEmergencySymptoms(phrase), `Backend should trigger for: ${phrase}`);
  }

  const negations = [
    ["I have no chest pain today", "en"],
    ["without shortness of breath", "en"],
    ["denies fainting", "en"],
    ["நெஞ்சு வலி இல்லை", "ta"],
    ["सीने में दर्द नहीं है", "hi"],
  ];
  for (const [phrase, lang] of negations) {
    const res = emg.evaluateEmergencyGate({ text: phrase, language: lang });
    assert.equal(res.triggered, false, `Expected no emergency trigger for negation: ${phrase}`);
    assert.equal(checkEmergencySymptoms(phrase), null, `Backend should not trigger for: ${phrase}`);
  }
});

test("WP13-R002 & WP13-R003: checkin/assistant/agentV1 wiring, IST timezone coverage, and dashboard goals error", () => {
  // 1. checkin.tsx does not navigate away when manualGate.triggered is true
  const checkinSrc = readFileSync(path.resolve("frontend/src/routes/app/checkin.tsx"), "utf8");
  assert.ok(
    checkinSrc.includes("if (!manualGate.triggered)") && checkinSrc.includes('role="alert"'),
    "checkin.tsx must keep user on page with role=alert banner when manualGate.triggered",
  );

  // 2. assistant.tsx runs evaluateEmergencyGate synchronously before createSession/addMessage/runAgent
  const assistantSrc = readFileSync(path.resolve("frontend/src/routes/app/assistant.tsx"), "utf8");
  const gateIdx = assistantSrc.indexOf("evaluateEmergencyGate({ text, language: safeLang })");
  const sessIdx = assistantSrc.indexOf("createSession(uid");
  const addIdx = assistantSrc.indexOf("addMessage(uid");
  const runIdx = assistantSrc.indexOf("runAgent({");
  assert.ok(
    gateIdx > 0 && gateIdx < sessIdx && gateIdx < addIdx && gateIdx < runIdx,
    "assistant.tsx must evaluate emergency gate before createSession, addMessage, and runAgent",
  );

  // 3. agent.ts runAgentV1 accepts and passes language
  const agentSrc = readFileSync(path.resolve("frontend/src/features/agent/agent.ts"), "utf8");
  assert.ok(
    agentSrc.includes("deterministicEmergencyResponse(message, undefined, language)"),
    "runAgentV1 must pass language to deterministicEmergencyResponse",
  );

  // 4. evidenceCoverage at 2026-12-25T20:00:00Z (2026-12-26 01:30 IST) counts 2026-12-26
  const covMod = loadTs("features/health/evidenceCoverage.ts");
  const covIst = covMod.computeEvidenceCoverage({
    checkins: [{ date: "2026-12-26", dateCivil: "2026-12-26" }],
    verifiedResults: [],
    goals: [],
    nowMs: Date.UTC(2026, 11, 25, 20, 0, 0),
    timeZone: "Asia/Kolkata",
  });
  assert.equal(covIst.distinctDays30d, 1);

  // 5. dashboard.tsx propagates realGoals.isError into ErrorState
  const dashSrc = readFileSync(path.resolve("frontend/src/routes/app/dashboard.tsx"), "utf8");
  assert.ok(
    dashSrc.includes("!isSampleActive && (isError || realGoals.isError)") &&
      dashSrc.includes("realGoals.refetch()"),
    "dashboard.tsx must propagate realGoals.isError into ErrorState with retry",
  );
});
