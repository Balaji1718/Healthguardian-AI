import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { getAdminApp } from "../../backend/firebase-admin.js";
import { registerWp04Routes } from "../../backend/wp04-routes.js";
import { registerWp19Routes } from "../../backend/wp19-routes.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const express = require("express");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FIRESTORE_EMU = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(AUTH_EMU && FIRESTORE_EMU, "Auth and Firestore emulator hosts must be set.");

const WP19_UID = "demo-user-wp19";
const WP19_EMAIL = "demo-user-wp19@example.test";
const PASS = "Wp19TestPass!123";

async function ensureWp19User(deletionState = "none") {
  const auth = getAuth(getAdminApp());
  const db = getFirestore(getAdminApp());
  await auth.deleteUser(WP19_UID).catch(() => {});
  await auth.createUser({ uid: WP19_UID, email: WP19_EMAIL, password: PASS, displayName: WP19_UID });
  await db.doc(`users/${WP19_UID}`).set({ uid: WP19_UID, email: WP19_EMAIL, schemaVersion: 2 });
  await db.doc(`users/${WP19_UID}/lifecycleState/main`).set({
    dataGeneration: 1,
    deletionState,
  });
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

function startWp19Server() {
  const app = express();
  app.use(express.json());
  registerWp19Routes(app);
  registerWp04Routes(app);
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

test("WP-19 OAD-004 qualification status, deterministic local interpret-checkin, and fail-closed external AI gate", async () => {
  await ensureWp19User("none");
  const token = await signIn(WP19_EMAIL);
  const { server, baseUrl } = await startWp19Server();

  try {
    // 1. Unauthenticated qualification status -> 401
    const unauthRes = await fetch(`${baseUrl}/api/ai/qualification-status`);
    assert.equal(unauthRes.status, 401);

    // 2. Authenticated qualification status -> 200 failClosed with 13 criteria and 0 qualified providers
    const qualRes = await fetch(`${baseUrl}/api/ai/qualification-status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(qualRes.status, 200);
    const qualBody = await qualRes.json();
    assert.equal(qualBody.ok, true);
    assert.equal(qualBody.policy, "OAD-004");
    assert.equal(qualBody.fallbackMode, "deterministic_local");
    assert.equal(qualBody.failClosed, true);
    assert.equal(qualBody.criteriaCount, 13);
    assert.equal(qualBody.qualifiedCount, 0);
    assert.deepEqual(qualBody.qualifiedProviders, []);

    // 2b. Overlong input (> 4000 chars) on /api/ai/interpret-checkin returns 400 INVALID_REQUEST
    const overlongRes = await fetch(`${baseUrl}/api/ai/interpret-checkin`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: "a".repeat(4001), language: "en" }),
    });
    assert.equal(overlongRes.status, 400);
    const overlongBody = await overlongRes.json();
    assert.equal(overlongBody.code, "INVALID_REQUEST");

    // 3. External AI route /api/ai/extract-checkin remains fail-closed (503 PROVIDER_NOT_QUALIFIED)
    //    after granting consent
    const db = getFirestore(getAdminApp());
    await db.doc(`users/${WP19_UID}/healthProfile/main`).set(
      { consentRevision: 1, consents: { aiCheckin: true } },
      { merge: true },
    );
    const extRes = await fetch(`${baseUrl}/api/ai/extract-checkin`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: "slept 7 hours", language: "en" }),
    });
    assert.equal(extRes.status, 503);
    const extBody = await extRes.json();
    assert.equal(extBody.code, "PROVIDER_NOT_QUALIFIED");

    // 4. Deterministic local /api/ai/interpret-checkin succeeds with oad004Gated: true
    const localRes = await fetch(`${baseUrl}/api/ai/interpret-checkin`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: "slept 7 hours, walked 30 mins, bp 120/80", language: "en" }),
    });
    assert.equal(localRes.status, 200);
    const localBody = await localRes.json();
    assert.equal(localBody.ok, true);
    assert.equal(localBody.oad004Gated, true);
    assert.equal(localBody.mode, "deterministic_local");
    assert.equal(localBody.provider, "rule_fallback");
    assert.equal(localBody.data.sleepHours, 7);
    assert.equal(localBody.data.exerciseMinutes, 30);
    assert.equal(localBody.data.systolicBP, 120);
    assert.equal(localBody.data.diastolicBP, 80);

    // 5. Emergency phrase still triggers immediate safety gate on local route
    const emergRes = await fetch(`${baseUrl}/api/ai/interpret-checkin`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: "I cannot breathe", language: "en" }),
    });
    assert.equal(emergRes.status, 200);
    const emergBody = await emergRes.json();
    assert.equal(emergBody.ok, false);
    assert.equal(emergBody.emergency, true);

    // 6. Account deletion pending blocks /api/ai/qualification-status with 409
    await db.doc(`users/${WP19_UID}/lifecycleState/main`).set({
      dataGeneration: 1,
      deletionState: "account_delete_pending",
    });
    const blockedRes = await fetch(`${baseUrl}/api/ai/qualification-status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(blockedRes.status, 409);

    // 7. Missing lifecycleState/main returns 409 LIFECYCLE_UNINITIALIZED
    await db.doc(`users/${WP19_UID}/lifecycleState/main`).delete();
    const uninitRes = await fetch(`${baseUrl}/api/ai/qualification-status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(uninitRes.status, 409);
    const uninitBody = await uninitRes.json();
    assert.equal(uninitBody.code, "LIFECYCLE_UNINITIALIZED");
  } finally {
    await new Promise((r) => server.close(r));
    const auth = getAuth(getAdminApp());
    await auth.deleteUser(WP19_UID).catch(() => {});
  }
});
