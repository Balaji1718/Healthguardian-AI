import assert from "node:assert/strict";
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

const PROJECT_ID = SYNTHETIC_PROJECT_ID;
const FIRESTORE_EMU = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
assert.ok(FIRESTORE_EMU && AUTH_EMU, "Auth and Firestore emulator hosts must be set.");

const WP10_UID = "demo-user-wp10";
const WP10_EMAIL = "demo-user-wp10@example.test";
const WP10_PASS = "Wp10TestPass!123";

async function ensureWp10User() {
  const auth = getAuth(getAdminApp());
  const db = getFirestore(getAdminApp());
  await auth.deleteUser(WP10_UID).catch(() => {});
  await auth.createUser({
    uid: WP10_UID,
    email: WP10_EMAIL,
    password: WP10_PASS,
    displayName: "WP10 Tracker User",
  });
  await db.doc(`users/${WP10_UID}`).set({ uid: WP10_UID, email: WP10_EMAIL, schemaVersion: 2 });
  await db
    .doc(`users/${WP10_UID}/lifecycleState/main`)
    .set({ dataGeneration: 1, deletionState: "none" });
}

async function signInWp10User() {
  const res = await fetch(
    `http://${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: WP10_EMAIL, password: WP10_PASS, returnSecureToken: true }),
    },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`Auth emulator signIn failed: ${JSON.stringify(data)}`);
  return data.idToken;
}

function docUrl(relPath) {
  return `http://${FIRESTORE_EMU}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${relPath}`;
}

async function startSyncServer() {
  const app = express();
  app.use(express.json());
  registerWp02Routes(app, { verifyIdToken });
  registerWp07Routes(app, { verifyIdToken });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("WP-10: firestore.rules enforces immutable tracker versions & no delete, while allowing v+1 creation", async () => {
  await ensureWp10User();
  const token = await signInWp10User();

  // 1. Owner creates trackerDefinitions/meditation + versions/1 under real firestore.rules
  const defRes = await fetch(docUrl(`users/${WP10_UID}/trackerDefinitions?documentId=meditation`), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      fields: {
        trackerId: { stringValue: "meditation" },
        label: { stringValue: "Meditation" },
        description: { nullValue: null },
        currentVersion: { integerValue: "1" },
        visible: { booleanValue: true },
        archived: { booleanValue: false },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
    }),
  });
  assert.equal(defRes.status, 200);

  const v1Res = await fetch(
    docUrl(`users/${WP10_UID}/trackerDefinitions/meditation/versions?documentId=1`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        fields: {
          version: { integerValue: "1" },
          valueKind: { stringValue: "duration" },
          unit: { stringValue: "min" },
          schemaVersion: { integerValue: "2" },
          dataGeneration: { integerValue: "1" },
        },
      }),
    },
  );
  assert.equal(v1Res.status, 200);

  // 2. Mutating or deleting versions/1 OR deleting trackerDefinitions/meditation is DENIED (403)
  const mutateV1 = await fetch(
    docUrl(`users/${WP10_UID}/trackerDefinitions/meditation/versions/1`),
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        fields: {
          version: { integerValue: "1" },
          valueKind: { stringValue: "rating" },
          schemaVersion: { integerValue: "2" },
          dataGeneration: { integerValue: "1" },
        },
      }),
    },
  );
  assert.equal(mutateV1.status, 403);

  const deleteV1 = await fetch(
    docUrl(`users/${WP10_UID}/trackerDefinitions/meditation/versions/1`),
    { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
  );
  assert.equal(deleteV1.status, 403);

  const deleteDef = await fetch(docUrl(`users/${WP10_UID}/trackerDefinitions/meditation`), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(deleteDef.status, 403);

  // 3. Creating versions/2 and updating currentVersion: 2 succeeds under real firestore.rules
  const v2Res = await fetch(
    docUrl(`users/${WP10_UID}/trackerDefinitions/meditation/versions?documentId=2`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        fields: {
          version: { integerValue: "2" },
          valueKind: { stringValue: "rating" },
          scaleMin: { integerValue: "1" },
          scaleMax: { integerValue: "5" },
          schemaVersion: { integerValue: "2" },
          dataGeneration: { integerValue: "1" },
        },
      }),
    },
  );
  assert.equal(v2Res.status, 200);

  const patchDefRes = await fetch(
    `${docUrl(`users/${WP10_UID}/trackerDefinitions/meditation`)}?updateMask.fieldPaths=currentVersion`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        fields: {
          currentVersion: { integerValue: "2" },
        },
      }),
    },
  );
  assert.equal(patchDefRes.status, 200);
});

test("WP-10: customValues commit, linked healthRecords, explicit null clear, and delete-entity cleanup", async () => {
  await ensureWp10User();
  const db = getFirestore(getAdminApp());
  const srv = await startSyncServer();
  try {
    const token = await signInWp10User();
    const leaseRes = await fetch(`${srv.baseUrl}/api/sync/session-lease`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const { lease } = await leaseRes.json();
    const day = "2026-12-18";

    const commit1 = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_wp10_custom_1",
        syncLeaseId: lease.leaseId,
        baseGeneration: lease.dataGeneration,
        day,
        recordedTimezone: "Asia/Kolkata",
        payload: {
          customValues: {
            meditation: {
              valueKind: "duration",
              definitionVersion: 1,
              numericValue: 20,
              unit: "min",
            },
            hydrated_flag: {
              valueKind: "boolean",
              definitionVersion: 1,
              booleanValue: true,
            },
            diet_note: {
              valueKind: "text",
              definitionVersion: 1,
              valueText: "Light lunch",
            },
          },
        },
      }),
    });
    assert.equal(commit1.status, 200);

    const checkin1 = (await db.doc(`users/${WP10_UID}/dailyCheckins/${day}`).get()).data();
    assert.equal(checkin1.customValues.meditation.numericValue, 20);
    assert.equal(checkin1.customValues.hydrated_flag.booleanValue, true);

    const hrMed = (await db.doc(`users/${WP10_UID}/healthRecords/${day}_custom_meditation`).get()).data();
    assert.equal(hrMed.metric, "custom:meditation");
    assert.equal(hrMed.definitionVersion, 1);
    assert.equal(hrMed.valueKind, "duration");
    assert.equal(hrMed.numericValue, 20);

    // Explicit null clear on meditation preserves hydrated_flag and deletes meditation healthRecord
    const commit2 = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        operationId: "op_wp10_custom_2",
        syncLeaseId: lease.leaseId,
        baseGeneration: lease.dataGeneration,
        day,
        recordedTimezone: "Asia/Kolkata",
        payload: {
          customValues: {
            meditation: null,
          },
        },
      }),
    });
    assert.equal(commit2.status, 200);

    const checkin2 = (await db.doc(`users/${WP10_UID}/dailyCheckins/${day}`).get()).data();
    assert.equal("meditation" in checkin2.customValues, false);
    assert.equal(checkin2.customValues.hydrated_flag.booleanValue, true);
    assert.equal((await db.doc(`users/${WP10_UID}/healthRecords/${day}_custom_meditation`).get()).exists, false);
    assert.equal((await db.doc(`users/${WP10_UID}/healthRecords/${day}_custom_hydrated_flag`).get()).exists, true);

    // WP10-R003: Reject empty/type-mismatched customValues and top-level customValues: null with 400
    for (const badCustom of [
      null,
      { hydrated_flag: { valueKind: "boolean", definitionVersion: 1 } },
      { meditation: { valueKind: "duration", definitionVersion: 1, numericValue: 2000 } },
    ]) {
      const badRes = await fetch(`${srv.baseUrl}/api/sync/commit-checkin`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          operationId: `op_wp10_bad_${Math.random().toString(36).slice(2, 10)}`,
          syncLeaseId: lease.leaseId,
          baseGeneration: lease.dataGeneration,
          day,
          recordedTimezone: "Asia/Kolkata",
          payload: { customValues: badCustom },
        }),
      });
      assert.equal(badRes.status, 400);
      assert.equal((await badRes.json()).code, "INVALID_SYNC_REQUEST");
    }

    // delete-entity removes remaining custom healthRecords for that day
    const delRes = await fetch(`${srv.baseUrl}/api/sync/delete-entity`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ day, operationId: "op_wp10_del_1" }),
    });
    assert.equal(delRes.status, 200);
    assert.equal((await db.doc(`users/${WP10_UID}/healthRecords/${day}_custom_hydrated_flag`).get()).exists, false);
    assert.equal((await db.doc(`users/${WP10_UID}/healthRecords/${day}_custom_diet_note`).get()).exists, false);

    // WP10-R004: POST /api/account/delete removes trackerDefinitions/{id} and nested versions/1 & versions/2
    const freshToken = await signInWp10User();
    const acctDelRes = await fetch(`${srv.baseUrl}/api/account/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${freshToken}` },
    });
    assert.equal(acctDelRes.status, 200);
    assert.equal((await db.doc(`users/${WP10_UID}/trackerDefinitions/meditation`).get()).exists, false);
    assert.equal((await db.doc(`users/${WP10_UID}/trackerDefinitions/meditation/versions/1`).get()).exists, false);
    assert.equal((await db.doc(`users/${WP10_UID}/trackerDefinitions/meditation/versions/2`).get()).exists, false);
  } finally {
    await srv.close();
  }
});
