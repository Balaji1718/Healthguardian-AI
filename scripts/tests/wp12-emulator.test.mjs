import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { getAdminApp, verifyIdToken } from "../../backend/firebase-admin.js";
import { registerWp12Routes } from "../../backend/wp12-routes.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const express = require("express");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT_ID = SYNTHETIC_PROJECT_ID;
const FIRESTORE_EMU = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
assert.ok(FIRESTORE_EMU && AUTH_EMU, "Auth and Firestore emulator hosts must be set.");

const WP12_UID = "demo-user-wp12";
const WP12_EMAIL = "demo-user-wp12@example.test";
const WP12_PASS = "Wp12TestPass!123";

async function ensureWp12User() {
  const auth = getAuth(getAdminApp());
  const db = getFirestore(getAdminApp());
  await auth.deleteUser(WP12_UID).catch(() => {});
  await auth.createUser({
    uid: WP12_UID,
    email: WP12_EMAIL,
    password: WP12_PASS,
    displayName: "WP12 Report User",
  });
  await db.doc(`users/${WP12_UID}`).set({ uid: WP12_UID, email: WP12_EMAIL, schemaVersion: 2 });
  await db.doc(`users/${WP12_UID}/profile/main`).set({ timezone: "Asia/Kolkata" });
  await db
    .doc(`users/${WP12_UID}/lifecycleState/main`)
    .set({ dataGeneration: 1, deletionState: "none" });
}

async function signInWp12User() {
  const res = await fetch(
    `http://${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: WP12_EMAIL, password: WP12_PASS, returnSecureToken: true }),
    },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`Auth emulator signIn failed: ${JSON.stringify(data)}`);
  return data.idToken;
}

function docUrl(relPath) {
  return `http://${FIRESTORE_EMU}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${relPath}`;
}

async function startWp12Server({ nowMsFn = () => Date.UTC(2026, 11, 20, 12, 0, 0) } = {}) {
  const app = express();
  app.use(express.json());
  registerWp12Routes(app, { verifyIdToken, nowMsFn });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("WP-12: firestore.rules allows v2 medicalReports create and denies direct delete or medical_report healthRecords write", async () => {
  await ensureWp12User();
  const token = await signInWp12User();

  // Owner can create medicalReports/{id} with v2 schema
  const createRes = await fetch(docUrl(`users/${WP12_UID}/medicalReports?documentId=rep1`), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      fields: {
        reportTitle: { stringValue: "Annual Blood Panel" },
        reportType: { stringValue: "blood_test" },
        documentType: { stringValue: "pdf" },
        ocrStatus: { stringValue: "completed" },
        verificationStatus: { stringValue: "pending" },
        localFileId: { stringValue: "demo-user-wp12_local_1" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
    }),
  });
  assert.equal(createRes.status, 200);

  // Direct client delete of medicalReports/{id} MUST be denied (403)
  const delReportRes = await fetch(docUrl(`users/${WP12_UID}/medicalReports/rep1`), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(delReportRes.status, 403);

  // Direct client create of sourceType: "medical_report" healthRecords MUST be denied (403)
  const hrRes = await fetch(docUrl(`users/${WP12_UID}/healthRecords?documentId=rep1_row-0`), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      fields: {
        metric: { stringValue: "Haemoglobin" },
        sourceType: { stringValue: "medical_report" },
        sourceId: { stringValue: "rep1" },
        userVerified: { booleanValue: true },
        recordedCivilDate: { stringValue: "2026-12-20" },
        recordedTimezone: { stringValue: "Asia/Kolkata" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
    }),
  });
  assert.equal(hrRes.status, 403);
});

test("WP-12: confirm, re-verify, and atomic delete endpoints enforce auth/lifecycle/verification with zero orphans", async () => {
  await ensureWp12User();
  const token = await signInWp12User();
  const db = getFirestore(getAdminApp());
  const srv = await startWp12Server();

  try {
    // Seed report + an unrelated daily_checkin healthRecord that must never be touched
    await db.doc(`users/${WP12_UID}/medicalReports/rep_flow`).set({
      reportTitle: "Metabolic Panel",
      reportType: "blood_test",
      documentType: "pdf",
      reportDate: new Date("2026-12-18T00:00:00Z"),
      ocrStatus: "completed",
      verificationStatus: "pending",
      localFileId: "demo-user-wp12_local_flow",
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${WP12_UID}/healthRecords/2026-12-18_water`).set({
      metric: "water",
      numericValue: 8,
      sourceType: "daily_checkin",
      sourceId: "2026-12-18",
      userVerified: true,
      recordedCivilDate: "2026-12-18",
      recordedTimezone: "Asia/Kolkata",
      schemaVersion: 2,
      dataGeneration: 1,
    });

    // 1. Unauthenticated -> 401
    const unauth = await fetch(`${srv.baseUrl}/api/reports/rep_flow/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ results: [] }),
    });
    assert.equal(unauth.status, 401);

    // 2. Unverified row -> 400 UNVERIFIED_ROW
    const unverifiedRes = await fetch(`${srv.baseUrl}/api/reports/rep_flow/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        results: [{ testName: "Glucose", resultValue: "95", numericValue: 95, userVerified: false }],
      }),
    });
    assert.equal(unverifiedRes.status, 400);
    assert.equal((await unverifiedRes.json()).code, "UNVERIFIED_ROW");

    // 3. Initial confirm (numeric + qualitative/censored row)
    const confirmRes = await fetch(`${srv.baseUrl}/api/reports/rep_flow/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        results: [
          {
            testName: "Fasting Glucose",
            resultValue: "95",
            numericValue: 95,
            unit: "mg/dL",
            referenceLow: 70,
            referenceHigh: 99,
            flag: "normal",
            sourcePage: 1,
            userVerified: true,
          },
          {
            testName: "CRP",
            resultValue: "<0.5",
            numericValue: null,
            unit: "mg/dL",
            flag: "normal",
            sourcePage: 1,
            userVerified: true,
          },
        ],
      }),
    });
    assert.equal(confirmRes.status, 200);
    const confirmBody = await confirmRes.json();
    assert.equal(confirmBody.reverified, false);
    assert.equal(confirmBody.rowCount, 2);

    const repAfter = (await db.doc(`users/${WP12_UID}/medicalReports/rep_flow`).get()).data();
    assert.equal(repAfter.verificationStatus, "verified");
    assert.equal(
      (await db.doc(`users/${WP12_UID}/healthRecords/rep_flow_row-1`).get()).data().valueText,
      "<0.5",
    );

    // 4. Post-verification re-verification: edit row-0 and remove row-1 -> row-1 & rep_flow_row-1 deleted!
    const reverifyRes = await fetch(`${srv.baseUrl}/api/reports/rep_flow/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        results: [
          {
            testName: "Fasting Glucose",
            resultValue: "102",
            numericValue: 102,
            unit: "mg/dL",
            referenceLow: 70,
            referenceHigh: 99,
            flag: "high",
            sourcePage: 1,
            userVerified: true,
            userEdited: true,
          },
        ],
      }),
    });
    assert.equal(reverifyRes.status, 200);
    const reverifyBody = await reverifyRes.json();
    assert.equal(reverifyBody.reverified, true);
    assert.equal(reverifyBody.rowCount, 1);

    assert.equal(
      (await db.doc(`users/${WP12_UID}/healthRecords/rep_flow_row-0`).get()).data().numericValue,
      102,
    );
    assert.equal(
      (await db.doc(`users/${WP12_UID}/medicalReports/rep_flow/results/row-1`).get()).exists,
      false,
    );
    assert.equal(
      (await db.doc(`users/${WP12_UID}/healthRecords/rep_flow_row-1`).get()).exists,
      false,
    );

    // 5. Atomic report deletion: removes report, results, linked healthRecords, writes tombstone, preserves daily_checkin
    const delRes = await fetch(`${srv.baseUrl}/api/reports/rep_flow/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delRes.status, 200);
    assert.equal((await db.doc(`users/${WP12_UID}/medicalReports/rep_flow`).get()).exists, false);
    assert.equal(
      (await db.doc(`users/${WP12_UID}/medicalReports/rep_flow/results/row-0`).get()).exists,
      false,
    );
    assert.equal(
      (await db.doc(`users/${WP12_UID}/healthRecords/rep_flow_row-0`).get()).exists,
      false,
    );
    assert.equal(
      (await db.doc(`users/${WP12_UID}/tombstones/report_rep_flow`).get()).data().entityType,
      "medical_report",
    );
    assert.equal(
      (await db.doc(`users/${WP12_UID}/healthRecords/2026-12-18_water`).get()).exists,
      true,
    );

    // 6. Uninitialized lifecycle -> 409 LIFECYCLE_UNINITIALIZED
    await db.doc(`users/${WP12_UID}/lifecycleState/main`).delete();
    const uninitRes = await fetch(`${srv.baseUrl}/api/reports/rep_flow/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(uninitRes.status, 409);
    assert.equal((await uninitRes.json()).code, "LIFECYCLE_UNINITIALIZED");
  } finally {
    await srv.close();
  }
});
