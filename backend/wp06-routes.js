import { getFirestore } from "firebase-admin/firestore";
import { getAdminApp, verifyIdToken } from "./firebase-admin.js";
import { safeLog, sendSafeError } from "./safe-logger.js";

export const DEFAULT_CONSENTS = Object.freeze({
  aiCheckin: false,
  remoteOcr: false,
  assistantChat: false,
  voice: false,
  webSearch: false,
  docBackup: false,
});

function normalizeDisplayName(displayName, email) {
  const raw = String(displayName || "").trim() || String(email || "").split("@")[0] || "";
  const cleaned = raw.trim();
  if (cleaned.length >= 2) return cleaned.slice(0, 60);
  return "HealthGuardian User";
}

function normalizeTimezone(tz) {
  const candidate = String(tz || "").trim();
  if (candidate.length >= 1 && candidate.length <= 64) return candidate;
  return "Asia/Kolkata";
}

export function registerWp06Routes(targetApp, deps = {}) {
  const getAdmin = deps.getAdminApp ?? getAdminApp;
  const verifyToken = deps.verifyIdToken ?? verifyIdToken;
  const getDb = deps.getDb ?? (() => (getAdmin() ? getFirestore(getAdmin()) : null));
  const nowFn = deps.nowFn ?? (() => new Date().toISOString());

  targetApp.post("/api/account/bootstrap", async (req, res) => {
    try {
      const token = /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1];
      if (!token) return sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in to initialize account.");
      if (!getAdmin() && !deps.verifyIdToken) {
        return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Account bootstrap service is unavailable.");
      }

      const user = await verifyToken(token);
      if (!user?.uid) return sendSafeError(res, 401, "UNAUTHENTICATED", "Sign in to initialize account.");

      const db = getDb();
      if (!db) {
        return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Database service is unavailable.");
      }

      const uid = user.uid;
      const email = String(user.email || req.body?.email || `${uid}@example.invalid`).slice(0, 160);
      const safeName = normalizeDisplayName(req.body?.displayName ?? user.name, email);
      const tz = normalizeTimezone(req.body?.timezone);
      const now = nowFn();

      const rootRef = db.collection("users").doc(uid);
      const lifecycleRef = rootRef.collection("lifecycleState").doc("main");
      const checkpointRef = rootRef.collection("migrationCheckpoint").doc("main");
      const profileRef = rootRef.collection("profile").doc("main");
      const healthProfileRef = rootRef.collection("healthProfile").doc("main");

      const result = await db.runTransaction(async (tx) => {
        const [rootSnap, lifecycleSnap, checkpointSnap, profileSnap, hpSnap] = await Promise.all([
          tx.get(rootRef),
          tx.get(lifecycleRef),
          tx.get(checkpointRef),
          tx.get(profileRef),
          tx.get(healthProfileRef),
        ]);

        const lifecycleData = lifecycleSnap.exists ? lifecycleSnap.data() || {} : {};
        const activeGeneration =
          typeof lifecycleData.dataGeneration === "number" ? lifecycleData.dataGeneration : 1;
        const deletionState =
          typeof lifecycleData.deletionState === "string" ? lifecycleData.deletionState : "none";

        if (!lifecycleSnap.exists) {
          tx.set(lifecycleRef, {
            dataGeneration: activeGeneration,
            deletionState,
            minAcceptedTime: now,
            schemaVersion: 2,
            updatedAt: now,
          });
        }

        if (!checkpointSnap.exists) {
          tx.set(checkpointRef, {
            status: "pending",
            schemaVersion: 2,
            lastMigratedDate: null,
            updatedAt: now,
          });
        }

        const rootData = rootSnap.exists ? rootSnap.data() || {} : {};
        const nextSchemaVersion =
          typeof rootData.schemaVersion === "number" && rootData.schemaVersion >= 2
            ? rootData.schemaVersion
            : 2;

        if (!rootSnap.exists) {
          tx.set(rootRef, {
            uid,
            email,
            displayName: safeName,
            role: "user",
            accountStatus: "active",
            schemaVersion: 2,
            adultConfirmed: true,
            createdAt: now,
            updatedAt: now,
            lastActiveAt: now,
          });
        } else {
          tx.update(rootRef, {
            schemaVersion: nextSchemaVersion,
            lastActiveAt: now,
            updatedAt: now,
          });
        }

        if (!profileSnap.exists) {
          const parts = safeName.split(/\s+/);
          tx.set(profileRef, {
            firstName: (parts[0] || "User").slice(0, 60),
            lastName: (parts.slice(1).join(" ") || "Account").slice(0, 60),
            preferredLanguage: "en",
            timezone: tz,
            trustedDeviceDefault: false,
            schemaVersion: 2,
            dataGeneration: activeGeneration,
            updatedAt: now,
          });
        }

        if (!hpSnap.exists) {
          tx.set(healthProfileRef, {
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
          const existingHp = hpSnap.data() || {};
          const existingConsents =
            existingHp.consents && typeof existingHp.consents === "object"
              ? existingHp.consents
              : {};
          const mergedConsents = {
            aiCheckin: existingConsents.aiCheckin === true,
            remoteOcr: existingConsents.remoteOcr === true,
            assistantChat: existingConsents.assistantChat === true,
            voice: existingConsents.voice === true,
            webSearch: existingConsents.webSearch === true,
            docBackup: existingConsents.docBackup === true,
          };
          const needsBackfill =
            !existingHp.consents ||
            Object.keys(DEFAULT_CONSENTS).some((k) => typeof existingConsents[k] !== "boolean") ||
            typeof existingHp.consentRevision !== "number" ||
            typeof existingHp.schemaVersion !== "number" ||
            existingHp.schemaVersion < 2 ||
            typeof existingHp.dataGeneration !== "number";

          if (needsBackfill) {
            tx.set(
              healthProfileRef,
              {
                ...existingHp,
                consents: mergedConsents,
                consentRevision:
                  typeof existingHp.consentRevision === "number" ? existingHp.consentRevision : 0,
                schemaVersion: 2,
                dataGeneration: activeGeneration,
                updatedAt: now,
              },
              { merge: true },
            );
          }
        }

        return {
          uid,
          dataGeneration: activeGeneration,
          deletionState,
          schemaVersion: nextSchemaVersion,
        };
      });

      safeLog("info", "account_bootstrap_completed", { uid });
      return res.status(200).json({ ok: true, ...result });
    } catch (err) {
      safeLog("error", "account_bootstrap_failed", {
        code: err?.code || "BOOTSTRAP_ERROR",
      });
      return sendSafeError(res, 503, "SERVICE_UNAVAILABLE", "Account bootstrap failed.");
    }
  });
}
