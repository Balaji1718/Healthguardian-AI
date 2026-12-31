import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { assertIsolatedTestEnv } from "../test-env-guard.mjs";
import { getAdminApp } from "../../backend/firebase-admin.js";
import { registerWp04Routes } from "../../backend/wp04-routes.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const express = require("express");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FIRESTORE_EMU = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(AUTH_EMU && FIRESTORE_EMU, "Auth and Firestore emulator hosts must be set.");

const WP04_UID = "demo-user-wp04";
const WP04_EMAIL = "demo-user-wp04@example.test";
const PASS = "Wp04TestPass!123";

async function ensureWp04User() {
  const auth = getAuth(getAdminApp());
  const db = getFirestore(getAdminApp());
  await auth.deleteUser(WP04_UID).catch(() => {});
  await auth.createUser({ uid: WP04_UID, email: WP04_EMAIL, password: PASS, displayName: WP04_UID });
  await db.doc(`users/${WP04_UID}`).set({ uid: WP04_UID, email: WP04_EMAIL, schemaVersion: 2 });
  await db.doc(`users/${WP04_UID}/lifecycleState/main`).set({
    dataGeneration: 1,
    deletionState: "none",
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

function startWp04Server(sentOtps) {
  const app = express();
  app.use(express.json());
  registerWp04Routes(app, {
    otpDeps: {
      otpSecret: "synthetic-wp04-emulator-hmac-secret-32-chars",
      deliverEmail: async (_email, otp) => {
        sentOtps.push(otp);
        return { ok: true };
      },
    },
  });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

test("WP-04 Emulator Integration: OTP lifecycle, AI consent/OAD-004 gate, and OAD-003 support ticket", async () => {
  await ensureWp04User();
  const token = await signIn(WP04_EMAIL);
  const sentOtps = [];
  const { server, baseUrl } = await startWp04Server(sentOtps);
  const db = getFirestore(getAdminApp());

  try {
    // 1. OTP send -> real Firestore otpSessions + cooldown
    const sendRes = await fetch(`${baseUrl}/api/auth/otp/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: WP04_EMAIL }),
    });
    assert.equal(sendRes.status, 200);
    assert.equal(sentOtps.length, 1);

    // 2. OTP verify with wrong code increments attempts; right code returns resetSessionToken
    const badVerify = await fetch(`${baseUrl}/api/auth/otp/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: WP04_EMAIL, otp: "000000" }),
    });
    assert.equal(badVerify.status, 400);

    const okVerify = await fetch(`${baseUrl}/api/auth/otp/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: WP04_EMAIL, otp: sentOtps[0] }),
    });
    assert.equal(okVerify.status, 200);
    const verifyBody = await okVerify.json();
    assert.ok(verifyBody.resetSessionToken);

    // 3. AI extract-checkin: 401 unauth -> 403 CONSENT_REQUIRED -> 503 PROVIDER_NOT_QUALIFIED
    const unauthAi = await fetch(`${baseUrl}/api/ai/extract-checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "slept 7 hours", language: "en" }),
    });
    assert.equal(unauthAi.status, 401);

    const noConsentAi = await fetch(`${baseUrl}/api/ai/extract-checkin`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "slept 7 hours", language: "en" }),
    });
    assert.equal(noConsentAi.status, 403);
    const noConsentBody = await noConsentAi.json();
    assert.equal(noConsentBody.code, "CONSENT_REQUIRED");

    await db.doc(`users/${WP04_UID}/healthProfile/main`).set(
      { consentRevision: 1, consents: { aiCheckin: true } },
      { merge: true },
    );
    const withConsentAi = await fetch(`${baseUrl}/api/ai/extract-checkin`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "slept 7 hours", language: "en" }),
    });
    assert.equal(withConsentAi.status, 503);
    const withConsentBody = await withConsentAi.json();
    assert.equal(withConsentBody.code, "PROVIDER_NOT_QUALIFIED");

    // 4. Support ticket persists in Firestore with OAD-003 forwarding disabled (0 SMTP calls)
    const supportRes = await fetch(`${baseUrl}/api/support/email`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "question",
        priority: "normal",
        reason: "Emulator test support request",
        message: "Testing OAD-003 persistence",
        requestId: "wp04_emu_req_01",
      }),
    });
    assert.equal(supportRes.status, 200);
    const supportBody = await supportRes.json();
    assert.equal(supportBody.ok, true);
    assert.equal(supportBody.stored, true);
    assert.equal(supportBody.emailForwarded, false);
    assert.equal(supportBody.forwardingStatus, "forwarding_disabled_inc0");
  } finally {
    await new Promise((r) => server.close(r));
    const auth = getAuth(getAdminApp());
    await auth.deleteUser(WP04_UID).catch(() => {});
  }
});
