import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { getAdminApp } from "../../backend/firebase-admin.js";
import { drainNotifications } from "../../backend/notification-jobs.js";
import { registerWp02Routes } from "../../backend/wp02-routes.js";
import { registerWp17Routes } from "../../backend/wp17-routes.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const express = require("express");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT_ID = SYNTHETIC_PROJECT_ID;
const FIRESTORE_EMU = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
assert.ok(FIRESTORE_EMU && AUTH_EMU, "Auth and Firestore emulator hosts must be set.");

const WP17_UID = "demo-user-wp17";
const WP17_EMAIL = "demo-user-wp17@example.test";
const WP17_B_UID = "demo-user-wp17-b";
const WP17_B_EMAIL = "demo-user-wp17-b@example.test";
const PASS = "Wp17TestPass!123";

async function ensureWp17Users() {
  const auth = getAuth(getAdminApp());
  const db = getFirestore(getAdminApp());
  for (const [uid, email] of [
    [WP17_UID, WP17_EMAIL],
    [WP17_B_UID, WP17_B_EMAIL],
  ]) {
    await auth.deleteUser(uid).catch(() => {});
    await auth.createUser({ uid, email, password: PASS, displayName: uid });
    await db.doc(`users/${uid}`).set({ uid, email, schemaVersion: 2 });
    await db.doc(`users/${uid}/lifecycleState/main`).set({
      dataGeneration: 1,
      deletionState: "none",
    });
  }
}

async function signIn(email) {
  const res = await fetch(
    `http://${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: PASS, returnSecureToken: true }),
    },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`Auth emulator signIn failed: ${JSON.stringify(data)}`);
  return data.idToken;
}

async function fsRest(method, docPath, idToken, body = null) {
  const url = `http://${FIRESTORE_EMU}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${docPath}`;
  const res = await fetch(url, {
    method,
    headers: {
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

async function startWp17Server(nowMsRef) {
  const app = express();
  app.use(express.json());
  registerWp17Routes(app, { nowMsFn: () => nowMsRef.value });
  registerWp02Routes(app);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test("WP-17 Emulator: rules, controls, quiet-hours deferral, token ownership & account delete cleanup", async () => {
  await ensureWp17Users();
  const tokenA = await signIn(WP17_EMAIL);
  const tokenB = await signIn(WP17_B_EMAIL);
  const db = getFirestore(getAdminApp());
  // Fixed 2026-12-27 23:30 IST (18:00 UTC)
  const nowMsRef = { value: Date.parse("2026-12-27T18:00:00.000Z") };
  const { server, baseUrl } = await startWp17Server(nowMsRef);

  try {
    // 1. firestore.rules: owner can create/update notification v2, direct DELETE denied (403)
    const createNotif = await fsRest("PATCH", `users/${WP17_UID}/notifications/n_wp17_1`, tokenA, {
      fields: {
        type: { stringValue: "reminder" },
        category: { stringValue: "checkin" },
        title: { stringValue: "HealthGuardian Reminder" },
        message: { stringValue: "Open HealthGuardian." },
        priority: { stringValue: "low" },
        status: { stringValue: "delivered" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
    });
    assert.equal(createNotif.status, 200);

    const updateDismiss = await fsRest("PATCH", `users/${WP17_UID}/notifications/n_wp17_1`, tokenA, {
      fields: {
        type: { stringValue: "reminder" },
        category: { stringValue: "checkin" },
        title: { stringValue: "HealthGuardian Reminder" },
        message: { stringValue: "Open HealthGuardian." },
        priority: { stringValue: "low" },
        status: { stringValue: "dismissed" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
    });
    assert.equal(updateDismiss.status, 200);

    const delNotif = await fsRest("DELETE", `users/${WP17_UID}/notifications/n_wp17_1`, tokenA);
    assert.equal(delNotif.status, 403);

    const delToken = await fsRest("DELETE", `users/${WP17_UID}/deviceTokens/some_hash`, tokenA);
    assert.equal(delToken.status, 403);

    for (const lockedPath of [
      `notificationControls/${WP17_UID}`,
      `notificationSchedules/${WP17_UID}`,
      `notificationJobs/job_1`,
      `pushTokenOwners/hash_1`,
    ]) {
      const r = await fsRest("GET", lockedPath, tokenA);
      assert.equal(r.status, 403);
    }

    // 2. Unauth (401) & invalid controls (400) & uninitialized lifecycle (409)
    const unauthCtrl = await fetch(`${baseUrl}/api/notifications/controls`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(unauthCtrl.status, 401);

    const badCtrl = await fetch(`${baseUrl}/api/notifications/controls`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        enabled: true,
        pushEnabled: true,
        quietHoursEnabled: true,
        quietStart: "99:99",
        quietEnd: "07:00",
        timezone: "Asia/Kolkata",
        dailyReminderTime: "20:00",
        maxPerDay: 99,
      }),
    });
    assert.equal(badCtrl.status, 400);

    await db.doc(`users/${WP17_UID}/lifecycleState/main`).delete();
    const noLcCtrl = await fetch(`${baseUrl}/api/notifications/controls`, {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(noLcCtrl.status, 409);
    await db.doc(`users/${WP17_UID}/lifecycleState/main`).set({
      dataGeneration: 1,
      deletionState: "none",
    });

    // 3. Save valid controls with wrap-around quiet hours 22:00-07:00 IST
    const putCtrl = await fetch(`${baseUrl}/api/notifications/controls`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        enabled: true,
        pushEnabled: true,
        quietHoursEnabled: true,
        quietStart: "22:00",
        quietEnd: "07:00",
        timezone: "Asia/Kolkata",
        dailyReminderTime: "20:00",
        maxPerDay: 5,
      }),
    });
    assert.equal(putCtrl.status, 200);

    // 4. Schedule inside quiet hours (23:30 IST) -> deferred to 07:00 IST next day + generic payload
    const schedRes = await fetch(`${baseUrl}/api/notifications/schedule`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ category: "checkin", language: "en" }),
    });
    assert.equal(schedRes.status, 200);
    const schedBody = await schedRes.json();
    assert.equal(schedBody.deferredByQuietHours, true);
    assert.equal(new Date(schedBody.dueAtMs).toISOString(), "2026-12-28T01:30:00.000Z");
    assert.equal(schedBody.payload.title, "HealthGuardian Reminder");

    // 4b. WP17-R001: drainNotifications during quiet hours (23:30 IST) extends expiresAt & skips push
    let pushCalls = 0;
    const mockSendPush = async () => {
      pushCalls += 1;
      return { delivered: true };
    };
    await db.collection("notificationJobs").doc(schedBody.jobId).update({
      dueAt: new Date(nowMsRef.value),
      expiresAt: new Date(nowMsRef.value + 3_600_000),
    });
    await drainNotifications({ nowMsFn: () => nowMsRef.value, sendUserPushFn: mockSendPush });
    assert.equal(pushCalls, 0);
    const deferredJob = (await db.collection("notificationJobs").doc(schedBody.jobId).get()).data();
    assert.equal(deferredJob.dueAt.toDate().toISOString(), "2026-12-28T01:30:00.000Z");
    assert.equal(deferredJob.expiresAt.toDate().toISOString(), "2026-12-28T02:30:00.000Z");

    // 4c. WP17-R001: after quiet hours (07:05 IST) with pushEnabled=false -> in-app delivered, 0 pushes, no pushStatus, rules allow PATCH read
    await db.collection("notificationControls").doc(WP17_UID).update({ pushEnabled: false });
    const afterQuietMs = Date.parse("2026-12-28T01:35:00.000Z");
    await drainNotifications({ nowMsFn: () => afterQuietMs, sendUserPushFn: mockSendPush });
    assert.equal(pushCalls, 0);
    const inboxSnap = await db.doc(`users/${WP17_UID}/notifications/${schedBody.jobId}`).get();
    assert.equal(inboxSnap.data()?.status, "delivered");
    assert.equal("pushStatus" in (inboxSnap.data() || {}), false);

    const markReadRes = await fsRest(
      "PATCH",
      `users/${WP17_UID}/notifications/${schedBody.jobId}`,
      tokenA,
      {
        fields: {
          type: { stringValue: inboxSnap.data().type },
          category: { stringValue: inboxSnap.data().category },
          title: { stringValue: inboxSnap.data().title },
          message: { stringValue: inboxSnap.data().message },
          priority: { stringValue: inboxSnap.data().priority },
          status: { stringValue: "read" },
          schemaVersion: { integerValue: "2" },
          dataGeneration: { integerValue: "1" },
        },
      },
    );
    assert.equal(markReadRes.status, 200);

    // 5. Token ownership handoff (A -> B on shared device, including '/' token) & cross-user revoke denial
    const slashToken = "tok/with/slash/synthetic-001";
    const regSlash = await fetch(`${baseUrl}/api/notifications/tokens/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ token: slashToken, origin: "http://127.0.0.1" }),
    });
    assert.equal(regSlash.status, 200);
    const sharedPushToken = "synthetic-fcm-token-wp17-shared-device-001";
    const tokenHash = createHash("sha256").update(sharedPushToken).digest("hex");

    const regA = await fetch(`${baseUrl}/api/notifications/tokens/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ token: sharedPushToken, origin: "http://127.0.0.1" }),
    });
    assert.equal(regA.status, 200);

    // User B signs in on same browser and registers same token -> ownership transfers to B
    const regB = await fetch(`${baseUrl}/api/notifications/tokens/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ token: sharedPushToken, origin: "http://127.0.0.1" }),
    });
    assert.equal(regB.status, 200);

    const ownerAfterB = await db.collection("pushTokenOwners").doc(tokenHash).get();
    assert.equal(ownerAfterB.data()?.uid, WP17_B_UID);
    const oldTokenOnA = await db.doc(`users/${WP17_UID}/deviceTokens/${tokenHash}`).get();
    assert.equal(oldTokenOnA.exists, false);

    // User A cannot revoke User B's token (403)
    const crossRevoke = await fetch(`${baseUrl}/api/notifications/tokens/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ token: sharedPushToken }),
    });
    assert.equal(crossRevoke.status, 403);

    // User B revokes cleanly
    const revokeB = await fetch(`${baseUrl}/api/notifications/tokens/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ token: sharedPushToken }),
    });
    assert.equal(revokeB.status, 200);
    assert.equal((await db.collection("pushTokenOwners").doc(tokenHash).get()).data()?.revoked, true);

    // 6. Account deletion on A cleans up notificationControls, notificationSchedules, notificationJobs & pushTokenOwners, leaving B untouched
    const ownTokenA = "synthetic-fcm-token-wp17-user-a-own";
    await fetch(`${baseUrl}/api/notifications/tokens/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ token: ownTokenA, origin: "http://127.0.0.1" }),
    });
    const ownHashA = createHash("sha256").update(ownTokenA).digest("hex");

    // Refresh signIn for fresh auth_time before /api/account/delete
    const freshTokenA = await signIn(WP17_EMAIL);
    const delAcctRes = await fetch(`${baseUrl}/api/account/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${freshTokenA}` },
      body: JSON.stringify({ confirmation: "DELETE" }),
    });
    assert.equal(delAcctRes.status, 200);

    assert.equal((await db.collection("notificationControls").doc(WP17_UID).get()).exists, false);
    assert.equal((await db.collection("notificationSchedules").doc(WP17_UID).get()).exists, false);
    assert.equal(
      (await db.collection("notificationJobs").where("uid", "==", WP17_UID).get()).empty,
      true,
    );
    assert.equal((await db.collection("pushTokenOwners").doc(ownHashA).get()).exists, false);
    assert.equal((await db.collection("pushTokenOwners").doc(tokenHash).get()).exists, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
