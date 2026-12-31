import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { getAdminApp, verifyIdToken } from "../../backend/firebase-admin.js";
import { registerWp02Routes } from "../../backend/wp02-routes.js";
import { registerWp07Routes } from "../../backend/wp07-routes.js";
import { registerWp11Routes } from "../../backend/wp11-routes.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const express = require("express");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT_ID = SYNTHETIC_PROJECT_ID;
const FIRESTORE_EMU = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
assert.ok(FIRESTORE_EMU && AUTH_EMU, "Auth and Firestore emulator hosts must be set.");

const WP11_UID = "demo-user-wp11";
const WP11_EMAIL = "demo-user-wp11@example.test";
const WP11_PASS = "Wp11TestPass!123";

async function ensureWp11User() {
  const auth = getAuth(getAdminApp());
  const db = getFirestore(getAdminApp());
  await auth.deleteUser(WP11_UID).catch(() => {});
  await auth.createUser({
    uid: WP11_UID,
    email: WP11_EMAIL,
    password: WP11_PASS,
    displayName: "WP11 Routine User",
  });
  await db.doc(`users/${WP11_UID}`).set({ uid: WP11_UID, email: WP11_EMAIL, schemaVersion: 2 });
  await db.doc(`users/${WP11_UID}/profile/main`).set({ timezone: "Asia/Kolkata" });
  await db
    .doc(`users/${WP11_UID}/lifecycleState/main`)
    .set({ dataGeneration: 1, deletionState: "none" });
}

async function signInWp11User() {
  const res = await fetch(
    `http://${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: WP11_EMAIL, password: WP11_PASS, returnSecureToken: true }),
    },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`Auth emulator signIn failed: ${JSON.stringify(data)}`);
  return data.idToken;
}

function docUrl(relPath) {
  return `http://${FIRESTORE_EMU}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${relPath}`;
}

async function startWp11Server({ nowMsFn = () => Date.UTC(2026, 11, 20, 12, 0, 0) } = {}) {
  const app = express();
  app.use(express.json());
  registerWp02Routes(app, { verifyIdToken, nowMsFn });
  registerWp07Routes(app, { verifyIdToken, nowMsFn });
  registerWp11Routes(app, { verifyIdToken, nowMsFn });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("WP-11: firestore.rules locks progressValue/lastEvaluatedAt/scheduleVersions/deletes and allows schedule v2", async () => {
  await ensureWp11User();
  const token = await signInWp11User();

  // 1. Create goals/g1 (currentVersion: 1, progressValue: 0, no lastEvaluatedAt) + scheduleVersions/1 + periodLogs/2026-12
  const gRes = await fetch(docUrl(`users/${WP11_UID}/goals?documentId=g1`), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      fields: {
        title: { stringValue: "Monthly Walk" },
        goalType: { stringValue: "exercise" },
        targetKind: { stringValue: "duration" },
        currentVersion: { integerValue: "1" },
        startDate: { stringValue: "2026-12-01" },
        status: { stringValue: "active" },
        progressValue: { integerValue: "0" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
    }),
  });
  assert.equal(gRes.status, 200);

  const v1Res = await fetch(docUrl(`users/${WP11_UID}/goals/g1/scheduleVersions?documentId=1`), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      fields: {
        version: { integerValue: "1" },
        effectiveFrom: { stringValue: "2026-12-01" },
        frequency: { stringValue: "monthly" },
        targetValue: { integerValue: "60" },
        unit: { stringValue: "min" },
        comparator: { stringValue: "at_least" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
    }),
  });
  assert.equal(v1Res.status, 200);

  const pRes = await fetch(docUrl(`users/${WP11_UID}/goals/g1/periodLogs?documentId=2026-12`), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      fields: {
        monthKey: { stringValue: "2026-12" },
        entries: {
          mapValue: {
            fields: {
              "2026-12-05": {
                mapValue: { fields: { state: { stringValue: "skipped" } } },
              },
            },
          },
        },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
    }),
  });
  assert.equal(pRes.status, 200);

  // 2. Client mutating progressValue or lastEvaluatedAt -> DENIED (403)
  const tamperProgress = await fetch(
    `${docUrl(`users/${WP11_UID}/goals/g1`)}?updateMask.fieldPaths=progressValue`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ fields: { progressValue: { integerValue: "999" } } }),
    },
  );
  assert.equal(tamperProgress.status, 403);

  const tamperEval = await fetch(
    `${docUrl(`users/${WP11_UID}/goals/g1`)}?updateMask.fieldPaths=lastEvaluatedAt`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ fields: { lastEvaluatedAt: { stringValue: "2026-12-20T00:00:00Z" } } }),
    },
  );
  assert.equal(tamperEval.status, 403);

  // 3. Client deleting goals/g1, periodLogs/2026-12, or updating/deleting scheduleVersions/1 -> DENIED (403)
  assert.equal(
    (await fetch(docUrl(`users/${WP11_UID}/goals/g1`), {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    })).status,
    403,
  );
  assert.equal(
    (await fetch(docUrl(`users/${WP11_UID}/goals/g1/periodLogs/2026-12`), {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    })).status,
    403,
  );
  assert.equal(
    (await fetch(docUrl(`users/${WP11_UID}/goals/g1/scheduleVersions/1`), {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    })).status,
    403,
  );
  assert.equal(
    (await fetch(
      `${docUrl(`users/${WP11_UID}/goals/g1/scheduleVersions/1`)}?updateMask.fieldPaths=targetValue`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ fields: { targetValue: { integerValue: "10" } } }),
      },
    )).status,
    403,
  );

  // 4. Creating scheduleVersions/2 and updating currentVersion: 2 -> SUCCEEDS (200)
  const v2Res = await fetch(docUrl(`users/${WP11_UID}/goals/g1/scheduleVersions?documentId=2`), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      fields: {
        version: { integerValue: "2" },
        effectiveFrom: { stringValue: "2026-12-25" },
        frequency: { stringValue: "monthly" },
        targetValue: { integerValue: "90" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
    }),
  });
  assert.equal(v2Res.status, 200);

  const bumpRes = await fetch(
    `${docUrl(`users/${WP11_UID}/goals/g1`)}?updateMask.fieldPaths=currentVersion`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ fields: { currentVersion: { integerValue: "2" } } }),
    },
  );
  assert.equal(bumpRes.status, 200);
});

test("WP-11: POST /api/goals/evaluate completes & reopens goals on null clear, and wipe-health deletes nested subcollections", async () => {
  await ensureWp11User();
  const db = getFirestore(getAdminApp());
  const srv = await startWp11Server();
  try {
    const token = await signInWp11User();
    const leaseRes = await fetch(`${srv.baseUrl}/api/sync/session-lease`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const { lease } = await leaseRes.json();

    // Seed goal g_monthly (monthly 60 min) + scheduleVersions/1 + periodLogs/2026-12
    await db.doc(`users/${WP11_UID}/goals/g_monthly`).set({
      title: "Monthly Walk",
      goalType: "exercise",
      targetKind: "duration",
      currentVersion: 1,
      startDate: "2026-12-01",
      status: "active",
      progressValue: 0,
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${WP11_UID}/goals/g_monthly/scheduleVersions/1`).set({
      version: 1,
      effectiveFrom: "2026-12-01",
      frequency: "monthly",
      targetValue: 60,
      comparator: "at_least",
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${WP11_UID}/goals/g_monthly/periodLogs/2026-12`).set({
      monthKey: "2026-12",
      entries: {},
      schemaVersion: 2,
      dataGeneration: 1,
    });

    // Commit two check-ins (40m + 25m = 65m >= 60m)
    for (const [idx, day, mins] of [
      [1, "2026-12-10", 40],
      [2, "2026-12-18", 25],
    ]) {
      const cRes = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          operationId: `op_wp11_ex_${idx}`,
          syncLeaseId: lease.leaseId,
          baseGeneration: lease.dataGeneration,
          day,
          recordedTimezone: "Asia/Kolkata",
          payload: { exerciseMinutes: mins },
        }),
      });
      assert.equal(cRes.status, 200);
    }

    const eval1 = await fetch(`${srv.baseUrl}/api/goals/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ todayCivil: "2026-12-20" }),
    });
    assert.equal(eval1.status, 200);
    const g1After = (await db.doc(`users/${WP11_UID}/goals/g_monthly`).get()).data();
    assert.equal(g1After.progressValue, 65);
    assert.equal(g1After.status, "completed");
    assert.ok(g1After.lastEvaluatedAt);

    // Null-clear 2026-12-10 (40m) -> remaining 25m < 60m -> goal MUST reopen to active
    const clearRes = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_wp11_ex_clear",
        syncLeaseId: lease.leaseId,
        baseGeneration: lease.dataGeneration,
        day: "2026-12-10",
        recordedTimezone: "Asia/Kolkata",
        payload: { exerciseMinutes: null },
      }),
    });
    assert.equal(clearRes.status, 200);

    const eval2 = await fetch(`${srv.baseUrl}/api/goals/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ todayCivil: "2026-12-20" }),
    });
    assert.equal(eval2.status, 200);
    const g1Reopened = (await db.doc(`users/${WP11_UID}/goals/g_monthly`).get()).data();
    assert.equal(g1Reopened.progressValue, 25);
    assert.equal(g1Reopened.status, "active");

    // wipe-health deletes goals + nested scheduleVersions & periodLogs with zero orphans
    const wipeRes = await fetch(`${srv.baseUrl}/api/account/wipe-health`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(wipeRes.status, 200);
    assert.equal((await db.doc(`users/${WP11_UID}/goals/g_monthly`).get()).exists, false);
    assert.equal(
      (await db.doc(`users/${WP11_UID}/goals/g_monthly/scheduleVersions/1`).get()).exists,
      false,
    );
    assert.equal(
      (await db.doc(`users/${WP11_UID}/goals/g_monthly/periodLogs/2026-12`).get()).exists,
      false,
    );

    // WP11-R002: Unauthenticated POST /api/goals/evaluate -> 401 UNAUTHENTICATED
    const unauthRes = await fetch(`${srv.baseUrl}/api/goals/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ todayCivil: "2026-12-20" }),
    });
    assert.equal(unauthRes.status, 401);
    const unauthBody = await unauthRes.json();
    assert.equal(unauthBody.code, "UNAUTHENTICATED");

    // WP11-R002: Uninitialized lifecycleState -> 409 LIFECYCLE_UNINITIALIZED
    await db.doc(`users/${WP11_UID}/lifecycleState/main`).delete();
    const uninitRes = await fetch(`${srv.baseUrl}/api/goals/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ todayCivil: "2026-12-20" }),
    });
    assert.equal(uninitRes.status, 409);
    const uninitBody = await uninitRes.json();
    assert.equal(uninitBody.code, "LIFECYCLE_UNINITIALIZED");
  } finally {
    await srv.close();
  }
});
