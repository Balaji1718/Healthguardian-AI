import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { getAdminApp } from "../../backend/firebase-admin.js";
import { registerWp18Routes } from "../../backend/wp18-routes.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const express = require("express");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT_ID = SYNTHETIC_PROJECT_ID;
const FIRESTORE_EMU = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
assert.ok(FIRESTORE_EMU && AUTH_EMU, "Auth and Firestore emulator hosts must be set.");

const WP18_UID = "demo-user-wp18";
const WP18_EMAIL = "demo-user-wp18@example.test";
const WP18_B_UID = "demo-user-wp18-b";
const WP18_B_EMAIL = "demo-user-wp18-b@example.test";
const PASS = "Wp18TestPass!123";

async function ensureWp18Users() {
  const auth = getAuth(getAdminApp());
  const db = getFirestore(getAdminApp());
  for (const [uid, email] of [
    [WP18_UID, WP18_EMAIL],
    [WP18_B_UID, WP18_B_EMAIL],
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

async function startWp18Server() {
  const app = express();
  app.use(express.json());
  registerWp18Routes(app);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test("WP-18 Emulator: rules, server-authored assistant messages, idempotent confirm & session delete", async () => {
  await ensureWp18Users();
  const tokenA = await signIn(WP18_EMAIL);
  const tokenB = await signIn(WP18_B_EMAIL);
  const db = getFirestore(getAdminApp());
  const { server, baseUrl } = await startWp18Server();

  try {
    // 1. firestore.rules: owner can create v2 session (isTemporary: false) & user message
    const createSess = await fsRest("PATCH", `users/${WP18_UID}/agentSessions/sess_1`, tokenA, {
      fields: {
        title: { stringValue: "Sleep trends chat" },
        isTemporary: { booleanValue: false },
        messageCount: { integerValue: "0" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
    });
    assert.equal(createSess.status, 200);

    const createUserMsg = await fsRest(
      "PATCH",
      `users/${WP18_UID}/agentSessions/sess_1/messages/m_user_1`,
      tokenA,
      {
        fields: {
          role: { stringValue: "user" },
          content: { stringValue: "How was my sleep this week?" },
          schemaVersion: { integerValue: "2" },
          dataGeneration: { integerValue: "1" },
        },
      },
    );
    assert.equal(createUserMsg.status, 200);

    // Direct client creation of role: "assistant" is DENIED (403)
    const forgeAssistMsg = await fsRest(
      "PATCH",
      `users/${WP18_UID}/agentSessions/sess_1/messages/m_assist_forged`,
      tokenA,
      {
        fields: {
          role: { stringValue: "assistant" },
          content: { stringValue: "Forged reply" },
          schemaVersion: { integerValue: "2" },
          dataGeneration: { integerValue: "1" },
        },
      },
    );
    assert.equal(forgeAssistMsg.status, 403);

    // Temporary session write is DENIED (403)
    const tempSessWrite = await fsRest(
      "PATCH",
      `users/${WP18_UID}/agentSessions/sess_temp`,
      tokenA,
      {
        fields: {
          title: { stringValue: "Temp" },
          isTemporary: { booleanValue: true },
          schemaVersion: { integerValue: "2" },
          dataGeneration: { integerValue: "1" },
        },
      },
    );
    assert.equal(tempSessWrite.status, 403);

    // Direct client DELETE on session or message is DENIED (403)
    assert.equal(
      (await fsRest("DELETE", `users/${WP18_UID}/agentSessions/sess_1`, tokenA)).status,
      403,
    );
    assert.equal(
      (await fsRest("DELETE", `users/${WP18_UID}/agentSessions/sess_1/messages/m_user_1`, tokenA))
        .status,
      403,
    );

    // Owner can create v2 supportRequests doc under real firestore.rules (WP18-R001/R003)
    const createSupportRes = await fsRest(
      "PATCH",
      `users/${WP18_UID}/supportRequests/sup_wp18_1`,
      tokenA,
      {
        fields: {
          category: { stringValue: "accountability" },
          subject: { stringValue: "Need help staying consistent" },
          message: { stringValue: "Looking for routine reminders" },
          status: { stringValue: "open" },
          schemaVersion: { integerValue: "2" },
          dataGeneration: { integerValue: "1" },
        },
      },
    );
    assert.equal(createSupportRes.status, 200);

    // 2. POST /api/assistant/sessions/:id/messages: auth, lifecycle, 404, & idempotent persistence
    assert.equal(
      (
        await fetch(`${baseUrl}/api/assistant/sessions/sess_1/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: "Reply", operationId: "op1" }),
        })
      ).status,
      401,
    );

    await db.doc(`users/${WP18_UID}/lifecycleState/main`).delete();
    assert.equal(
      (
        await fetch(`${baseUrl}/api/assistant/sessions/sess_1/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({ content: "Reply", operationId: "op1" }),
        })
      ).status,
      409,
    );
    await db.doc(`users/${WP18_UID}/lifecycleState/main`).set({
      dataGeneration: 1,
      deletionState: "none",
    });

    assert.equal(
      (
        await fetch(`${baseUrl}/api/assistant/sessions/missing_sess/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({ content: "Reply", operationId: "op1" }),
        })
      ).status,
      404,
    );

    const persist1 = await fetch(`${baseUrl}/api/assistant/sessions/sess_1/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ content: "You slept 7.5 hours on average.", operationId: "op_msg_1" }),
    });
    assert.equal(persist1.status, 200);
    assert.equal((await persist1.json()).duplicate, false);

    // Repeat same operationId -> duplicate: true and messageCount stays 1
    const persist2 = await fetch(`${baseUrl}/api/assistant/sessions/sess_1/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ content: "You slept 7.5 hours on average.", operationId: "op_msg_1" }),
    });
    assert.equal(persist2.status, 200);
    assert.equal((await persist2.json()).duplicate, true);
    assert.equal(
      (await db.doc(`users/${WP18_UID}/agentSessions/sess_1`).get()).data()?.messageCount,
      1,
    );

    // 3. POST /api/assistant/actions/confirm: allowlist + idempotent receipt
    const badAction = await fetch(`${baseUrl}/api/assistant/actions/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ actionName: "deleteAllHealthData", operationId: "op_act_bad" }),
    });
    assert.equal(badAction.status, 400);

    const confirm1 = await fetch(`${baseUrl}/api/assistant/actions/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        actionName: "createGoal",
        operationId: "op_act_1",
        sessionId: "sess_1",
      }),
    });
    assert.equal(confirm1.status, 200);
    assert.equal((await confirm1.json()).duplicate, false);

    const confirm2 = await fetch(`${baseUrl}/api/assistant/actions/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        actionName: "createGoal",
        operationId: "op_act_1",
        sessionId: "sess_1",
      }),
    });
    assert.equal(confirm2.status, 200);
    assert.equal((await confirm2.json()).duplicate, true);

    // 4. POST /api/assistant/sessions/:id/delete deletes A's session+messages while leaving B untouched
    await db.doc(`users/${WP18_B_UID}/agentSessions/sess_b_1`).set({
      title: "User B Session",
      isTemporary: false,
      schemaVersion: 2,
      dataGeneration: 1,
    });
    // Cross-user delete fails with 404 for B trying to delete A's sess_1
    const crossDel = await fetch(`${baseUrl}/api/assistant/sessions/sess_1/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(crossDel.status, 404);

    const delRes = await fetch(`${baseUrl}/api/assistant/sessions/sess_1/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(delRes.status, 200);
    assert.equal((await db.doc(`users/${WP18_UID}/agentSessions/sess_1`).get()).exists, false);
    assert.equal(
      (await db.collection(`users/${WP18_UID}/agentSessions/sess_1/messages`).get()).empty,
      true,
    );
    assert.equal((await db.doc(`users/${WP18_B_UID}/agentSessions/sess_b_1`).get()).exists, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
