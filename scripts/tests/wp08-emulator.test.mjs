import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { getAdminApp, verifyIdToken } from "../../backend/firebase-admin.js";
import { registerWp07Routes } from "../../backend/wp07-routes.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const express = require("express");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
assert.ok(AUTH_EMU, "FIREBASE_AUTH_EMULATOR_HOST must be set.");

const WP08_UID = "demo-user-wp08";
const WP08_EMAIL = "demo-user-wp08@example.test";
const WP08_PASS = "Wp08TestPass!123";

async function ensureWp08User() {
  const auth = getAuth(getAdminApp());
  const db = getFirestore(getAdminApp());
  await auth.deleteUser(WP08_UID).catch(() => {});
  await auth.createUser({
    uid: WP08_UID,
    email: WP08_EMAIL,
    password: WP08_PASS,
    displayName: "WP08 Synthetic User",
  });
  await db.doc(`users/${WP08_UID}`).set({ uid: WP08_UID, email: WP08_EMAIL, schemaVersion: 2 });
  await db
    .doc(`users/${WP08_UID}/lifecycleState/main`)
    .set({ dataGeneration: 1, deletionState: "none" });
}

async function signInDemoUser(email = WP08_EMAIL, password = WP08_PASS) {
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

async function startSyncServer({ nowMsFn = () => Date.now() } = {}) {
  const app = express();
  app.use(express.json());
  registerWp07Routes(app, { verifyIdToken, nowMsFn });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("WP-08: backend /api/sync/commit-checkin rejects invalid calendar dates, future dates, unpaired/inverted BP & bad units", async () => {
  const db = getFirestore(getAdminApp());
  assert.equal(getAdminApp().options.projectId, SYNTHETIC_PROJECT_ID);
  await ensureWp08User();

  const srv = await startSyncServer();
  try {
    const token = await signInDemoUser();
    const leaseRes = await fetch(`${srv.baseUrl}/api/sync/session-lease`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(leaseRes.status, 200);
    const { lease } = await leaseRes.json();

    const badPayloads = [
      { day: "2026-02-30", payload: { sleepHours: 7 } },
      {
        day: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        payload: { sleepHours: 7 },
      },
      { day: "2026-12-20", payload: { systolicBP: 120 } },
      { day: "2026-12-20", payload: { systolicBP: 80, diastolicBP: 95 } },
      { day: "2026-12-20", payload: { bloodGlucose: 110, bloodGlucoseUnit: "stones" } },
    ];

    for (let i = 0; i < badPayloads.length; i++) {
      const res = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          operationId: `op_wp08_bad_${i}_1`,
          syncLeaseId: lease.leaseId,
          baseGeneration: lease.dataGeneration,
          day: badPayloads[i].day,
          recordedTimezone: "Asia/Kolkata",
          payload: badPayloads[i].payload,
        }),
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.code, "INVALID_SYNC_REQUEST");
    }

    assert.equal((await db.doc(`users/${WP08_UID}/dailyCheckins/2026-02-30`).get()).exists, false);
  } finally {
    await srv.close();
  }
});

test("WP-08: backdate edit, zero vs excluded vs null clear, and per-field fieldProvenance preservation", async () => {
  const db = getFirestore(getAdminApp());
  const srv = await startSyncServer();
  try {
    const token = await signInDemoUser();
    const leaseRes = await fetch(`${srv.baseUrl}/api/sync/session-lease`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const { lease } = await leaseRes.json();
    const pastDay = "2026-12-10";

    // Seed report-verified provenance on weightKg
    const commit1 = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_wp08_backdate_1",
        syncLeaseId: lease.leaseId,
        baseGeneration: lease.dataGeneration,
        day: pastDay,
        recordedTimezone: "America/New_York",
        payload: {
          weightKg: 72,
          waterGlasses: 5,
          fieldProvenance: {
            weightKg: {
              source: "medical_report",
              verificationStatus: "user_verified",
              updatedAt: "2026-12-10T10:00:00.000Z",
            },
          },
        },
      }),
    });
    assert.equal(commit1.status, 200);

    // Partial update: set sleepHours: 0, exclude weightKg (must keep 72 + medical_report provenance), null-clear waterGlasses
    const commit2 = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_wp08_backdate_2",
        syncLeaseId: lease.leaseId,
        baseGeneration: lease.dataGeneration,
        day: pastDay,
        recordedTimezone: "America/New_York",
        payload: {
          sleepHours: 0,
          waterGlasses: null,
          source: "quick_checkin",
          verificationStatus: "user_verified",
        },
      }),
    });
    assert.equal(commit2.status, 200);

    const checkinSnap = await db.doc(`users/${WP08_UID}/dailyCheckins/${pastDay}`).get();
    const data = checkinSnap.data();
    assert.equal(data.dateCivil, pastDay);
    assert.equal(data.recordedTimezone, "America/New_York");
    assert.equal(data.sleepHours, 0);
    assert.equal(data.weightKg, 72);
    assert.equal("waterGlasses" in data, false);
    assert.equal(data.fieldProvenance.weightKg.source, "medical_report");
    assert.equal(data.fieldProvenance.sleepHours.source, "quick_checkin");
    assert.equal("waterGlasses" in data.fieldProvenance, false);

    assert.equal((await db.doc(`users/${WP08_UID}/healthRecords/${pastDay}_sleep`).get()).data()?.numericValue, 0);
    assert.equal((await db.doc(`users/${WP08_UID}/healthRecords/${pastDay}_water`).get()).exists, false);
    assert.equal((await db.doc(`users/${WP08_UID}/healthRecords/${pastDay}_weight`).get()).data()?.numericValue, 72);

    // WP08-R003: Verify dailyCheckins keys strictly match firestore.rules allowed set (no source/verificationStatus/tags)
    const allowedCheckinKeys = new Set([
      "dateCivil", "date", "recordedTimezone", "revision", "lastOperationId",
      "sleepHours", "waterGlasses", "exerciseMinutes", "exerciseType", "foodQuality",
      "weightKg", "symptoms", "wellbeing", "systolicBP", "diastolicBP",
      "bloodGlucose", "bloodGlucoseUnit", "glucoseContext", "notes",
      "customValues", "fieldProvenance", "schemaVersion", "dataGeneration", "createdAt", "updatedAt",
    ]);
    for (const k of Object.keys(data)) {
      assert.ok(allowedCheckinKeys.has(k), `Unexpected dailyCheckins key: ${k}`);
    }

    // WP08-R003: Clearing the LAST remaining fields removes fieldProvenance completely
    const commitClearAll = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_wp08_backdate_3",
        syncLeaseId: lease.leaseId,
        baseGeneration: lease.dataGeneration,
        day: pastDay,
        recordedTimezone: "America/New_York",
        payload: {
          sleepHours: null,
          weightKg: null,
        },
      }),
    });
    assert.equal(commitClearAll.status, 200);
    const clearedSnap = await db.doc(`users/${WP08_UID}/dailyCheckins/${pastDay}`).get();
    assert.equal("fieldProvenance" in clearedSnap.data(), false);
  } finally {
    await srv.close();
  }
});

test("WP-08 (FR-019): multi-reading occurrenceId creates distinct healthRecords and delete-entity removes all", async () => {
  const db = getFirestore(getAdminApp());
  const srv = await startSyncServer();
  try {
    const token = await signInDemoUser();
    const leaseRes = await fetch(`${srv.baseUrl}/api/sync/session-lease`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const { lease } = await leaseRes.json();
    const day = "2026-12-11";

    for (const [occ, val] of [
      ["morning1", 95],
      ["evening2", 132],
    ]) {
      const res = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          operationId: `op_wp08_multi_${occ}`,
          syncLeaseId: lease.leaseId,
          baseGeneration: lease.dataGeneration,
          day,
          occurrenceId: occ,
          recordedTimezone: "Asia/Kolkata",
          payload: {
            bloodGlucose: val,
            bloodGlucoseUnit: "mg/dL",
            glucoseContext: occ === "morning1" ? "fasting" : "nonfasting",
          },
        }),
      });
      assert.equal(res.status, 200);
    }

    const r1 = await db.doc(`users/${WP08_UID}/healthRecords/${day}_glucose_morning1`).get();
    const r2 = await db.doc(`users/${WP08_UID}/healthRecords/${day}_glucose_evening2`).get();
    assert.equal(r1.exists, true);
    assert.equal(r2.exists, true);
    assert.equal(r1.data().numericValue, 95);
    assert.equal(r1.data().occurrenceId, "morning1");
    assert.equal(r2.data().numericValue, 132);
    assert.equal(r2.data().occurrenceId, "evening2");

    // Seed a medical_report record with matching sourceId == day (must be preserved by delete-entity)
    await db.doc(`users/${WP08_UID}/healthRecords/rep-1_row-0`).set({
      metric: "glucose",
      numericValue: 105,
      sourceType: "medical_report",
      sourceId: day,
      userVerified: true,
      recordedCivilDate: day,
      recordedTimezone: "Asia/Kolkata",
      schemaVersion: 2,
      dataGeneration: 1,
    });

    // Delete entity removes dailyCheckins/{day} AND all daily_checkin healthRecords, preserving medical_report
    const delRes = await fetch(`${srv.baseUrl}/api/sync/delete-entity`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ day, operationId: "op_wp08_del_multi_1" }),
    });
    assert.equal(delRes.status, 200);

    assert.equal((await db.doc(`users/${WP08_UID}/dailyCheckins/${day}`).get()).exists, false);
    assert.equal((await db.doc(`users/${WP08_UID}/healthRecords/${day}_glucose_morning1`).get()).exists, false);
    assert.equal((await db.doc(`users/${WP08_UID}/healthRecords/${day}_glucose_evening2`).get()).exists, false);
    assert.equal((await db.doc(`users/${WP08_UID}/healthRecords/rep-1_row-0`).get()).exists, true);
  } finally {
    await srv.close();
  }
});
