import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { getAdminApp } from "../../backend/firebase-admin.js";
import { registerWp15Routes } from "../../backend/wp15-routes.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const express = require("express");
const { getAuth } = require("firebase-admin/auth");
const { Timestamp, getFirestore } = require("firebase-admin/firestore");

const FIRESTORE_EMU = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
assert.ok(FIRESTORE_EMU && AUTH_EMU, "Auth and Firestore emulator hosts must be set.");

const WP15_UID = "demo-user-wp15";
const WP15_EMAIL = "demo-user-wp15@example.test";
const WP15_PASS = "Wp15TestPass!123";
const OTHER_UID = "demo-user-wp15-b";

async function ensureWp15Users() {
  const auth = getAuth(getAdminApp());
  const db = getFirestore(getAdminApp());
  for (const [uid, email] of [
    [WP15_UID, WP15_EMAIL],
    [OTHER_UID, "demo-user-wp15-b@example.test"],
  ]) {
    await auth.deleteUser(uid).catch(() => {});
    await auth.createUser({ uid, email, password: WP15_PASS, displayName: uid });
    await db.doc(`users/${uid}`).set({ uid, email, schemaVersion: 2 });
    await db.doc(`users/${uid}/lifecycleState/main`).set({
      dataGeneration: 1,
      deletionState: "none",
    });
  }
}

async function signInWp15() {
  const res = await fetch(
    `http://${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: WP15_EMAIL, password: WP15_PASS, returnSecureToken: true }),
    },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`Auth emulator signIn failed: ${JSON.stringify(data)}`);
  return data.idToken;
}

async function startWp15Server() {
  const app = express();
  app.use(express.json());
  registerWp15Routes(app, { retentionSecret: "synthetic-wp15-retention-secret" });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test("WP-15 Emulator: auth, lifecycle, policy bounds, bounded cleanup (OAD-001) & snapshot delete", async () => {
  await ensureWp15Users();
  const idToken = await signInWp15();
  const db = getFirestore(getAdminApp());
  const { server, baseUrl } = await startWp15Server();

  try {
    // 1. Unauthenticated requests rejected with 401
    const unauthCleanup = await fetch(`${baseUrl}/api/backup/cleanup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keepLatest: 3 }),
    });
    assert.equal(unauthCleanup.status, 401);

    const unauthDel = await fetch(`${baseUrl}/api/backup/snapshots/bkp_1/delete`, {
      method: "POST",
    });
    assert.equal(unauthDel.status, 401);

    // 2. Uninitialized lifecycle fails closed with 409 LIFECYCLE_UNINITIALIZED
    await db.doc(`users/${WP15_UID}/lifecycleState/main`).delete();
    const noLcRes = await fetch(`${baseUrl}/api/backup/cleanup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ keepLatest: 3 }),
    });
    assert.equal(noLcRes.status, 409);
    const noLcBody = await noLcRes.json();
    assert.equal(noLcBody.code, "LIFECYCLE_UNINITIALIZED");

    await db.doc(`users/${WP15_UID}/lifecycleState/main`).set({
      dataGeneration: 1,
      deletionState: "deleting_account",
    });
    const delActiveRes = await fetch(`${baseUrl}/api/backup/cleanup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ keepLatest: 3 }),
    });
    assert.equal(delActiveRes.status, 409);
    assert.equal((await delActiveRes.json()).code, "DELETION_IN_PROGRESS");

    await db.doc(`users/${WP15_UID}/lifecycleState/main`).set({
      dataGeneration: 1,
    });
    const missingDelStateRes = await fetch(`${baseUrl}/api/backup/cleanup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ keepLatest: 3 }),
    });
    assert.equal(missingDelStateRes.status, 409);
    assert.equal((await missingDelStateRes.json()).code, "DELETION_IN_PROGRESS");

    await db.doc(`users/${WP15_UID}/lifecycleState/main`).set({
      dataGeneration: 1,
      deletionState: "none",
    });

    // 3. Invalid keepLatest & unsafe backupId rejected with 400
    for (const badKeep of [0, 999, 1.5]) {
      const badPolicyRes = await fetch(`${baseUrl}/api/backup/cleanup`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ keepLatest: badKeep }),
      });
      assert.equal(badPolicyRes.status, 400);
      assert.equal((await badPolicyRes.json()).code, "INVALID_CLEANUP_POLICY");
    }

    const badIdRes = await fetch(`${baseUrl}/api/backup/snapshots/${encodeURIComponent("bad$id")}/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${idToken}` },
    });
    assert.equal(badIdRes.status, 400);
    assert.equal((await badIdRes.json()).code, "INVALID_SNAPSHOT_ID");

    // 4. Seed 6 active snapshots for demo-user-wp15 (1 expired) + 1 active for demo-user-b
    const now = Date.now();
    const snapSeeds = [
      { id: "bkp_newest_1", createdAtMs: now - 1000, expiresAtMs: now + 86_400_000 },
      { id: "bkp_newest_2", createdAtMs: now - 2000, expiresAtMs: now + 86_400_000 },
      { id: "bkp_newest_3", createdAtMs: now - 3000, expiresAtMs: now + 86_400_000 },
      { id: "bkp_old_4", createdAtMs: now - 4000, expiresAtMs: now + 86_400_000 },
      { id: "bkp_old_5", createdAtMs: now - 5000, expiresAtMs: now + 86_400_000 },
      { id: "bkp_expired", createdAtMs: now - 500, expiresAtMs: now - 60_000 },
    ];
    for (const s of snapSeeds) {
      await db.doc(`users/${WP15_UID}/backupSnapshots/${s.id}`).set({
        backupId: s.id,
        archiveFormatVersion: "2.0",
        destinationId: "manual_download",
        includesDocuments: false,
        payloadSha256: "a".repeat(64),
        sizeBytes: 1024,
        deletionStatus: "active",
        schemaVersion: 2,
        dataGeneration: 1,
        createdAt: Timestamp.fromMillis(s.createdAtMs),
        expiresAt: Timestamp.fromMillis(s.expiresAtMs),
      });
    }
    await db.doc(`users/${OTHER_UID}/backupSnapshots/bkp_other`).set({
      backupId: "bkp_other",
      archiveFormatVersion: "2.0",
      destinationId: "manual_download",
      includesDocuments: false,
      payloadSha256: "b".repeat(64),
      sizeBytes: 512,
      deletionStatus: "active",
      schemaVersion: 2,
      dataGeneration: 1,
      createdAt: Timestamp.fromMillis(now - 90_000),
      expiresAt: Timestamp.fromMillis(now - 10_000),
    });

    // 5. Cleanup keeps newest 3 non-expired active snapshots & marks expired + oldest 2 deleted
    const cleanupRes = await fetch(`${baseUrl}/api/backup/cleanup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ keepLatest: 3, pruneExpired: true }),
    });
    assert.equal(cleanupRes.status, 200);
    const cleanupBody = await cleanupRes.json();
    assert.equal(cleanupBody.ok, true);
    assert.equal(cleanupBody.prunedCount, 3);
    assert.equal(cleanupBody.retainedCount, 3);
    assert.equal(cleanupBody.hasMore, false);
    assert.deepEqual(new Set(cleanupBody.prunedIds), new Set(["bkp_expired", "bkp_old_4", "bkp_old_5"]));
    assert.deepEqual(
      new Set(cleanupBody.prunedSnapshots.map((p) => `${p.backupId}:${p.destinationId}`)),
      new Set([
        "bkp_expired:manual_download",
        "bkp_old_4:manual_download",
        "bkp_old_5:manual_download",
      ]),
    );

    for (const retainedId of ["bkp_newest_1", "bkp_newest_2", "bkp_newest_3"]) {
      const s = await db.doc(`users/${WP15_UID}/backupSnapshots/${retainedId}`).get();
      assert.equal(s.data()?.deletionStatus, "active");
    }
    for (const prunedId of ["bkp_expired", "bkp_old_4", "bkp_old_5"]) {
      const s = await db.doc(`users/${WP15_UID}/backupSnapshots/${prunedId}`).get();
      assert.equal(s.data()?.deletionStatus, "deleted");
    }
    const otherSnap = await db.doc(`users/${OTHER_UID}/backupSnapshots/bkp_other`).get();
    assert.equal(otherSnap.data()?.deletionStatus, "active");

    // 6. Single snapshot delete + 404 for missing
    const singleDelRes = await fetch(`${baseUrl}/api/backup/snapshots/bkp_newest_3/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${idToken}` },
    });
    assert.equal(singleDelRes.status, 200);
    const singleDelBody = await singleDelRes.json();
    assert.equal(singleDelBody.deletionStatus, "deleted");
    assert.match(singleDelBody.scopeDisclosure, /outside app-managed deletion/i);

    const missingRes = await fetch(`${baseUrl}/api/backup/snapshots/does_not_exist/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${idToken}` },
    });
    assert.equal(missingRes.status, 404);
    assert.equal((await missingRes.json()).code, "SNAPSHOT_NOT_FOUND");

    // 7. OAD-001 Scheduled Retention Cron: 401 without secret, 200 with secret pruning expired bkp_other
    const cronUnauth = await fetch(`${baseUrl}/api/backup/process-retention`, { method: "POST" });
    assert.equal(cronUnauth.status, 401);

    const cronRes = await fetch(`${baseUrl}/api/backup/process-retention`, {
      method: "POST",
      headers: { "x-internal-cron-secret": "synthetic-wp15-retention-secret" },
    });
    assert.equal(cronRes.status, 200);
    const cronBody = await cronRes.json();
    assert.equal(cronBody.ok, true);
    assert.ok(cronBody.prunedCount >= 1);
    const otherAfter = await db.doc(`users/${OTHER_UID}/backupSnapshots/bkp_other`).get();
    assert.equal(otherAfter.data()?.deletionStatus, "deleted");
    const newestAfter = await db.doc(`users/${WP15_UID}/backupSnapshots/bkp_newest_1`).get();
    assert.equal(newestAfter.data()?.deletionStatus, "active");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
