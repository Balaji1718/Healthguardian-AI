export const DEFAULT_CONSENTS = Object.freeze({
  aiCheckin: false,
  remoteOcr: false,
  assistantChat: false,
  voice: false,
  webSearch: false,
  docBackup: false,
});

export interface BootstrapStoreAdapter {
  getDoc(path: string): Promise<{ exists: boolean; data?: Record<string, unknown> | undefined }>;
  setDoc(path: string, data: Record<string, unknown>): Promise<void>;
  updateDoc(path: string, patch: Record<string, unknown>): Promise<void>;
}

export interface BootstrapUserInput {
  uid: string;
  email: string;
  displayName: string;
  timezone?: string;
  nowIso?: string;
}

const activeBootstraps = new Map<string, Promise<void>>();

/**
 * Idempotent, concurrency-safe account bootstrap (WP-06).
 * - Initializes missing v2 root, profile, healthProfile (all consents false),
 *   lifecycleState/main, and migrationCheckpoint/main.
 * - Never overwrites existing profile/consent choices or resets active
 *   deletionState / migrationCheckpoint states.
 */
export function bootstrapUserAccount(
  store: BootstrapStoreAdapter,
  input: BootstrapUserInput,
): Promise<void> {
  if (!input.uid) {
    return Promise.reject(new Error("Authenticated uid is required for account bootstrap."));
  }
  const existing = activeBootstraps.get(input.uid);
  if (existing) return existing;

  const run = runBootstrap(store, input).finally(() => {
    activeBootstraps.delete(input.uid);
  });
  activeBootstraps.set(input.uid, run);
  return run;
}

function normalizeDisplayName(displayName: string, email: string): string {
  const candidate = (displayName || email.split("@")[0] || "").trim();
  if (candidate.length >= 2) return candidate.slice(0, 60);
  return "HealthGuardian User";
}

async function runBootstrap(
  store: BootstrapStoreAdapter,
  input: BootstrapUserInput,
): Promise<void> {
  const { uid, email } = input;
  const safeDisplayName = normalizeDisplayName(input.displayName, email);
  const now = input.nowIso ?? new Date().toISOString();
  const tz = (
    input.timezone ||
    (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "") ||
    "Asia/Kolkata"
  ).slice(0, 64);

  // 1. User root
  const rootPath = `users/${uid}`;
  const rootSnap = await store.getDoc(rootPath);
  if (!rootSnap.exists) {
    await store.setDoc(rootPath, {
      uid,
      email: email.slice(0, 160),
      displayName: safeDisplayName,
      role: "user",
      accountStatus: "active",
      schemaVersion: 2,
      adultConfirmed: true,
      createdAt: now,
      updatedAt: now,
      lastActiveAt: now,
    });
  } else {
    const existingRoot = rootSnap.data ?? {};
    const nextSchemaVersion =
      typeof existingRoot["schemaVersion"] === "number" && existingRoot["schemaVersion"] >= 2
        ? existingRoot["schemaVersion"]
        : 2;
    await store.updateDoc(rootPath, {
      schemaVersion: nextSchemaVersion,
      lastActiveAt: now,
      updatedAt: now,
    });
  }

  // 2. Server/bootstrap lifecycleState (never reset an existing deletionState or dataGeneration)
  const lifecyclePath = `users/${uid}/lifecycleState/main`;
  const lifecycleSnap = await store.getDoc(lifecyclePath);
  let activeGeneration = 1;
  if (!lifecycleSnap.exists) {
    await store.setDoc(lifecyclePath, {
      dataGeneration: 1,
      deletionState: "none",
      minAcceptedTime: now,
      schemaVersion: 2,
      updatedAt: now,
    });
  } else if (typeof lifecycleSnap.data?.["dataGeneration"] === "number") {
    activeGeneration = lifecycleSnap.data["dataGeneration"];
  }

  // 3. Migration checkpoint (never reset an in_progress or completed checkpoint)
  const checkpointPath = `users/${uid}/migrationCheckpoint/main`;
  const checkpointSnap = await store.getDoc(checkpointPath);
  if (!checkpointSnap.exists) {
    await store.setDoc(checkpointPath, {
      status: "pending",
      schemaVersion: 2,
      lastMigratedDate: null,
      updatedAt: now,
    });
  }

  // 4. Personal profile (preserve existing user fields)
  const profilePath = `users/${uid}/profile/main`;
  const profileSnap = await store.getDoc(profilePath);
  if (!profileSnap.exists) {
    await store.setDoc(profilePath, {
      firstName: (safeDisplayName.split(/\s+/)[0] || "User").slice(0, 60),
      lastName: (safeDisplayName.split(/\s+/).slice(1).join(" ") || "Account").slice(0, 60),
      preferredLanguage: "en",
      timezone: tz,
      trustedDeviceDefault: false,
      schemaVersion: 2,
      dataGeneration: activeGeneration,
      updatedAt: now,
    });
  }

  // 5. Health profile & safe consent defaults (preserve existing consents & preferences)
  const healthProfilePath = `users/${uid}/healthProfile/main`;
  const hpSnap = await store.getDoc(healthProfilePath);
  if (!hpSnap.exists) {
    await store.setDoc(healthProfilePath, {
      knownConditions: [],
      allergies: [],
      familyHistory: [],
      currentMedications: [],
      healthPreferences: {},
      consents: { ...DEFAULT_CONSENTS },
      consentRevision: 0,
      schemaVersion: 2,
      dataGeneration: activeGeneration,
      updatedAt: now,
    });
  } else {
    const existingHp = hpSnap.data ?? {};
    const existingConsents =
      existingHp["consents"] && typeof existingHp["consents"] === "object"
        ? (existingHp["consents"] as Record<string, unknown>)
        : {};
    const mergedConsents = {
      aiCheckin: existingConsents["aiCheckin"] === true,
      remoteOcr: existingConsents["remoteOcr"] === true,
      assistantChat: existingConsents["assistantChat"] === true,
      voice: existingConsents["voice"] === true,
      webSearch: existingConsents["webSearch"] === true,
      docBackup: existingConsents["docBackup"] === true,
    };
    const needsBackfill =
      !existingHp["consents"] ||
      Object.keys(DEFAULT_CONSENTS).some((k) => typeof existingConsents[k] !== "boolean");
    if (needsBackfill) {
      await store.updateDoc(healthProfilePath, {
        consents: mergedConsents,
        consentRevision:
          typeof existingHp["consentRevision"] === "number" ? existingHp["consentRevision"] : 0,
        schemaVersion: 2,
        dataGeneration: activeGeneration,
        updatedAt: now,
      });
    }
  }
}
