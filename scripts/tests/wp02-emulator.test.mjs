import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { getAdminApp, verifyIdToken } from "../../backend/firebase-admin.js";
import { registerWp02Routes } from "../../backend/wp02-routes.js";
import { registerWp07Routes } from "../../backend/wp07-routes.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const express = require("express");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
assert.ok(AUTH_EMU, "FIREBASE_AUTH_EMULATOR_HOST must be set.");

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

async function startLifecycleServer({ verifyIdTokenOverride = null, failOnStep = null, nowMsFn = () => Date.now() } = {}) {
  const app = express();
  app.use(express.json());
  registerWp02Routes(app, {
    ...(verifyIdTokenOverride ? { verifyIdToken: verifyIdTokenOverride } : {}),
    ...(failOnStep ? { failOnStep } : {}),
    nowMsFn,
  });
  registerWp07Routes(app, { nowMsFn });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("WP-02: stale auth_time ID token rejected with 403 REAUTH_REQUIRED and 0 records deleted", async () => {
  const nowMs = Date.now();
  const db = getFirestore(getAdminApp());
  const auth = getAuth(getAdminApp());
  assert.equal(getAdminApp().options.projectId, SYNTHETIC_PROJECT_ID);

  const wipeUid = "demo-user-wp02-wipe";
  const wipeEmail = "demo-user-wp02-wipe@example.test";
  await auth.deleteUser(wipeUid).catch(() => {});
  await auth.createUser({
    uid: wipeUid,
    email: wipeEmail,
    password: "WipeTestPassword!1",
    displayName: "Wipe Target",
  });
  await db.doc(`users/${wipeUid}`).set({ uid: wipeUid, email: wipeEmail, schemaVersion: 2 });
  await db.doc(`users/${wipeUid}/lifecycleState/main`).set({ dataGeneration: 1, deletionState: "none" });
  await db.doc(`users/${wipeUid}/profile/main`).set({ firstName: "Wipe", lastName: "Target" });
  await db.doc(`users/${wipeUid}/dailyCheckins/2026-12-23`).set({
    dateCivil: "2026-12-23",
    recordedTimezone: "Asia/Kolkata",
    revision: 1,
    schemaVersion: 2,
    dataGeneration: 1,
  });

  const srv = await startLifecycleServer({
    nowMsFn: () => nowMs,
    verifyIdTokenOverride: async (tok) => {
      const decoded = await verifyIdToken(tok);
      return decoded ? { ...decoded, auth_time: Math.floor(nowMs / 1000) - 600 } : null;
    },
  });
  try {
    const token = await signInWithPassword(wipeEmail, "WipeTestPassword!1");
    const res = await fetch(`${srv.baseUrl}/api/account/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.code, "REAUTH_REQUIRED");
    assert.equal((await db.doc(`users/${wipeUid}/dailyCheckins/2026-12-23`).get()).exists, true);
  } finally {
    await srv.close();
  }
});

test("WP-02: wipe-health bumps generation, invalidates prior DEC-034 lease, resumes interrupted wipe, and preserves demo-user-b", async () => {
  const db = getFirestore(getAdminApp());
  const uid = "demo-user-wp02-wipe";

  // Seed nested medicalReports/results, agentSessions/messages, notificationSchedules, notificationJobs, and user-b doc
  await db.doc(`users/${uid}/medicalReports/rep-wp02`).set({ reportTitle: "CBC" });
  await db.doc(`users/${uid}/medicalReports/rep-wp02/results/res-1`).set({ metric: "hb", value: 13.5 });
  await db.doc(`users/${uid}/agentSessions/sess-1`).set({ title: "Chat" });
  await db.doc(`users/${uid}/agentSessions/sess-1/messages/msg-1`).set({ role: "user", text: "hi" });
  await db.doc(`notificationSchedules/${uid}`).set({ hour: 8 });
  await db.doc("notificationJobs/job-wp02-a").set({ uid, status: "pending" });
  await db.doc("users/demo-user-b/dailyCheckins/2026-12-23").set({
    dateCivil: "2026-12-23",
    recordedTimezone: "Asia/Kolkata",
    revision: 1,
    schemaVersion: 2,
    dataGeneration: 1,
  });

  const token = await signInWithPassword("demo-user-wp02-wipe@example.test", "WipeTestPassword!1");

  // 1. Acquire a pre-wipe DEC-034 lease
  let failStep = true;
  const srvFail = await startLifecycleServer({
    failOnStep: (step) => failStep && step === "goals",
  });
  let preWipeLease;
  try {
    const leaseRes = await fetch(`${srvFail.baseUrl}/api/sync/session-lease`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    preWipeLease = (await leaseRes.json()).lease;

    // 2. Interrupted wipe fails at "goals", leaves deletionState: "wiping_health", and blocks DEC-034 commit
    const failWipe = await fetch(`${srvFail.baseUrl}/api/account/wipe-health`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(failWipe.status, 503);
    const failBody = await failWipe.json();
    assert.equal(failBody.code, "WIPE_INCOMPLETE");
    assert.ok(failBody.completedCollections.includes("medicalReports.results"));

    const lcMid = (await db.doc(`users/${uid}/lifecycleState/main`).get()).data();
    assert.equal(lcMid.deletionState, "wiping_health");

    const blockedCommit = await fetch(`${srvFail.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_during_wipe_1",
        syncLeaseId: preWipeLease.leaseId,
        baseGeneration: 1,
        day: "2026-12-22",
        recordedTimezone: "Asia/Kolkata",
        payload: { sleepHours: 7 },
      }),
    });
    assert.equal(blockedCommit.status, 409);

    // 3. Resume wipe cleanly
    failStep = false;
    const resumeWipe = await fetch(`${srvFail.baseUrl}/api/account/wipe-health`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(resumeWipe.status, 200);
    const resumeBody = await resumeWipe.json();
    assert.equal(resumeBody.ok, true);
    assert.equal(resumeBody.dataGeneration, 2);

    // Verify nested & global health records are deleted, while root + profile + user-b remain
    assert.equal((await db.doc(`users/${uid}/medicalReports/rep-wp02/results/res-1`).get()).exists, false);
    assert.equal((await db.doc(`users/${uid}/agentSessions/sess-1/messages/msg-1`).get()).exists, false);
    assert.equal((await db.doc(`notificationSchedules/${uid}`).get()).exists, false);
    assert.equal((await db.doc("notificationJobs/job-wp02-a").get()).exists, false);
    assert.equal((await db.doc(`users/${uid}`).get()).exists, true);
    assert.equal((await db.doc("users/demo-user-b/dailyCheckins/2026-12-23").get()).exists, true);

    // 4. Pre-wipe DEC-034 lease now rejected with 409 STALE_GENERATION
    const replayPreWipe = await fetch(`${srvFail.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_stale_after_wipe",
        syncLeaseId: preWipeLease.leaseId,
        baseGeneration: 1,
        day: "2026-12-22",
        recordedTimezone: "Asia/Kolkata",
        payload: { sleepHours: 7 },
      }),
    });
    assert.equal(replayPreWipe.status, 409);
    assert.equal((await replayPreWipe.json()).code, "STALE_GENERATION");
  } finally {
    await srvFail.close();
  }
});

test("WP-02: full POST /api/account/delete with fresh auth_time deletes all owner data and Auth user while preserving demo-user-b", async () => {
  const db = getFirestore(getAdminApp());
  const auth = getAuth(getAdminApp());
  const delUid = "demo-user-wp02-delete";
  const delEmail = "demo-user-wp02-delete@example.test";
  await auth.deleteUser(delUid).catch(() => {});
  await auth.createUser({
    uid: delUid,
    email: delEmail,
    password: "DeleteMePass!1",
    displayName: "Delete Target",
  });

  const tokStr = "fcm-token-wp02-del";
  const tokHash = createHash("sha256").update(tokStr).digest("hex");
  const sharedTokStr = "fcm-token-shared-owned-by-b";
  const sharedTokHash = createHash("sha256").update(sharedTokStr).digest("hex");
  await db.doc(`users/${delUid}`).set({ uid: delUid, email: delEmail, schemaVersion: 2 });
  await db.doc(`users/${delUid}/lifecycleState/main`).set({ dataGeneration: 1, deletionState: "none" });
  await db.doc(`users/${delUid}/profile/main`).set({ firstName: "Del", lastName: "Target" });
  await db.doc(`users/${delUid}/healthProfile/main`).set({ consents: { aiCheckin: false } });
  await db.doc(`users/${delUid}/deviceTokens/${tokStr}`).set({ token: tokStr });
  await db.doc(`users/${delUid}/deviceTokens/${sharedTokStr}`).set({ token: sharedTokStr });
  await db.doc(`pushTokenOwners/${tokHash}`).set({ uid: delUid });
  await db.doc(`pushTokenOwners/${sharedTokHash}`).set({ uid: "demo-user-b" });
  await db.doc(`otpSessions/otpGen_${delUid}`).set({ generation: 2 });
  await db.doc(`notificationControls/${delUid}`).set({ preferredToken: tokStr });
  await db.doc("supportTickets/ticket-wp02-del").set({ uid: delUid, reason: "test" });

  const srv = await startLifecycleServer();
  try {
    const freshToken = await signInWithPassword(delEmail, "DeleteMePass!1");
    const delRes = await fetch(`${srv.baseUrl}/api/account/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${freshToken}` },
    });
    assert.equal(delRes.status, 200);
    const delBody = await delRes.json();
    assert.equal(delBody.deleted, true);

    assert.equal((await db.doc(`users/${delUid}`).get()).exists, false);
    assert.equal((await db.doc(`users/${delUid}/profile/main`).get()).exists, false);
    assert.equal((await db.doc(`users/${delUid}/healthProfile/main`).get()).exists, false);
    assert.equal((await db.doc(`pushTokenOwners/${tokHash}`).get()).exists, false);
    assert.equal((await db.doc(`pushTokenOwners/${sharedTokHash}`).get()).exists, true);
    assert.equal((await db.doc(`otpSessions/otpGen_${delUid}`).get()).exists, false);
    assert.equal((await db.doc(`notificationControls/${delUid}`).get()).exists, false);
    assert.equal((await db.doc("supportTickets/ticket-wp02-del").get()).exists, false);
    await assert.rejects(() => auth.getUser(delUid));

    // demo-user-b remains completely untouched
    assert.equal((await db.doc("users/demo-user-b").get()).exists, true);
  } finally {
    await srv.close();
  }

  // Retry after Auth user deletion succeeds idempotently (auth/user-not-found)
  const srvRetry = await startLifecycleServer({
    verifyIdTokenOverride: async () => ({
      uid: delUid,
      auth_time: Math.floor(Date.now() / 1000),
    }),
  });
  try {
    const retryRes = await fetch(`${srvRetry.baseUrl}/api/account/delete`, {
      method: "POST",
      headers: { Authorization: "Bearer synthetic-retry-token" },
    });
    assert.equal(retryRes.status, 200);
    assert.equal((await retryRes.json()).deleted, true);
  } finally {
    await srvRetry.close();
  }
});
