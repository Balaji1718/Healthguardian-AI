import { assertIsolatedTestEnv, SYNTHETIC_PROJECT_ID } from "./test-env-guard.mjs";

export const SYNTHETIC_USERS = [
  {
    localId: "demo-user-a",
    email: "demo-user-a@example.test",
    password: "SyntheticTestPassword!1",
    displayName: "Synthetic User A",
    deletionState: "none",
  },
  {
    localId: "demo-user-b",
    email: "demo-user-b@example.test",
    password: "SyntheticTestPassword!2",
    displayName: "Synthetic User B",
    deletionState: "none",
  },
  {
    localId: "demo-user-deleting",
    email: "demo-user-deleting@example.test",
    password: "SyntheticTestPassword!3",
    displayName: "Synthetic Deleting User",
    deletionState: "wiping_health",
  },
  {
    localId: "demo-user-no-lifecycle",
    email: "demo-user-no-lifecycle@example.test",
    password: "SyntheticTestPassword!4",
    displayName: "Synthetic No Lifecycle User",
    deletionState: null,
  },
];

export const SYNTHETIC_RECORDS = [
  {
    uid: "demo-user-a",
    docId: "2026-01-15_bloodPressure",
    fields: {
      metric: { stringValue: "bloodPressure" },
      sourceType: { stringValue: "daily_checkin" },
      sourceId: { stringValue: "2026-01-15" },
      userVerified: { booleanValue: true },
      recordedCivilDate: { stringValue: "2026-01-15" },
      recordedTimezone: { stringValue: "Asia/Kolkata" },
      systolic: { integerValue: "118" },
      diastolic: { integerValue: "76" },
      schemaVersion: { integerValue: "2" },
      dataGeneration: { integerValue: "1" },
      syntheticFixture: { booleanValue: true },
    },
  },
  {
    uid: "demo-user-a",
    docId: "rep-1_row-1",
    fields: {
      metric: { stringValue: "hba1c" },
      sourceType: { stringValue: "medical_report" },
      sourceId: { stringValue: "rep-1" },
      userVerified: { booleanValue: true },
      numericValue: { doubleValue: 6.4 },
      unit: { stringValue: "%" },
      recordedCivilDate: { stringValue: "2026-01-15" },
      recordedTimezone: { stringValue: "Asia/Kolkata" },
      schemaVersion: { integerValue: "2" },
      dataGeneration: { integerValue: "1" },
      syntheticFixture: { booleanValue: true },
    },
  },
  {
    uid: "demo-user-b",
    docId: "2026-01-15_heartRate",
    fields: {
      metric: { stringValue: "heartRate" },
      sourceType: { stringValue: "daily_checkin" },
      recordedCivilDate: { stringValue: "2026-01-15" },
      recordedTimezone: { stringValue: "Asia/Kolkata" },
      value: { integerValue: "70" },
      schemaVersion: { integerValue: "2" },
      dataGeneration: { integerValue: "1" },
      syntheticFixture: { booleanValue: true },
    },
  },
];

function getEndpoints(env = process.env) {
  const { projectId } = assertIsolatedTestEnv("emulator", env);
  return {
    projectId: projectId || SYNTHETIC_PROJECT_ID,
    authHost: env.FIREBASE_AUTH_EMULATOR_HOST,
    firestoreHost: env.FIRESTORE_EMULATOR_HOST,
  };
}

async function seedDocOwner(firestoreHost, projectId, path, fields) {
  const res = await fetch(
    `http://${firestoreHost}/v1/projects/${projectId}/databases/(default)/documents/${path}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
      body: JSON.stringify({ fields }),
    },
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Failed to seed ${path}: ${res.status} ${body}`);
  }
}

async function fetchWithRetry(url, init, attempts = 2) {
  let lastErr;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fetch(url, {
        ...init,
        headers: { Connection: "close", ...(init?.headers || {}) },
      });
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  throw lastErr;
}

export async function clearSyntheticFixtures(env = process.env) {
  const { projectId, authHost, firestoreHost } = getEndpoints(env);

  const authRes = await fetchWithRetry(
    `http://${authHost}/emulator/v1/projects/${projectId}/accounts`,
    { method: "DELETE" },
  );
  if (!authRes.ok) {
    throw new Error(`Failed to clear Auth emulator: HTTP ${authRes.status}`);
  }

  const fsRes = await fetchWithRetry(
    `http://${firestoreHost}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    { method: "DELETE" },
  );
  if (!fsRes.ok) {
    throw new Error(`Failed to clear Firestore emulator: HTTP ${fsRes.status}`);
  }
}

export async function seedSyntheticFixtures(env = process.env) {
  const { projectId, authHost, firestoreHost } = getEndpoints(env);

  for (const user of SYNTHETIC_USERS) {
    const res = await fetch(
      `http://${authHost}/identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts?key=fake-emulator-key`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
        body: JSON.stringify({
          localId: user.localId,
          email: user.email,
          password: user.password,
          displayName: user.displayName,
        }),
      },
    );
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Failed to seed synthetic user ${user.localId}: ${res.status} ${body}`);
    }

    await seedDocOwner(firestoreHost, projectId, `users/${user.localId}`, {
      uid: { stringValue: user.localId },
      email: { stringValue: user.email },
      displayName: { stringValue: user.displayName },
      role: { stringValue: "user" },
      accountStatus: { stringValue: "active" },
      schemaVersion: { integerValue: "2" },
      adultConfirmed: { booleanValue: true },
    });

    if (user.deletionState !== null) {
      await seedDocOwner(firestoreHost, projectId, `users/${user.localId}/lifecycleState/main`, {
        dataGeneration: { integerValue: "1" },
        deletionState: { stringValue: user.deletionState },
      });
    }
  }

  for (const rec of SYNTHETIC_RECORDS) {
    await seedDocOwner(
      firestoreHost,
      projectId,
      `users/${rec.uid}/healthRecords/${rec.docId}`,
      rec.fields,
    );
  }
}
