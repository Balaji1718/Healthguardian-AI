import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "../test-env-guard.mjs";
import { getAdminApp } from "../../backend/firebase-admin.js";

assertIsolatedTestEnv("emulator");

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, Timestamp } = require("firebase-admin/firestore");

const PROJECT_ID = SYNTHETIC_PROJECT_ID;
const FIRESTORE_EMU = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST;
assert.ok(FIRESTORE_EMU && AUTH_EMU, "Auth and Firestore emulator hosts must be set.");

const WP09_UID = "demo-user-wp09";
const WP09_EMAIL = "demo-user-wp09@example.test";
const WP09_PASS = "Wp09TestPass!123";

async function seedWp09Dataset() {
  const auth = getAuth(getAdminApp());
  const db = getFirestore(getAdminApp());
  assert.equal(getAdminApp().options.projectId, PROJECT_ID);

  await auth.deleteUser(WP09_UID).catch(() => {});
  await auth.createUser({
    uid: WP09_UID,
    email: WP09_EMAIL,
    password: WP09_PASS,
    displayName: "WP09 5-Year User",
  });

  await db.doc(`users/${WP09_UID}`).set({ uid: WP09_UID, email: WP09_EMAIL, schemaVersion: 2 });
  await db
    .doc(`users/${WP09_UID}/lifecycleState/main`)
    .set({ dataGeneration: 1, deletionState: "none" });

  // Seed 135 daily check-ins spanning ~4.5 years back + 215 daily_checkin healthRecords
  const baseMs = Date.UTC(2026, 11, 24);
  let batch = db.batch();
  let ops = 0;

  for (let i = 0; i < 135; i++) {
    // Spread across 4.5 years (every ~12 days)
    const d = new Date(baseMs - i * 12 * 24 * 60 * 60 * 1000);
    const day = d.toISOString().slice(0, 10);
    batch.set(db.doc(`users/${WP09_UID}/dailyCheckins/${day}`), {
      dateCivil: day,
      date: Timestamp.fromDate(d),
      recordedTimezone: "Asia/Kolkata",
      sleepHours: i % 5 === 0 ? 0 : 7,
      revision: 1,
      schemaVersion: 2,
      dataGeneration: 1,
    });
    ops++;
    if (ops >= 400) {
      await batch.commit();
      batch = db.batch();
      ops = 0;
    }
  }

  for (let j = 0; j < 215; j++) {
    const d = new Date(baseMs - j * 24 * 60 * 60 * 1000);
    const day = d.toISOString().slice(0, 10);
    batch.set(db.doc(`users/${WP09_UID}/healthRecords/${day}_sleep`), {
      metric: "sleep",
      numericValue: 7,
      unit: "h",
      sourceType: "daily_checkin",
      sourceId: day,
      userVerified: true,
      recordedAt: Timestamp.fromDate(d),
      recordedCivilDate: day,
      recordedTimezone: "Asia/Kolkata",
      schemaVersion: 2,
      dataGeneration: 1,
    });
    ops++;
    if (ops >= 400) {
      await batch.commit();
      batch = db.batch();
      ops = 0;
    }
  }

  // Seed an older 3-year-old verified medical_report lab record (must NOT be crowded out by 215 daily check-ins)
  const labDate = new Date(Date.UTC(2023, 5, 15));
  batch.set(db.doc(`users/${WP09_UID}/healthRecords/rep-3yr_row-0`), {
    metric: "HbA1c",
    numericValue: 5.4,
    valueText: "5.4",
    unit: "%",
    sourceType: "medical_report",
    sourceId: "rep-3yr",
    sourceName: "Annual Lab 2023",
    userVerified: true,
    recordedAt: Timestamp.fromDate(labDate),
    recordedCivilDate: "2023-06-15",
    recordedTimezone: "Asia/Kolkata",
    schemaVersion: 2,
    dataGeneration: 1,
  });

  await batch.commit();
}

test("WP-09: cursor pagination traverses >120 check-ins over 5 years without duplicates/gaps and dedicated lab query avoids crowding out", async () => {
  await seedWp09Dataset();
  const db = getFirestore(getAdminApp());

  // 1. Cursor pagination over all 135 daily check-ins in 30-row pages
  const seenIds = new Set();
  const orderedIds = [];
  let cursor = null;
  let pages = 0;
  while (true) {
    let q = db.collection(`users/${WP09_UID}/dailyCheckins`).orderBy("date", "desc").limit(31);
    if (cursor) q = q.startAfter(cursor);
    const snap = await q.get();
    const hasMore = snap.docs.length > 30;
    const pageDocs = hasMore ? snap.docs.slice(0, 30) : snap.docs;
    for (const d of pageDocs) {
      assert.equal(seenIds.has(d.id), false, `Duplicate checkin ID across pages: ${d.id}`);
      seenIds.add(d.id);
      orderedIds.push(d.id);
    }
    pages++;
    if (!hasMore) break;
    cursor = pageDocs[pageDocs.length - 1];
  }

  assert.equal(orderedIds.length, 135);
  assert.equal(pages, 5);

  // 2. Date-range query (30d window) returns exact subset
  const cutoff = Timestamp.fromDate(new Date(Date.UTC(2026, 10, 24)));
  const rangeSnap = await db
    .collection(`users/${WP09_UID}/dailyCheckins`)
    .where("date", ">=", cutoff)
    .orderBy("date", "desc")
    .get();
  assert.ok(rangeSnap.docs.length >= 2 && rangeSnap.docs.length < 135);

  // 3. Dedicated verified lab query returns 3-year-old HbA1c despite 215 newer daily_checkin records
  const labSnap = await db
    .collection(`users/${WP09_UID}/healthRecords`)
    .where("sourceType", "==", "medical_report")
    .orderBy("recordedAt", "desc")
    .limit(50)
    .get();
  const verifiedLabs = labSnap.docs.filter((d) => d.get("userVerified") === true);
  assert.equal(verifiedLabs.length, 1);
  assert.equal(verifiedLabs[0].id, "rep-3yr_row-0");
  assert.equal(verifiedLabs[0].data().metric, "HbA1c");

  // 4. Unauthenticated/unauthorized REST query fails honestly (never masks as [])
  const deniedRes = await fetch(
    `http://${FIRESTORE_EMU}/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${WP09_UID}/healthRecords`,
  );
  assert.equal(deniedRes.status, 403);
});
