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

function getLeafKeys(obj, prefix = "") {
  const keys = new Set();
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const sub of getLeafKeys(v, full)) keys.add(sub);
    } else {
      keys.add(full);
    }
  }
  return keys;
}

function buildToolsModule(overrides = {}) {
  const noop = async () => [];
  const repoMock = {
    checkinIdForDate: () => "c1",
    createGoal: async () => "g1",
    createNotification: async () => "n1",
    createSupportRequest: async () => "s1",
    getHealthProfile: async () => null,
    getProfile: async () => null,
    getReport: async () => null,
    listCheckins: noop,
    listGoals: noop,
    listHealthRecords: overrides.listHealthRecords ?? noop,
    listNotifications: noop,
    listResults: noop,
    listTrackerDefinitions: overrides.listTrackerDefinitions ?? noop,
    listVerifiedResults: noop,
    listAllVerifiedResults: noop,
    toDate: (v) => (v instanceof Date ? v : v ? new Date(v) : null),
  };
  return loadTs("features/agent/tools.ts", {
    "@/services/notifications/notifications": { pushNotification: async () => {} },
    "@/core/constants/health": { ALGORITHM_VERSION: "v2", CLINICAL_REVIEW_APPROVED: false },
    "@/core/validation/schemas": { todayCivilInTimezone: () => "2026-12-31" },
    "@/features/healthRisk/engine": {
      buildAssessments: () => [],
      calculateAdaptiveEvidence: () => ({}),
      calculatePersonalBaseline: () => ({}),
      calculateHealthScore: () => ({ score: 0 }),
      detectPatterns: () => [],
      suggestSpecialty: () => [],
    },
    "@/core/adaptive/context": { buildHealthContext: () => ({}) },
    "@/services/firebase/repositories": repoMock,
  });
}

test("WP-18: every write tool in tools.ts requiresConfirmation and webSearch executor enforces webSearchEnabled", async () => {
  const { TOOL_MAP, TOOLS } = buildToolsModule();
  const writeTools = TOOLS.filter((t) => t.readOrWrite === "write");
  assert.ok(writeTools.length >= 3);
  for (const t of writeTools) {
    assert.equal(t.requiresConfirmation, true, `${t.name} must require confirmation`);
  }

  const webSearch = TOOL_MAP.get("webSearch");
  const blocked = await webSearch.run({ uid: "u1", webSearchEnabled: false }, { query: "sleep" });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, "WEB_SEARCH_DISABLED");
});

test("WP-18 / WP18-R001: getHealthHistory excludes isSensitive custom trackers while preserving non-sensitive ones", async () => {
  const { TOOL_MAP } = buildToolsModule({
    listTrackerDefinitions: async () => [
      { definition: { trackerId: "mood_private", isSensitive: true } },
      { definition: { trackerId: "steps_custom", isSensitive: false } },
    ],
    listHealthRecords: async () => [
      {
        metric: "custom:mood_private",
        numericValue: 2,
        unit: "score",
        sourceType: "daily_checkin",
        recordedAt: new Date("2026-12-30T00:00:00Z"),
      },
      {
        metric: "custom:steps_custom",
        numericValue: 8500,
        unit: "steps",
        sourceType: "daily_checkin",
        recordedAt: new Date("2026-12-30T00:00:00Z"),
      },
    ],
  });

  const getHealthHistory = TOOL_MAP.get("getHealthHistory");
  const res = await getHealthHistory.run({ uid: "u1" }, {});
  assert.equal(res.ok, true);
  assert.equal(res.data.length, 1);
  assert.equal(res.data[0].metric, "custom:steps_custom");
});

test("WP-18 / WP18-R003: runAgent never executes write tool createGoal autonomously", async () => {
  let createGoalCalls = 0;
  const fakeCreateGoalTool = {
    name: "createGoal",
    description: "Create goal",
    args: "{}",
    readOrWrite: "write",
    requiresConfirmation: true,
    authorizationRequired: true,
    run: async () => {
      createGoalCalls += 1;
      return { ok: true, data: {}, summary: "Created" };
    },
  };
  const toolsMod = buildToolsModule();
  const customToolMap = new Map(toolsMod.TOOL_MAP);
  customToolMap.set("createGoal", fakeCreateGoalTool);

  const agentMod = loadTs("features/agent/agent.ts", {
    "@/core/emergency": {
      deterministicEmergencyResponse: () => null,
      normalizeText: (s) => s.toLowerCase(),
    },
    "@/core/constants/health": {
      MEDICAL_DISCLAIMER: "Not medical advice.",
      USER_INTENTS: ["general_conversation"],
    },
    "@/lib/ai.functions": {
      aiComplete: async () => ({
        ok: true,
        provider: "mock",
        attempted: ["mock"],
        fallbackOccurred: false,
        elapsedMs: 1,
        content: JSON.stringify({
          action: "tool",
          tool: "createGoal",
          args: { title: "Drink 8 glasses", metric: "water", targetValue: 8, frequency: "daily" },
          message: "Shall I create a daily water goal?",
        }),
      }),
    },
    "./tools": { TOOL_MAP: customToolMap, TOOLS: toolsMod.TOOLS },
    "./action-validation": {
      validateAction: () => ({
        ok: true,
        action: {
          action: "tool",
          tool: "createGoal",
          args: { title: "Drink 8 glasses", metric: "water", targetValue: 8, frequency: "daily" },
          message: "Shall I create a daily water goal?",
        },
      }),
    },
    "@/services/firebase/repositories": { listCheckins: async () => [] },
  });

  const outcome = await agentMod.runAgent({
    uid: "u1",
    message: "Set a goal to drink 8 glasses of water",
    history: [],
    webSearchEnabled: false,
    language: "en",
  });

  assert.equal(createGoalCalls, 0);
  assert.equal(outcome.pendingAction?.tool, "createGoal");
});

test("WP-18: assistant.tsx wires multi-session, temporary 0-write mode, emergency gate & all t(...) keys exist in en/ta/hi", () => {
  const src = readFileSync(path.resolve("frontend/src/routes/app/assistant.tsx"), "utf8");
  assert.match(src, /useSessions\(uid\)/);
  assert.match(src, /useMessages\(uid,\s*isTemporary \? null : sessionId\)/);
  assert.match(src, /hydratedSessionRef/);
  assert.match(src, /persistAssistantReplyOnServer/);
  assert.match(src, /deleteAssistantSessionOnServer/);
  assert.match(src, /recordConfirmedActionOnServer/);

  const emergencyIdx = src.indexOf("evaluateEmergencyGate(");
  const createSessionIdx = src.indexOf("createSession(");
  const runAgentIdx = src.indexOf("runAgent(");
  assert.ok(emergencyIdx > 0 && createSessionIdx > emergencyIdx && runAgentIdx > createSessionIdx);

  const enKeys = getLeafKeys(
    JSON.parse(readFileSync(path.resolve("frontend/src/locales/en.json"), "utf8")),
  );
  const taKeys = getLeafKeys(
    JSON.parse(readFileSync(path.resolve("frontend/src/locales/ta.json"), "utf8")),
  );
  const hiKeys = getLeafKeys(
    JSON.parse(readFileSync(path.resolve("frontend/src/locales/hi.json"), "utf8")),
  );
  for (const m of src.matchAll(/\bt\(\s*"([A-Za-z0-9_.-]+)"/g)) {
    const key = m[1];
    assert.ok(enKeys.has(key), `Missing en key "${key}" in assistant.tsx`);
    assert.ok(taKeys.has(key), `Missing ta key "${key}" in assistant.tsx`);
    assert.ok(hiKeys.has(key), `Missing hi key "${key}" in assistant.tsx`);
  }
});
