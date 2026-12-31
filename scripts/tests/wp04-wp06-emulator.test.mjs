import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { getAdminApp, verifyIdToken } from "../../backend/firebase-admin.js";
import { registerWp04Routes } from "../../backend/wp04-routes.js";
import { registerWp06Routes } from "../../backend/wp06-routes.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const feRequire = createRequire(new URL("../../frontend/package.json", import.meta.url));
const ts = feRequire("typescript");
const express = require("express");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FS_EMU = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(AUTH_EMU, "FIREBASE_AUTH_EMULATOR_HOST must be set.");
assert.ok(FS_EMU, "FIRESTORE_EMULATOR_HOST must be set.");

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

async function signInWithPassword(email, password) {
  const res = await fetch(
    `http://${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`Auth emulator signIn failed: ${JSON.stringify(data)}`);
  return data.idToken;
}

async function firestoreClientGet(docPath, idToken) {
  const res = await fetch(
    `http://${FS_EMU}/v1/projects/${SYNTHETIC_PROJECT_ID}/databases/(default)/documents/${docPath}`,
    { headers: { Authorization: `Bearer ${idToken}` } },
  );
  return { status: res.status, body: await res.json() };
}

async function firestoreClientPatch(docPath, fields, idToken) {
  const res = await fetch(
    `http://${FS_EMU}/v1/projects/${SYNTHETIC_PROJECT_ID}/databases/(default)/documents/${docPath}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ fields }),
    },
  );
  return { status: res.status, body: await res.json() };
}

async function startTestServer() {
  process.env.OTP_HMAC_SECRET = "synthetic-emulator-otp-hmac-secret-minimum-32-chars";
  const deliveredOtps = [];
  const externalFetchCalls = [];

  const app = express();
  app.use(express.json());
  registerWp04Routes(app, {
    otpDeps: {
      deliverEmail: async (to, otp) => {
        deliveredOtps.push({ to, otp });
        return { delivered: true };
      },
    },
    sendEmail: async () => {
      externalFetchCalls.push("sendEmail");
    },
  });
  registerWp06Routes(app);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    deliveredOtps,
    externalFetchCalls,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("WP04-INT-001: getAdminApp initializes in demo-healthguardian-test emulator mode and verifies real Auth token", async () => {
  const adminApp = getAdminApp();
  assert.ok(adminApp, "getAdminApp() must initialize in emulator mode without service-account.json");
  assert.equal(adminApp.options.projectId, SYNTHETIC_PROJECT_ID);

  const token = await signInWithPassword("demo-user-a@example.test", "SyntheticTestPassword!1");
  const decoded = await verifyIdToken(token);
  assert.equal(decoded?.uid, "demo-user-a");
});

test("WP04-INT-002: Express WP-04 routes run end-to-end against real Auth + Firestore Emulators", async () => {
  const srv = await startTestServer();
  try {
    const db = getFirestore(getAdminApp());
    const auth = getAuth(getAdminApp());

    // Create dedicated synthetic user for password reset integration test
    const resetUid = "demo-user-otp-int";
    const resetEmail = "demo-user-otp-int@example.test";
    await auth.deleteUser(resetUid).catch(() => {});
    await auth.createUser({
      uid: resetUid,
      email: resetEmail,
      password: "InitialPassword!1",
      displayName: "OTP Integration",
    });

    // 1. OTP issuance -> Firestore otpSessions -> verify -> password reset in Auth Emulator
    const send1 = await fetch(`${srv.baseUrl}/api/auth/otp/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: resetEmail }),
    });
    assert.equal(send1.status, 200);
    assert.equal(srv.deliveredOtps.length, 1);

    const verify1 = await fetch(`${srv.baseUrl}/api/auth/otp/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: resetEmail, otp: srv.deliveredOtps[0].otp }),
    });
    assert.equal(verify1.status, 200);
    const verifyBody = await verify1.json();
    assert.ok(verifyBody.resetSessionToken);

    const resetRes = await fetch(`${srv.baseUrl}/api/auth/otp/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resetSessionToken: verifyBody.resetSessionToken,
        newPassword: "UpdatedPassword!2",
      }),
    });
    assert.equal(resetRes.status, 200);

    // Confirm password actually updated in Firebase Auth Emulator
    const newToken = await signInWithPassword(resetEmail, "UpdatedPassword!2");
    assert.ok(newToken);

    // 2. Support ticket creation & history with real Auth token + Firestore persistence
    const userAToken = await signInWithPassword("demo-user-a@example.test", "SyntheticTestPassword!1");
    const reqId = `int-req-${Date.now()}`;
    const supCreate = await fetch(`${srv.baseUrl}/api/support/email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userAToken}`,
      },
      body: JSON.stringify({
        type: "data_correction",
        priority: "normal",
        reason: "Emulator integration test",
        message: "Verify Firestore supportTickets persistence.",
        emailForwardingConsent: true,
        requestId: reqId,
      }),
    });
    assert.equal(supCreate.status, 200);
    const supBody = await supCreate.json();
    assert.equal(supBody.emailForwarded, false);
    assert.equal(supBody.forwardingStatus, "forwarding_disabled_inc0");
    assert.equal(srv.externalFetchCalls.length, 0);

    const supList = await fetch(`${srv.baseUrl}/api/support/tickets`, {
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    assert.equal(supList.status, 200);
    const listBody = await supList.json();
    assert.ok(listBody.tickets.some((t) => t.id === supBody.ticketId));

    // 3. AI consent enforcement against real Firestore healthProfile/main
    await db
      .collection("users")
      .doc("demo-user-a")
      .collection("healthProfile")
      .doc("main")
      .set(
        {
          consents: {
            aiCheckin: false,
            remoteOcr: false,
            assistantChat: false,
            voice: false,
            webSearch: false,
            docBackup: false,
          },
          consentRevision: 0,
          schemaVersion: 2,
          dataGeneration: 1,
        },
        { merge: true },
      );

    const aiDenied = await fetch(`${srv.baseUrl}/api/ai/extract-checkin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userAToken}`,
      },
      body: JSON.stringify({ text: "slept 7 hours" }),
    });
    assert.equal(aiDenied.status, 403);
  } finally {
    await srv.close();
  }
});

test("WP06-R001 & WP06-R002: backend bootstrap initializes v2 account & allows owner profile writes under firestore.rules", async () => {
  const srv = await startTestServer();
  try {
    const db = getFirestore(getAdminApp());
    const auth = getAuth(getAdminApp());

    const freshUid = "demo-user-wp06-fresh";
    const freshEmail = "demo-user-wp06-fresh@example.test";
    await auth.deleteUser(freshUid).catch(() => {});
    await auth.createUser({
      uid: freshUid,
      email: freshEmail,
      password: "FreshUserPass!1",
      displayName: "A", // 1-char edge case must normalize to >=2 chars for firestore.rules
    });

    const freshToken = await signInWithPassword(freshEmail, "FreshUserPass!1");
    const bootRes = await fetch(`${srv.baseUrl}/api/account/bootstrap`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${freshToken}`,
      },
      body: JSON.stringify({ displayName: "A", timezone: "Asia/Kolkata" }),
    });
    assert.equal(bootRes.status, 200);
    const bootJson = await bootRes.json();
    assert.equal(bootJson.ok, true);
    assert.equal(bootJson.dataGeneration, 1);

    // Owner can read lifecycleState/main and migrationCheckpoint/main under firestore.rules
    const lcRead = await firestoreClientGet(`users/${freshUid}/lifecycleState/main`, freshToken);
    assert.equal(lcRead.status, 200);
    const cpRead = await firestoreClientGet(`users/${freshUid}/migrationCheckpoint/main`, freshToken);
    assert.equal(cpRead.status, 200);

    // Owner can update profile/main under firestore.rules because lifecycleState/main exists
    const profPatch = await firestoreClientPatch(
      `users/${freshUid}/profile/main`,
      {
        firstName: { stringValue: "Updated" },
        lastName: { stringValue: "Owner" },
        preferredLanguage: { stringValue: "ta" },
        timezone: { stringValue: "Asia/Kolkata" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
      freshToken,
    );
    assert.equal(profPatch.status, 200);

    // Re-running bootstrap preserves existing consents, profile, deletionState, and migrationCheckpoint
    await db
      .collection("users")
      .doc(freshUid)
      .collection("migrationCheckpoint")
      .doc("main")
      .update({ status: "in_progress" });
    await db
      .collection("users")
      .doc(freshUid)
      .collection("healthProfile")
      .doc("main")
      .update({ "consents.assistantChat": true, consentRevision: 1 });

    const bootAgain = await fetch(`${srv.baseUrl}/api/account/bootstrap`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${freshToken}`,
      },
      body: JSON.stringify({ displayName: "Overwrite Attempt" }),
    });
    assert.equal(bootAgain.status, 200);

    const cpAfter = (
      await db.collection("users").doc(freshUid).collection("migrationCheckpoint").doc("main").get()
    ).data();
    assert.equal(cpAfter.status, "in_progress");

    const hpAfter = (
      await db.collection("users").doc(freshUid).collection("healthProfile").doc("main").get()
    ).data();
    assert.equal(hpAfter.consents.assistantChat, true);
    assert.equal(hpAfter.consents.docBackup, false);
    assert.equal(hpAfter.consentRevision, 1);

    const profAfter = (
      await db.collection("users").doc(freshUid).collection("profile").doc("main").get()
    ).data();
    assert.equal(profAfter.firstName, "Updated");
    assert.equal(profAfter.preferredLanguage, "ta");
  } finally {
    await srv.close();
  }
});

test("WP06-R003: exportLegacySnapshot reads seeded Firestore Emulator data and preserves ambiguous records", async () => {
  const db = getFirestore(getAdminApp());
  const legacyUid = "demo-user-a";
  await db.collection("users").doc(legacyUid).collection("dailyCheckins").doc("legacy-untagged-1").set({
    date: "2026-01-01",
    sleepHours: 7,
  });

  const { exportLegacySnapshot, LEGACY_SNAPSHOT_FORMAT } = loadTs(
    "services/firebase/legacySnapshot.ts",
    {
      "@/services/sampleData/sampleProfile": { hasLegacySampleFlag: () => true },
    },
  );

  const singleDocs = {
    userRoot: `users/${legacyUid}`,
    profile: `users/${legacyUid}/profile/main`,
    healthProfile: `users/${legacyUid}/healthProfile/main`,
    lifecycleState: `users/${legacyUid}/lifecycleState/main`,
    migrationCheckpoint: `users/${legacyUid}/migrationCheckpoint/main`,
  };
  const colNames = {
    dailyCheckins: "dailyCheckins",
    healthRecords: "healthRecords",
    medicalReports: "medicalReports",
    goals: "goals",
    riskAssessments: "riskAssessments",
    specialistGuidance: "specialistGuidance",
    notifications: "notifications",
    supportRequests: "supportRequests",
    agentSessions: "agentSessions",
  };

  const res = await exportLegacySnapshot(
    legacyUid,
    {
      async readCollection(_uid, name) {
        if (name in singleDocs) {
          const snap = await db.doc(singleDocs[name]).get();
          return snap.exists ? [{ id: snap.id, ...snap.data() }] : [];
        }
        const snap = await db.collection("users").doc(legacyUid).collection(colNames[name]).get();
        return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      },
    },
    { nowIso: "2026-12-22T00:00:00.000Z" },
  );

  assert.equal(res.ok, true);
  assert.equal(res.complete, true);
  assert.equal(res.snapshot.format, LEGACY_SNAPSHOT_FORMAT);
  assert.equal(res.snapshot.ambiguousSampleRecords.legacySampleFlagPresent, true);
  assert.ok(res.snapshot.ambiguousSampleRecords.flaggedRecordIds.includes("legacy-untagged-1"));
  assert.equal(res.snapshot.ambiguousSampleRecords.disposition, "preserved_for_user_review");

  // Confirm untagged record was not mutated or deleted
  const afterDoc = await db
    .collection("users")
    .doc(legacyUid)
    .collection("dailyCheckins")
    .doc("legacy-untagged-1")
    .get();
  assert.equal(afterDoc.exists, true);
});
