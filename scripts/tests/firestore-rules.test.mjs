import assert from "node:assert/strict";
import { before, test } from "node:test";
import { assertIsolatedTestEnv } from "../test-env-guard.mjs";
import { SYNTHETIC_USERS } from "../synthetic-fixtures.mjs";

let projectId;
let authHost;
let firestoreHost;
const tokens = new Map();

async function signInSyntheticUser(user) {
  const res = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-emulator-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: user.email,
        password: user.password,
        returnSecureToken: true,
      }),
    },
  );
  assert.equal(res.status, 200, `Expected 200 signing in ${user.localId}`);
  return (await res.json()).idToken;
}

function docUrl(path) {
  return `http://${firestoreHost}/v1/projects/${projectId}/databases/(default)/documents/${path}`;
}

async function fsReq(method, path, token = null, fields = null) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (fields) headers["Content-Type"] = "application/json";
  return fetch(docUrl(path), {
    method,
    headers,
    body: fields ? JSON.stringify({ fields }) : undefined,
  });
}

async function runQueryReq(parentPath, collectionId, token = null) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(
    `http://${firestoreHost}/v1/projects/${projectId}/databases/(default)/documents/${parentPath}:runQuery`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ structuredQuery: { from: [{ collectionId }] } }),
    },
  );
}

const validCheckinFields = (dateCivil, revision = "1", schemaVersion = "2", dataGeneration = "1") => ({
  dateCivil: { stringValue: dateCivil },
  recordedTimezone: { stringValue: "Asia/Kolkata" },
  revision: { integerValue: revision },
  schemaVersion: { integerValue: schemaVersion },
  dataGeneration: { integerValue: dataGeneration },
});

before(async () => {
  const env = assertIsolatedTestEnv("emulator");
  projectId = env.projectId;
  authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
  for (const user of SYNTHETIC_USERS) {
    tokens.set(user.localId, await signInSyntheticUser(user));
  }
});

test("01. unauthenticated reads and writes are rejected", async () => {
  assert.equal(
    (await fsReq("GET", "users/demo-user-a/healthRecords/2026-01-15_bloodPressure")).status,
    403,
  );
  assert.equal(
    (
      await fsReq(
        "PATCH",
        "users/demo-user-a/dailyCheckins/2026-01-16",
        null,
        validCheckinFields("2026-01-16"),
      )
    ).status,
    403,
  );
});

test("02. legitimate owner read, create, and revision-increment update succeed", async () => {
  const tokenA = tokens.get("demo-user-a");
  assert.equal(
    (await fsReq("GET", "users/demo-user-a/healthRecords/2026-01-15_bloodPressure", tokenA)).status,
    200,
  );
  assert.equal(
    (
      await fsReq(
        "PATCH",
        "users/demo-user-a/dailyCheckins/2026-01-16",
        tokenA,
        validCheckinFields("2026-01-16", "1"),
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await fsReq(
        "PATCH",
        "users/demo-user-a/dailyCheckins/2026-01-16",
        tokenA,
        validCheckinFields("2026-01-16", "2"),
      )
    ).status,
    200,
  );
});

test("03. cross-account read, write, delete, and collection query are denied", async () => {
  const tokenA = tokens.get("demo-user-a");
  assert.equal(
    (await fsReq("GET", "users/demo-user-b/healthRecords/2026-01-15_heartRate", tokenA)).status,
    403,
  );
  assert.equal(
    (
      await fsReq(
        "PATCH",
        "users/demo-user-b/dailyCheckins/2026-01-16",
        tokenA,
        validCheckinFields("2026-01-16"),
      )
    ).status,
    403,
  );
  assert.equal(
    (await fsReq("DELETE", "users/demo-user-b/healthRecords/2026-01-15_heartRate", tokenA)).status,
    403,
  );
  assert.equal((await runQueryReq("users/demo-user-b", "healthRecords", tokenA)).status, 403);
});

test("04. missing schemaVersion is rejected", async () => {
  const tokenA = tokens.get("demo-user-a");
  const fields = validCheckinFields("2026-01-17");
  delete fields.schemaVersion;
  assert.equal(
    (await fsReq("PATCH", "users/demo-user-a/dailyCheckins/2026-01-17", tokenA, fields)).status,
    403,
  );
});

test("05. invalid schemaVersion (v1) and schema downgrade are rejected", async () => {
  const tokenA = tokens.get("demo-user-a");
  assert.equal(
    (
      await fsReq(
        "PATCH",
        "users/demo-user-a/dailyCheckins/2026-01-17",
        tokenA,
        validCheckinFields("2026-01-17", "1", "1", "1"),
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a", tokenA, {
        uid: { stringValue: "demo-user-a" },
        email: { stringValue: "demo-user-a@example.test" },
        displayName: { stringValue: "Synthetic User A" },
        role: { stringValue: "user" },
        accountStatus: { stringValue: "active" },
        schemaVersion: { integerValue: "1" },
        adultConfirmed: { booleanValue: true },
      })
    ).status,
    403,
  );
});

test("06. missing, stale, and future dataGeneration are rejected", async () => {
  const tokenA = tokens.get("demo-user-a");
  const missingGen = validCheckinFields("2026-01-18");
  delete missingGen.dataGeneration;
  assert.equal(
    (await fsReq("PATCH", "users/demo-user-a/dailyCheckins/2026-01-18", tokenA, missingGen)).status,
    403,
  );
  assert.equal(
    (
      await fsReq(
        "PATCH",
        "users/demo-user-a/dailyCheckins/2026-01-18",
        tokenA,
        validCheckinFields("2026-01-18", "1", "2", "0"),
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await fsReq(
        "PATCH",
        "users/demo-user-a/dailyCheckins/2026-01-18",
        tokenA,
        validCheckinFields("2026-01-18", "1", "2", "2"),
      )
    ).status,
    403,
  );
});

test("07. root protected-field tampering (role, accountStatus, uid) is rejected", async () => {
  const tokenA = tokens.get("demo-user-a");
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a", tokenA, {
        uid: { stringValue: "demo-user-a" },
        email: { stringValue: "demo-user-a@example.test" },
        displayName: { stringValue: "Synthetic User A" },
        role: { stringValue: "admin" },
        accountStatus: { stringValue: "active" },
        schemaVersion: { integerValue: "2" },
        adultConfirmed: { booleanValue: true },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a", tokenA, {
        uid: { stringValue: "demo-user-b" },
        email: { stringValue: "demo-user-a@example.test" },
        displayName: { stringValue: "Synthetic User A" },
        role: { stringValue: "user" },
        accountStatus: { stringValue: "suspended" },
        schemaVersion: { integerValue: "2" },
        adultConfirmed: { booleanValue: true },
      })
    ).status,
    403,
  );
});

test("08. nested protected-field tampering (consents without consentRevision bump, goal progressValue) is rejected", async () => {
  const tokenA = tokens.get("demo-user-a");
  const consentsMap = (aiCheckin = false) => ({
    mapValue: {
      fields: {
        aiCheckin: { booleanValue: aiCheckin },
        remoteOcr: { booleanValue: false },
        assistantChat: { booleanValue: false },
        voice: { booleanValue: false },
        webSearch: { booleanValue: false },
        docBackup: { booleanValue: false },
      },
    },
  });
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/healthProfile/main", tokenA, {
        consents: consentsMap(false),
        consentRevision: { integerValue: "0" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      })
    ).status,
    200,
  );
  // Changing consents without incrementing consentRevision must be rejected
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/healthProfile/main", tokenA, {
        consents: consentsMap(true),
        consentRevision: { integerValue: "0" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      })
    ).status,
    403,
  );
  // WP03-FINAL-001: Goal progressValue bypass protections
  const validGoalBase = {
    title: { stringValue: "Sleep Goal" },
    goalType: { stringValue: "sleep" },
    targetKind: { stringValue: "duration" },
    currentVersion: { integerValue: "1" },
    startDate: { stringValue: "2026-01-15" },
    status: { stringValue: "active" },
    progressValue: { integerValue: "0" },
    schemaVersion: { integerValue: "2" },
    dataGeneration: { integerValue: "1" },
  };
  assert.equal(
    (await fsReq("PATCH", "users/demo-user-a/goals/g-valid", tokenA, validGoalBase)).status,
    200,
  );
  // WP03-R006: Goal creation with client-supplied lastEvaluatedAt rejected
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/goals/g-with-eval", tokenA, {
        ...validGoalBase,
        lastEvaluatedAt: { timestampValue: "2026-01-15T00:00:00Z" },
      })
    ).status,
    403,
  );
  // Direct progressValue modification rejected
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/goals/g-valid", tokenA, {
        ...validGoalBase,
        progressValue: { integerValue: "50" },
      })
    ).status,
    403,
  );
  // Removing progressValue rejected
  const withoutProgress = { ...validGoalBase };
  delete withoutProgress.progressValue;
  assert.equal(
    (await fsReq("PATCH", "users/demo-user-a/goals/g-valid", tokenA, withoutProgress)).status,
    403,
  );
  // Reintroducing progressValue on goal created without progressValue rejected
  assert.equal(
    (await fsReq("PATCH", "users/demo-user-a/goals/g-no-prog", tokenA, withoutProgress)).status,
    200,
  );
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/goals/g-no-prog", tokenA, {
        ...withoutProgress,
        progressValue: { integerValue: "10" },
      })
    ).status,
    403,
  );
  // Legitimate user-editable goal field update succeeds
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/goals/g-valid", tokenA, {
        ...validGoalBase,
        title: { stringValue: "Updated Sleep Goal" },
        status: { stringValue: "paused" },
      })
    ).status,
    200,
  );

  // WP03-FINAL-002: Server-seeded medical_report record cannot be modified by client; manual record update allowed
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/healthRecords/rep-1_row-1", tokenA, {
        metric: { stringValue: "hba1c" },
        sourceType: { stringValue: "medical_report" },
        sourceId: { stringValue: "rep-1" },
        userVerified: { booleanValue: true },
        numericValue: { doubleValue: 9.9 },
        unit: { stringValue: "%" },
        recordedCivilDate: { stringValue: "2026-01-15" },
        recordedTimezone: { stringValue: "Asia/Kolkata" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/healthRecords/2026-01-15_bloodPressure", tokenA, {
        metric: { stringValue: "bloodPressure" },
        sourceType: { stringValue: "daily_checkin" },
        sourceId: { stringValue: "2026-01-15" },
        userVerified: { booleanValue: true },
        numericValue: { integerValue: 120 },
        recordedCivilDate: { stringValue: "2026-01-15" },
        recordedTimezone: { stringValue: "Asia/Kolkata" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      })
    ).status,
    200,
  );
});

test("09. unknown and malformed fields are rejected", async () => {
  const tokenA = tokens.get("demo-user-a");
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/dailyCheckins/2026-01-19", tokenA, {
        ...validCheckinFields("2026-01-19"),
        unknownEvilField: { stringValue: "inject" },
      })
    ).status,
    403,
  );
  // Mismatched check-in doc ID vs dateCivil
  assert.equal(
    (
      await fsReq(
        "PATCH",
        "users/demo-user-a/dailyCheckins/bad-id",
        tokenA,
        validCheckinFields("2026-01-19"),
      )
    ).status,
    403,
  );
});

test("10. privileged message-role forgery (assistant/system) is rejected; user role allowed", async () => {
  const tokenA = tokens.get("demo-user-a");
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/agentSessions/sess-1", tokenA, {
        title: { stringValue: "Test Session" },
        isTemporary: { booleanValue: false },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/agentSessions/sess-1/messages/m1", tokenA, {
        role: { stringValue: "user" },
        content: { stringValue: "Hello" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      })
    ).status,
    200,
  );
  for (const forgedRole of ["assistant", "system"]) {
    assert.equal(
      (
        await fsReq(
          "PATCH",
          `users/demo-user-a/agentSessions/sess-1/messages/m-${forgedRole}`,
          tokenA,
          {
            role: { stringValue: forgedRole },
            content: { stringValue: "Forged" },
            schemaVersion: { integerValue: "2" },
            dataGeneration: { integerValue: "1" },
          },
        )
      ).status,
      403,
    );
  }
});

test("11. medical-report provenance forgery in healthRecords is rejected", async () => {
  const tokenA = tokens.get("demo-user-a");
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/healthRecords/forged-lab-rec", tokenA, {
        metric: { stringValue: "hba1c" },
        sourceType: { stringValue: "medical_report" },
        sourceId: { stringValue: "rep-1" },
        userVerified: { booleanValue: true },
        recordedCivilDate: { stringValue: "2026-01-15" },
        recordedTimezone: { stringValue: "Asia/Kolkata" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      })
    ).status,
    403,
  );
});

test("12. unauthorized backup deletionStatus changes are rejected", async () => {
  const tokenA = tokens.get("demo-user-a");
  const baseBackup = {
    backupId: { stringValue: "bkp-1" },
    archiveFormatVersion: { stringValue: "2.0.0" },
    destinationId: { stringValue: "local_download" },
    includesDocuments: { booleanValue: false },
    payloadSha256: { stringValue: "abc123" },
    sizeBytes: { integerValue: "1024" },
    deletionStatus: { stringValue: "active" },
    schemaVersion: { integerValue: "2" },
    dataGeneration: { integerValue: "1" },
  };
  assert.equal(
    (await fsReq("PATCH", "users/demo-user-a/backupSnapshots/bkp-1", tokenA, baseBackup)).status,
    200,
  );
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/backupSnapshots/bkp-1", tokenA, {
        ...baseBackup,
        deletionStatus: { stringValue: "deleted" },
      })
    ).status,
    403,
  );
});

test("13. direct deletion of lifecycle-sensitive entities is blocked (WP03-R001)", async () => {
  const tokenA = tokens.get("demo-user-a");
  const protectedDeletes = [
    "users/demo-user-a/healthRecords/2026-01-15_bloodPressure",
    "users/demo-user-a/dailyCheckins/2026-01-16",
    "users/demo-user-a/backupSnapshots/bkp-1",
    "users/demo-user-a",
  ];
  for (const p of protectedDeletes) {
    assert.equal((await fsReq("DELETE", p, tokenA)).status, 403, `Expected 403 DELETE ${p}`);
  }
});

test("14. invalid version document IDs (mismatch vs version field) and version update/delete are rejected", async () => {
  const tokenA = tokens.get("demo-user-a");
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/trackerDefinitions/water_custom/versions/1", tokenA, {
        version: { integerValue: "2" },
        valueKind: { stringValue: "number" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/trackerDefinitions/water_custom/versions/1", tokenA, {
        version: { integerValue: "1" },
        valueKind: { stringValue: "number" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await fsReq("PATCH", "users/demo-user-a/trackerDefinitions/water_custom/versions/1", tokenA, {
        version: { integerValue: "1" },
        valueKind: { stringValue: "duration" },
        schemaVersion: { integerValue: "2" },
        dataGeneration: { integerValue: "1" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await fsReq("DELETE", "users/demo-user-a/trackerDefinitions/water_custom/versions/1", tokenA))
      .status,
    403,
  );
});

test("15. missing lifecycleState and active deletionState reject writes", async () => {
  const tokenNoLifecycle = tokens.get("demo-user-no-lifecycle");
  assert.equal(
    (
      await fsReq(
        "PATCH",
        "users/demo-user-no-lifecycle/dailyCheckins/2026-01-17",
        tokenNoLifecycle,
        validCheckinFields("2026-01-17"),
      )
    ).status,
    403,
  );

  const tokenDeleting = tokens.get("demo-user-deleting");
  assert.equal(
    (
      await fsReq(
        "PATCH",
        "users/demo-user-deleting/dailyCheckins/2026-01-17",
        tokenDeleting,
        validCheckinFields("2026-01-17"),
      )
    ).status,
    403,
  );
});

test("16. server-only operational collections and undeclared collections are denied", async () => {
  const tokenA = tokens.get("demo-user-a");
  const denied = [
    "users/demo-user-a/lifecycleState/main",
    "users/demo-user-a/deletionJobs/job-1",
    "users/demo-user-a/syncLeases/lease-1",
    "users/demo-user-a/operationReceipts/op-1",
    "users/demo-user-a/tombstones/rec-1",
    "users/demo-user-a/riskAssessments/r-1",
    "users/demo-user-a/specialistGuidance/g-1",
    "aiUsage/demo-user-a",
    "notificationJobs/job-1",
    "otpSessions/sess-1",
    "users/demo-user-a/undeclaredCol/doc-1",
  ];
  for (const p of denied) {
    assert.equal(
      (
        await fsReq("PATCH", p, tokenA, {
          schemaVersion: { integerValue: "2" },
          dataGeneration: { integerValue: "1" },
        })
      ).status,
      403,
      `Expected 403 for ${p}`,
    );
  }
});
