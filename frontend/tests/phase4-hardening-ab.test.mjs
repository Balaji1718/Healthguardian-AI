import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { registerWp02Routes } from "../../backend/wp02-routes.js";
import { registerWp04Routes } from "../../backend/wp04-routes.js";
import { evaluateReleaseGates } from "../../scripts/check-release-gates.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const frontendRequire = createRequire(new URL("../../frontend/package.json", import.meta.url));
const backendRequire = createRequire(new URL("../../backend/package.json", import.meta.url));
const express = backendRequire("express");

function transpileFrontendModule(relPath, stubs = {}) {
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

test("WP06-OBS-001: getSpecialistGuidance makes 0 listCheckins calls when CLINICAL_REVIEW_APPROVED is false", async () => {
  let listCheckinsCalled = false;
  const toolsMod = transpileFrontendModule("frontend/src/features/agent/tools.ts", {
    "@/services/notifications/notifications": { pushNotification: async () => {} },
    "@/core/constants/health": { ALGORITHM_VERSION: "hg-rules-1.1.0", CLINICAL_REVIEW_APPROVED: false },
    "@/core/validation/schemas": { todayCivilInTimezone: () => "2026-12-31" },
    "@/features/healthRisk/engine": {
      buildAssessments: () => [],
      calculateAdaptiveEvidence: () => [],
      calculatePersonalBaseline: () => ({}),
      calculateHealthScore: () => ({ score: 0 }),
      detectPatterns: () => [],
      suggestSpecialty: () => null,
    },
    "@/core/adaptive/context": { buildHealthContext: () => ({}) },
    "@/services/firebase/repositories": {
      checkinIdForDate: () => "2026-12-31",
      createGoal: async () => {},
      createNotification: async () => {},
      createSupportRequest: async () => {},
      getHealthProfile: async () => null,
      getProfile: async () => null,
      getReport: async () => null,
      listCheckins: async () => {
        listCheckinsCalled = true;
        return [];
      },
      listGoals: async () => [],
      listHealthRecords: async () => [],
      listNotifications: async () => [],
      listResults: async () => [],
      listTrackerDefinitions: async () => [],
      listVerifiedResults: async () => [],
      listAllVerifiedResults: async () => [],
      toDate: (d) => new Date(d),
    },
  });

  const guidanceTool = toolsMod.TOOLS.find((t) => t.name === "getSpecialistGuidance");
  assert.ok(guidanceTool);
  const res = await guidanceTool.run({ uid: "demo-user" }, {});
  assert.equal(listCheckinsCalled, false);
  assert.equal(res.ok, true);
  assert.equal(res.data.disabledBySafetyGate, true);
  assert.equal(res.data.gate, "OAD-005");
});

test("WP02-OBS-001: local cleanup helpers return structured ok/error and settings.tsx checks r.value?.ok === false", () => {
  const docsSrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/services/localStorage/documents.ts"),
    "utf8",
  );
  assert.match(docsSrc, /deleteAllLocalDocuments[\s\S]*Promise<\{ ok: boolean; error\?: string \}>/);
  assert.match(docsSrc, /cacheClear[\s\S]*Promise<\{ ok: boolean; error\?: string \}>/);

  const folderSrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/services/localStorage/folderAccess.ts"),
    "utf8",
  );
  assert.match(folderSrc, /removeFolderHandle[\s\S]*Promise<\{ ok: boolean; error\?: string \}>/);

  const settingsSrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/routes/app/settings.tsx"),
    "utf8",
  );
  assert.match(settingsSrc, /r\.value\?\.ok === false/);
});

test("WP02-OBS-002: POST /api/account/delete rejects future-skewed auth_time (> now + 60s) with 403 REAUTH_REQUIRED", async () => {
  const app = express();
  app.use(express.json());
  const nowMs = 1_767_200_000_000;
  const nowSec = Math.floor(nowMs / 1000);
  registerWp02Routes(app, {
    nowMsFn: () => nowMs,
    verifyIdToken: async () => ({ uid: "demo-user-skew", auth_time: nowSec + 120 }),
    getDb: () => ({}),
    getAuthAdmin: () => ({}),
  });
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/account/delete`, {
      method: "POST",
      headers: { Authorization: "Bearer fake-token", "Content-Type": "application/json" },
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.code, "REAUTH_REQUIRED");
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("OAD-003: support email forwarding fails closed by default and sends only non-PHI metadata when enabled in test", async () => {
  const fakeTicketRef = { id: "demo_req_12345678", update: async () => {} };
  const fakeDb = {
    collection: () => ({ doc: () => fakeTicketRef }),
    runTransaction: async (fn) =>
      fn({
        get: async () => ({ exists: false, data: () => ({}) }),
        set: () => {},
      }),
  };

  // Default disabled
  const appDefault = express();
  appDefault.use(express.json());
  let calledDefault = false;
  registerWp04Routes(appDefault, {
    verifyIdToken: async () => ({ uid: "demo" }),
    getDb: () => fakeDb,
    sendSupportEmailFn: async () => {
      calledDefault = true;
      return { ok: true };
    },
  });
  const srv1 = http.createServer(appDefault);
  await new Promise((r) => srv1.listen(0, "127.0.0.1", r));
  try {
    const r1 = await fetch(`http://127.0.0.1:${srv1.address().port}/api/support/email`, {
      method: "POST",
      headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "question",
        priority: "normal",
        reason: "Need help",
        message: "My glucose is 120",
        emailForwardingConsent: true,
        requestId: "req_12345678",
      }),
    });
    assert.equal(r1.status, 200);
    const b1 = await r1.json();
    assert.equal(b1.emailForwarded, false);
    assert.equal(b1.forwardingDisabledByGate, "OAD-003");
    assert.equal(calledDefault, false);
  } finally {
    await new Promise((r) => srv1.close(r));
  }

  // Opt-in enabled with mocked transport: forwards ONLY non-PHI metadata
  const appEnabled = express();
  appEnabled.use(express.json());
  let forwardedPayload = null;
  registerWp04Routes(appEnabled, {
    verifyIdToken: async () => ({ uid: "demo" }),
    getDb: () => fakeDb,
    supportEmailForwardingEnabled: true,
    sendSupportEmailFn: async (meta) => {
      forwardedPayload = meta;
      return { ok: true };
    },
  });
  const srv2 = http.createServer(appEnabled);
  await new Promise((r) => srv2.listen(0, "127.0.0.1", r));
  try {
    const r2 = await fetch(`http://127.0.0.1:${srv2.address().port}/api/support/email`, {
      method: "POST",
      headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "question",
        priority: "normal",
        reason: "Private reason text",
        message: "My glucose is 120",
        emailForwardingConsent: true,
        requestId: "req_12345678",
      }),
    });
    assert.equal(r2.status, 200);
    const b2 = await r2.json();
    assert.equal(b2.emailForwarded, true);
    assert.deepEqual(Object.keys(forwardedPayload).sort(), [
      "category",
      "createdAt",
      "priority",
      "ticketId",
    ]);
  } finally {
    await new Promise((r) => srv2.close(r));
  }
});

test("Release-gate checker reports open external gates accurately", () => {
  const report = evaluateReleaseGates({});
  assert.equal(report.ok, false);
  assert.ok(report.openCount >= 6);
  const oad004 = report.gates.find((g) => g.id === "OAD-004");
  const oad005 = report.gates.find((g) => g.id === "OAD-005");
  assert.equal(oad004?.readyForProd, false);
  assert.equal(oad005?.readyForProd, false);
});
