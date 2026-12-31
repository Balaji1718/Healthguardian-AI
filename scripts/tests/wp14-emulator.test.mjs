import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { getAdminApp, verifyIdToken } from "../../backend/firebase-admin.js";
import { registerWp14Routes } from "../../backend/wp14-routes.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const express = require("express");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT_ID = SYNTHETIC_PROJECT_ID;
const FIRESTORE_EMU = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
assert.ok(FIRESTORE_EMU && AUTH_EMU, "Auth and Firestore emulator hosts must be set.");

const WP14_UID = "demo-user-wp14";
const WP14_EMAIL = "demo-user-wp14@example.test";
const WP14_PASS = "Wp14TestPass!123";
const OTHER_UID = "demo-user-b";

async function ensureWp14Users() {
  const auth = getAuth(getAdminApp());
  const db = getFirestore(getAdminApp());
  for (const [uid, email] of [
    [WP14_UID, WP14_EMAIL],
    [OTHER_UID, "demo-user-b@example.test"],
  ]) {
    await auth.deleteUser(uid).catch(() => {});
    await auth.createUser({ uid, email, password: WP14_PASS, displayName: uid });
    await db.doc(`users/${uid}`).set({ uid, email, schemaVersion: 2 });
    await db.doc(`users/${uid}/lifecycleState/main`).set({
      dataGeneration: 1,
      deletionState: "none",
    });
  }
}

async function signInWp14() {
  const res = await fetch(
    `http://${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: WP14_EMAIL, password: WP14_PASS, returnSecureToken: true }),
    },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`Auth emulator signIn failed: ${JSON.stringify(data)}`);
  return data.idToken;
}

function docUrl(relPath) {
  return `http://${FIRESTORE_EMU}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${relPath}`;
}

async function startWp14Server({ nowMsFn = () => Date.UTC(2026, 11, 26, 10, 0, 0) } = {}) {
  const app = express();
  app.use(express.json({ limit: "5mb" }));
  registerWp14Routes(app, { verifyIdToken, nowMsFn });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("WP-14: firestore.rules enforces backupSnapshots deletionStatus='active' and denies delete/forge", async () => {
  await ensureWp14Users();
  const token = await signInWp14();

  // Valid active backupSnapshot create -> 200
  const okRes = await fetch(docUrl(`users/${WP14_UID}/backupSnapshots?documentId=bkp_1`), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      fields: {
        backupId: { stringValue: "bkp_1" },
        archiveFormatVersion: { stringValue: "2.0" },
        destinationId: { stringValue: "manual_download" },
        includesDocuments: { booleanValue: false },
        payloadSha256: { stringValue: "a".repeat(64) },
        sizeBytes: { integerValue: "512" },
        deletionStatus: { stringValue: "active" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
    }),
  });
  assert.equal(okRes.status, 200);

  // Forging deletionStatus: "deleted" on create MUST fail (403)
  const forgeRes = await fetch(docUrl(`users/${WP14_UID}/backupSnapshots?documentId=bkp_forge`), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      fields: {
        backupId: { stringValue: "bkp_forge" },
        archiveFormatVersion: { stringValue: "2.0" },
        destinationId: { stringValue: "manual_download" },
        includesDocuments: { booleanValue: false },
        payloadSha256: { stringValue: "a".repeat(64) },
        sizeBytes: { integerValue: "512" },
        deletionStatus: { stringValue: "deleted" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      },
    }),
  });
  assert.equal(forgeRes.status, 403);

  // Direct client delete of backupSnapshots/{id} MUST fail (403)
  const delRes = await fetch(docUrl(`users/${WP14_UID}/backupSnapshots/bkp_1`), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(delRes.status, 403);

  // WP14-R003: PATCH attempting to mutate backupSnapshots/bkp_1.deletionStatus -> "deleted" MUST fail (403)
  const patchForgeRes = await fetch(
    docUrl(`users/${WP14_UID}/backupSnapshots/bkp_1?updateMask.fieldPaths=deletionStatus`),
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        fields: {
          backupId: { stringValue: "bkp_1" },
          archiveFormatVersion: { stringValue: "2.0" },
          destinationId: { stringValue: "manual_download" },
          includesDocuments: { booleanValue: false },
          payloadSha256: { stringValue: "a".repeat(64) },
          sizeBytes: { integerValue: "512" },
          deletionStatus: { stringValue: "deleted" },
          schemaVersion: { integerValue: "2" },
          dataGeneration: { integerValue: "1" },
        },
      }),
    },
  );
  assert.equal(patchForgeRes.status, 403);
});

test("WP-14: export, dry-run restore preview (0 writes), and confirmed restore apply cleanly with isolation", async () => {
  await ensureWp14Users();
  const token = await signInWp14();
  const db = getFirestore(getAdminApp());
  const srv = await startWp14Server();

  try {
    // Seed multi-collection v2 dataset for WP14_UID + sentinel record for OTHER_UID
    await db.doc(`users/${WP14_UID}/profile/main`).set({
      displayName: "WP14 User",
      timezone: "Asia/Kolkata",
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${WP14_UID}/trackerDefinitions/tr1`).set({
      trackerId: "tr1",
      label: "Mood",
      currentVersion: 1,
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${WP14_UID}/trackerDefinitions/tr1/versions/1`).set({
      version: 1,
      valueKind: "rating",
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${WP14_UID}/dailyCheckins/2026-12-20`).set({
      date: new Date("2026-12-20T00:00:00Z"),
      dateCivil: "2026-12-20",
      sleepHours: 8,
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${WP14_UID}/healthRecords/2026-12-20_sleep`).set({
      metric: "sleep",
      numericValue: 8,
      sourceType: "daily_checkin",
      sourceId: "2026-12-20",
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${WP14_UID}/medicalReports/rep1`).set({
      reportTitle: "CBC",
      reportType: "blood_test",
      ocrStatus: "completed",
      verificationStatus: "verified",
      localFileId: "loc1",
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${WP14_UID}/medicalReports/rep1/results/row-0`).set({
      testName: "Hb",
      resultValue: "14.0",
      userVerified: true,
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${WP14_UID}/goals/g1`).set({
      title: "Walk",
      goalType: "exercise",
      currentVersion: 1,
      startDate: "2026-12-01",
      status: "active",
      progressValue: 30,
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${WP14_UID}/goals/g1/scheduleVersions/1`).set({
      version: 1,
      effectiveFrom: "2026-12-01",
      frequency: "daily",
      targetValue: 30,
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${WP14_UID}/goals/g1/periodLogs/2026-12`).set({
      monthKey: "2026-12",
      entries: { "2026-12-20": { state: "completed" } },
      schemaVersion: 2,
      dataGeneration: 1,
    });
    await db.doc(`users/${OTHER_UID}/dailyCheckins/2026-12-20`).set({
      dateCivil: "2026-12-20",
      sleepHours: 5,
      schemaVersion: 2,
      dataGeneration: 1,
    });

    // 1. Export
    const expRes = await fetch(`${srv.baseUrl}/api/backup/export`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(expRes.status, 200);
    const expBody = await expRes.json();
    assert.equal(expBody.ok, true);
    const archive = expBody.archive;
    assert.equal(archive.archiveFormatVersion, "2.0");
    assert.equal(archive.recordCounts.dailyCheckins, 1);
    assert.equal(archive.recordCounts.goals, 1);
    assert.equal(archive.recordCounts.medicalReports, 1);
    assert.equal(archive.recordCounts.trackerDefinitions, 1);

    // Clear WP14_UID user collections (simulate fresh recovery target, bump dataGeneration=2)
    for (const p of [
      `users/${WP14_UID}/profile/main`,
      `users/${WP14_UID}/trackerDefinitions/tr1/versions/1`,
      `users/${WP14_UID}/trackerDefinitions/tr1`,
      `users/${WP14_UID}/dailyCheckins/2026-12-20`,
      `users/${WP14_UID}/healthRecords/2026-12-20_sleep`,
      `users/${WP14_UID}/medicalReports/rep1/results/row-0`,
      `users/${WP14_UID}/medicalReports/rep1`,
      `users/${WP14_UID}/goals/g1/scheduleVersions/1`,
      `users/${WP14_UID}/goals/g1/periodLogs/2026-12`,
      `users/${WP14_UID}/goals/g1`,
    ]) {
      await db.doc(p).delete();
    }
    await db.doc(`users/${WP14_UID}/lifecycleState/main`).set({
      dataGeneration: 2,
      deletionState: "none",
    });

    // 2. Tampered checksum rejected on preview (400 CHECKSUM_MISMATCH)
    const badPrev = await fetch(`${srv.baseUrl}/api/backup/restore/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        archive: { ...archive, payloadSha256: "0".repeat(64) },
        mode: "merge_missing",
      }),
    });
    assert.equal(badPrev.status, 400);
    assert.equal((await badPrev.json()).code, "CHECKSUM_MISMATCH");

    // 3. Dry-run preview performs 0 writes and returns accurate diff counts
    const prevRes = await fetch(`${srv.baseUrl}/api/backup/restore/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ archive, mode: "merge_missing" }),
    });
    assert.equal(prevRes.status, 200);
    const prevBody = await prevRes.json();
    assert.equal(prevBody.preview.willCreate, 10);
    assert.equal(prevBody.preview.willUpdate, 0);
    assert.equal(prevBody.preview.willSkip, 0);
    assert.equal((await db.doc(`users/${WP14_UID}/dailyCheckins/2026-12-20`).get()).exists, false);

    // 4. Apply without confirmRestore: true MUST fail (400 CONFIRMATION_REQUIRED)
    const noConfirmRes = await fetch(`${srv.baseUrl}/api/backup/restore/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ archive, mode: "merge_missing", confirmRestore: false }),
    });
    assert.equal(noConfirmRes.status, 400);

    // 5. Confirmed apply restores all 10 documents with dataGeneration=2, leaves OTHER_UID untouched
    const applyRes = await fetch(`${srv.baseUrl}/api/backup/restore/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        archive: { ...archive, sourceUidHint: OTHER_UID },
        mode: "merge_missing",
        confirmRestore: true,
      }),
    });
    assert.equal(applyRes.status, 200);
    const applyBody = await applyRes.json();
    assert.equal(applyBody.applied.created, 10);
    assert.equal(applyBody.applied.dataGeneration, 2);

    const restoredCheckin = await db.doc(`users/${WP14_UID}/dailyCheckins/2026-12-20`).get();
    assert.equal(restoredCheckin.exists, true);
    assert.equal(restoredCheckin.data().sleepHours, 8);
    assert.equal(restoredCheckin.data().dataGeneration, 2);
    assert.equal(
      (await db.doc(`users/${WP14_UID}/goals/g1/scheduleVersions/1`).get()).exists,
      true,
    );
    assert.equal(
      (await db.doc(`users/${OTHER_UID}/dailyCheckins/2026-12-20`).get()).data().sleepHours,
      5,
    );

    // 6. Idempotent re-apply in merge_missing skips all 10
    const reapplyRes = await fetch(`${srv.baseUrl}/api/backup/restore/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ archive, mode: "merge_missing", confirmRestore: true }),
    });
    assert.equal(reapplyRes.status, 200);
    const reapplyBody = await reapplyRes.json();
    assert.equal(reapplyBody.applied.created, 0);
    assert.equal(reapplyBody.applied.skipped, 10);

    // 7. WP14-R003: unsafe/traversal doc IDs rejected with 400 INVALID_ARCHIVE_SCHEMA
    const canonical = (v) =>
      Array.isArray(v)
        ? v.map(canonical)
        : v && typeof v === "object"
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .filter((k) => v[k] !== undefined)
                .map((k) => [k, canonical(v[k])]),
            )
          : v;
    const shaOf = (c) => createHash("sha256").update(JSON.stringify(canonical(c))).digest("hex");

    for (const badId of ["../lifecycleState/main", "foo/bar"]) {
      const badCols = {
        ...archive.collections,
        dailyCheckins: [{ id: badId, sleepHours: 7 }],
      };
      const badArchive = { ...archive, collections: badCols, payloadSha256: shaOf(badCols) };
      const badPrevRes = await fetch(`${srv.baseUrl}/api/backup/restore/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ archive: badArchive, mode: "merge_missing" }),
      });
      assert.equal(badPrevRes.status, 400);
      assert.equal((await badPrevRes.json()).code, "INVALID_ARCHIVE_SCHEMA");
    }

    // 8. WP14-R003: overwrite_matching previews willUpdate > 0, overwrites existing check-in, and ignores injected lifecycleState
    const modCols = {
      ...archive.collections,
      lifecycleState: { dataGeneration: 999, deletionState: "deleting" },
      dailyCheckins: [{ id: "2026-12-20", dateCivil: "2026-12-20", sleepHours: 9 }],
    };
    const modArchive = { ...archive, collections: modCols, payloadSha256: shaOf(modCols) };
    const owPrev = await fetch(`${srv.baseUrl}/api/backup/restore/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ archive: modArchive, mode: "overwrite_matching" }),
    });
    assert.equal(owPrev.status, 200);
    const owPrevBody = await owPrev.json();
    assert.ok(owPrevBody.preview.willUpdate > 0);

    const owApply = await fetch(`${srv.baseUrl}/api/backup/restore/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ archive: modArchive, mode: "overwrite_matching", confirmRestore: true }),
    });
    assert.equal(owApply.status, 200);
    assert.equal(
      (await db.doc(`users/${WP14_UID}/dailyCheckins/2026-12-20`).get()).data().sleepHours,
      9,
    );
    const liveLc = (await db.doc(`users/${WP14_UID}/lifecycleState/main`).get()).data();
    assert.equal(liveLc.dataGeneration, 2);
    assert.equal(liveLc.deletionState, "none");
  } finally {
    await srv.close();
  }
});
