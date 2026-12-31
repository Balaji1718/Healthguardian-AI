import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { getAdminApp } from "../../backend/firebase-admin.js";
import { registerWp07Routes } from "../../backend/wp07-routes.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const express = require("express");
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

async function startSyncServer(nowMsFn = () => Date.now()) {
  const app = express();
  app.use(express.json());
  registerWp07Routes(app, { nowMsFn });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("WP-07 (DEC-034): session-lease, atomic checkin+healthRecords+receipt, and idempotent replay (TC-SYNC-08)", async () => {
  let clockMs = Date.now();
  const srv = await startSyncServer(() => clockMs);
  try {
    const db = getFirestore(getAdminApp());
    assert.equal(getAdminApp().options.projectId, SYNTHETIC_PROJECT_ID);

    const token = await signInWithPassword("demo-user-a@example.test", "SyntheticTestPassword!1");

    // 1. Acquire server-issued sync lease
    const leaseRes = await fetch(`${srv.baseUrl}/api/sync/session-lease`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(leaseRes.status, 200);
    const { lease } = await leaseRes.json();
    assert.ok(lease.leaseId);
    assert.equal(lease.dataGeneration, 1);

    // 2. Commit op1 atomically (dailyCheckins + healthRecords + operationReceipts)
    const op1 = "op_wp07_day1_0001";
    const commit1 = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: op1,
        syncLeaseId: lease.leaseId,
        baseGeneration: 1,
        day: "2026-12-20",
        recordedTimezone: "Asia/Kolkata",
        payload: { sleepHours: 7.5, waterGlasses: 6 },
      }),
    });
    assert.equal(commit1.status, 200);
    const c1Body = await commit1.json();
    assert.equal(c1Body.status, "confirmed");
    assert.equal(c1Body.idempotent, false);

    const checkinSnap = await db.doc("users/demo-user-a/dailyCheckins/2026-12-20").get();
    assert.equal(checkinSnap.exists, true);
    assert.equal(checkinSnap.data().revision, 1);
    assert.equal(checkinSnap.data().lastOperationId, op1);

    const sleepRec = await db.doc("users/demo-user-a/healthRecords/2026-12-20_sleep").get();
    assert.equal(sleepRec.exists, true);
    assert.equal(sleepRec.data().numericValue, 7.5);

    // 3. Intervening write op2 updates lastOperationId -> op2 (TC-SYNC-08)
    clockMs += 1000;
    const op2 = "op_wp07_day1_0002";
    const commit2 = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: op2,
        syncLeaseId: lease.leaseId,
        baseGeneration: 1,
        day: "2026-12-20",
        recordedTimezone: "Asia/Kolkata",
        payload: { waterGlasses: 8 },
      }),
    });
    assert.equal(commit2.status, 200);
    const afterOp2 = (await db.doc("users/demo-user-a/dailyCheckins/2026-12-20").get()).data();
    assert.equal(afterOp2.revision, 2);
    assert.equal(afterOp2.lastOperationId, op2);

    // 4. Replay op1 after op2 -> operationReceipts/{op1} returns idempotent confirmed with 0 overwrites
    const replayOp1 = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: op1,
        syncLeaseId: lease.leaseId,
        baseGeneration: 1,
        day: "2026-12-20",
        recordedTimezone: "Asia/Kolkata",
        payload: { sleepHours: 7.5, waterGlasses: 6 },
      }),
    });
    assert.equal(replayOp1.status, 200);
    const replayBody = await replayOp1.json();
    assert.equal(replayBody.idempotent, true);
    assert.equal(replayBody.status, "confirmed");
    const afterReplay = (await db.doc("users/demo-user-a/dailyCheckins/2026-12-20").get()).data();
    assert.equal(afterReplay.waterGlasses, 8);
    assert.equal(afterReplay.revision, 2);
  } finally {
    await srv.close();
  }
});

test("WP-07 (TC-SYNC-01/04/05/07 + Conflict): rejects expired lease, stale/future generation, tombstoned delete, and field conflict", async () => {
  let clockMs = Date.now();
  const srv = await startSyncServer(() => clockMs);
  try {
    const db = getFirestore(getAdminApp());
    const token = await signInWithPassword("demo-user-b@example.test", "SyntheticTestPassword!2");

    // 1. Acquire lease at T0
    const leaseRes = await fetch(`${srv.baseUrl}/api/sync/session-lease`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const { lease } = await leaseRes.json();

    // 2. TC-SYNC-07: Delete entity at T0 + 1000ms -> creates tombstone -> prior-lease op rejected as STALE_AFTER_DELETE
    clockMs += 1000;
    const delRes = await fetch(`${srv.baseUrl}/api/sync/delete-entity`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ day: "2026-12-19", operationId: "del_op_2026_12_19" }),
    });
    assert.equal(delRes.status, 200);

    const staleAfterDelete = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_after_delete_1",
        syncLeaseId: lease.leaseId,
        baseGeneration: 1,
        day: "2026-12-19",
        recordedTimezone: "Asia/Kolkata",
        payload: { sleepHours: 8 },
      }),
    });
    assert.equal(staleAfterDelete.status, 409);
    const sadBody = await staleAfterDelete.json();
    assert.equal(sadBody.code, "STALE_AFTER_DELETE");
    assert.equal(sadBody.status, "expired_review");
    assert.equal((await db.doc("users/demo-user-b/dailyCheckins/2026-12-19").get()).exists, false);

    // 3. TC-SYNC-04 & TC-SYNC-05: Stale and future baseGeneration rejected
    await db.doc("users/demo-user-b/lifecycleState/main").update({ dataGeneration: 2 });
    for (const badGen of [1, 3]) {
      const genRes = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          operationId: `op_bad_gen_${badGen}`,
          syncLeaseId: lease.leaseId,
          baseGeneration: badGen,
          day: "2026-12-18",
          recordedTimezone: "Asia/Kolkata",
          payload: { sleepHours: 7 },
        }),
      });
      assert.equal(genRes.status, 409);
      const genBody = await genRes.json();
      assert.equal(genBody.code, "STALE_GENERATION");
      assert.equal(genBody.status, "expired_review");
    }

    // 4. TC-SYNC-01: Lease older than minAcceptedTime rejected as EXPIRED_OFFLINE_OP
    await db.doc("users/demo-user-b/lifecycleState/main").update({
      dataGeneration: 1,
      minAcceptedTimeMs: lease.serverIssuedAtMs + 5000,
    });
    const expiredRes = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_expired_lease_1",
        syncLeaseId: lease.leaseId,
        baseGeneration: 1,
        day: "2026-12-17",
        recordedTimezone: "Asia/Kolkata",
        payload: { sleepHours: 6 },
      }),
    });
    assert.equal(expiredRes.status, 409);
    const expBody = await expiredRes.json();
    assert.equal(expBody.code, "EXPIRED_OFFLINE_OP");
    assert.equal(expBody.status, "expired_review");

    // 5. Conflict detection when server field changed since baseFieldValues
    await db.doc("users/demo-user-b/lifecycleState/main").update({ minAcceptedTimeMs: 0 });
    await db.doc("users/demo-user-b/dailyCheckins/2026-12-16").set({
      dateCivil: "2026-12-16",
      recordedTimezone: "Asia/Kolkata",
      sleepHours: 9,
      revision: 1,
      schemaVersion: 2,
      dataGeneration: 1,
    });
    const conflictRes = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_conflict_1",
        syncLeaseId: lease.leaseId,
        baseGeneration: 1,
        day: "2026-12-16",
        recordedTimezone: "Asia/Kolkata",
        payload: { sleepHours: 6 },
        baseFieldValues: { sleepHours: 7 },
      }),
    });
    assert.equal(conflictRes.status, 409);
    const confBody = await conflictRes.json();
    assert.equal(confBody.code, "CONFLICT_DETECTED");
    assert.equal(confBody.status, "expired_review");
    assert.deepEqual(confBody.conflictingFields, ["sleepHours"]);
  } finally {
    await srv.close();
  }
});

test("WP-07 (WP07-R002..R005): lease.expiresAtMs, payload allowlist, null clear, unified metrics, date query & delete-entity cleanup", async () => {
  let clockMs = Date.now();
  const srv = await startSyncServer(() => clockMs);
  try {
    const db = getFirestore(getAdminApp());
    const token = await signInWithPassword("demo-user-a@example.test", "SyntheticTestPassword!1");

    const leaseRes = await fetch(`${srv.baseUrl}/api/sync/session-lease`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const { lease } = await leaseRes.json();

    // 1. WP07-R002: Unknown payload field rejected with 400 INVALID_SYNC_REQUEST
    const badPayloadRes = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_bad_payload_1",
        syncLeaseId: lease.leaseId,
        baseGeneration: 1,
        day: "2026-12-15",
        recordedTimezone: "Asia/Kolkata",
        payload: { sleepHours: 7, arbitraryInjectedField: "bad" },
      }),
    });
    assert.equal(badPayloadRes.status, 400);
    assert.equal((await db.doc("users/demo-user-a/dailyCheckins/2026-12-15").get()).exists, false);

    // 2. WP07-R003 & WP07-R005: Canonical metric IDs (systolicBP, diastolicBP, glucose) + date Timestamp + recordedAt
    const commitMetrics = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_unified_metrics_1",
        syncLeaseId: lease.leaseId,
        baseGeneration: 1,
        day: "2026-12-15",
        recordedTimezone: "Asia/Kolkata",
        payload: {
          waterGlasses: 5,
          systolicBP: 118,
          diastolicBP: 76,
          bloodGlucose: 98,
          bloodGlucoseUnit: "mg/dL",
          glucoseContext: "fasting",
        },
      }),
    });
    assert.equal(commitMetrics.status, 200);

    const sysSnap = await db.doc("users/demo-user-a/healthRecords/2026-12-15_systolicBP").get();
    const diaSnap = await db.doc("users/demo-user-a/healthRecords/2026-12-15_diastolicBP").get();
    const gluSnap = await db.doc("users/demo-user-a/healthRecords/2026-12-15_glucose").get();
    assert.equal(sysSnap.exists, true);
    assert.equal(sysSnap.data().unit, "mmHg");
    assert.ok(sysSnap.data().recordedAt);
    assert.equal(diaSnap.exists, true);
    assert.equal(gluSnap.exists, true);
    assert.equal(gluSnap.data().unit, "mg/dL");
    assert.equal(gluSnap.data().glucoseContext, "fasting");

    // WP07-R005: orderBy("date", "desc") query returns synced check-in
    const orderedSnap = await db
      .collection("users/demo-user-a/dailyCheckins")
      .orderBy("date", "desc")
      .get();
    assert.ok(orderedSnap.docs.some((d) => d.id === "2026-12-15"));

    // 3. WP07-R002: Explicit null metric removes field and deletes linked healthRecord
    const nullClearRes = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_null_clear_1",
        syncLeaseId: lease.leaseId,
        baseGeneration: 1,
        day: "2026-12-15",
        recordedTimezone: "Asia/Kolkata",
        payload: { waterGlasses: null },
      }),
    });
    assert.equal(nullClearRes.status, 200);
    const afterClearDoc = (await db.doc("users/demo-user-a/dailyCheckins/2026-12-15").get()).data();
    assert.equal("waterGlasses" in afterClearDoc, false);
    assert.equal((await db.doc("users/demo-user-a/healthRecords/2026-12-15_water").get()).exists, false);

    // 4. WP07-R004: delete-entity atomically deletes linked healthRecords & rejects when deletionState !== "none"
    const delOk = await fetch(`${srv.baseUrl}/api/sync/delete-entity`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ day: "2026-12-15", operationId: "del_unified_1" }),
    });
    assert.equal(delOk.status, 200);
    assert.equal((await db.doc("users/demo-user-a/dailyCheckins/2026-12-15").get()).exists, false);
    assert.equal((await db.doc("users/demo-user-a/healthRecords/2026-12-15_systolicBP").get()).exists, false);
    assert.equal((await db.doc("users/demo-user-a/healthRecords/2026-12-15_glucose").get()).exists, false);

    await db.doc("users/demo-user-a/lifecycleState/main").update({ deletionState: "wiping_health" });
    const delBlocked = await fetch(`${srv.baseUrl}/api/sync/delete-entity`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ day: "2026-12-15", operationId: "del_blocked_1" }),
    });
    assert.equal(delBlocked.status, 409);
    await db.doc("users/demo-user-a/lifecycleState/main").update({ deletionState: "none" });

    // 5. WP07-R002: nowMs > lease.expiresAtMs rejected as 409 EXPIRED_OFFLINE_OP
    clockMs = lease.expiresAtMs + 1000;
    const expiredTtlRes = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_ttl_expired_1",
        syncLeaseId: lease.leaseId,
        baseGeneration: 1,
        day: "2026-12-14",
        recordedTimezone: "Asia/Kolkata",
        payload: { sleepHours: 7 },
      }),
    });
    assert.equal(expiredTtlRes.status, 409);
    const expTtlBody = await expiredTtlRes.json();
    assert.equal(expTtlBody.code, "EXPIRED_OFFLINE_OP");
    assert.equal(expTtlBody.status, "expired_review");
  } finally {
    await srv.close();
  }
});
