import assert from "node:assert/strict";
import { test } from "node:test";
import { assertIsolatedTestEnv } from "../test-env-guard.mjs";
import { SYNTHETIC_RECORDS, SYNTHETIC_USERS } from "../synthetic-fixtures.mjs";

test("reads seeded synthetic users and health records from isolated emulators", async () => {
  const { projectId } = assertIsolatedTestEnv("emulator");
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;

  const authRes = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:query?key=fake-emulator-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
      body: JSON.stringify({ returnUserInfo: true }),
    },
  );
  assert.equal(authRes.status, 200);
  const authJson = await authRes.json();
  const seededEmails = (authJson.userInfo || []).map((u) => u.email).sort();
  assert.deepEqual(
    seededEmails,
    SYNTHETIC_USERS.map((u) => u.email).sort(),
  );

  for (const rec of SYNTHETIC_RECORDS) {
    const fsRes = await fetch(
      `http://${firestoreHost}/v1/projects/${projectId}/databases/(default)/documents/users/${rec.uid}/healthRecords/${rec.docId}`,
      { headers: { Authorization: "Bearer owner" } },
    );
    assert.equal(fsRes.status, 200);
    const fsJson = await fsRes.json();
    assert.equal(fsJson.fields.syntheticFixture.booleanValue, true);
  }
});
