import {
  addDoc,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDocsFromCache,
  onSnapshot,
  limit as fbLimit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  Timestamp,
  writeBatch,
  runTransaction,
  type DocumentData,
  type CollectionReference,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { getDb } from "./config";
import { bootstrapUserAccount } from "./bootstrap";
import { exportLegacySnapshot, type LegacyCollectionName } from "./legacySnapshot";
import { trackQueuedOperation } from "@/features/checkin/pending";
import {
  assessmentsCol,
  backupSnapshotsCol,
  checkinsCol,
  goalPeriodLogsCol,
  goalScheduleVersionsCol,
  goalsCol,
  guidanceCol,
  deviceTokensCol,
  healthProfileDoc,
  messagesCol,
  notificationsCol,
  profileDoc,
  recordsCol,
  reportsCol,
  resultsCol,
  sessionsCol,
  supportCol,
  trackerDefinitionsCol,
  trackerVersionsCol,
  userDoc,
} from "./paths";
import {
  goalMetricUnitCompatible,
  goalPeriodLogEntrySchema,
  goalScheduleRevisionSchema,
  goalSchema,
  trackerDefinitionInputSchema,
} from "@/core/validation/schemas";
import type {
  AgentMessage,
  AgentSession,
  AppNotification,
  DailyCheckin,
  Goal,
  GoalComparator,
  GoalFrequency,
  GoalPeriodLog,
  GoalPeriodLogEntry,
  GoalScheduleVersion,
  GoalStatus,
  GoalTargetKind,
  HealthProfile,
  HealthRecord,
  MedicalReport,
  MedicalResult,
  TrackerDefinition,
  TrackerDefinitionWithVersion,
  TrackerVersion,
  Profile,
  RiskAssessment,
  SpecialistGuidance,
  SupportRequest,
  UserRoot,
} from "@/models";
import { syncAdaptiveNotifications } from "../notifications/adaptive";

/** Firestore rejects `undefined`; unknown values must be omitted, never faked as 0. */
export function clean<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

const map = <T>(d: QueryDocumentSnapshot<DocumentData>) => ({ id: d.id, ...(d.data() as T) });

export const toDate = (v: unknown): Date | null => {
  if (!v) return null;
  if (v instanceof Date) return v;
  if (v instanceof Timestamp) return v.toDate();
  if (typeof v === "object" && v !== null && "seconds" in (v as Record<string, unknown>)) {
    return new Date(((v as { seconds: number }).seconds ?? 0) * 1000);
  }
  if (typeof v === "string" || typeof v === "number") {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
};

/* ------------------------------- user root ------------------------------- */

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  return code === "permission-denied" || code === "PERMISSION_DENIED";
}

function isServerManagedBootstrapPath(path: string): boolean {
  return path.includes("/lifecycleState/") || path.includes("/migrationCheckpoint/");
}

export async function ensureUserRoot(uid: string, email: string, displayName: string) {
  // Prefer authoritative backend bootstrap transaction so server-only lifecycleState and
  // migrationCheckpoint are initialized atomically under least-privilege firestore.rules.
  const currentUser = typeof getAuth === "function" ? getAuth().currentUser : null;
  if (currentUser && currentUser.uid === uid && typeof fetch === "function") {
    const idToken = await currentUser.getIdToken();
    const res = await fetch("/api/account/bootstrap", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        email,
        displayName,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
      }),
    });
    if (res.ok) return;
    // WP06-OBS-002: Surface explicit bootstrap failure instead of silently falling through to restricted client writes
    throw new Error(`ACCOUNT_BOOTSTRAP_FAILED: Account bootstrap failed (${res.status}).`);
  }

  const db = getDb();
  await bootstrapUserAccount(
    {
      async getDoc(path: string) {
        try {
          const snap = await getDoc(doc(db, path));
          return {
            exists: snap.exists(),
            data: snap.exists() ? (snap.data() as Record<string, unknown>) : undefined,
          };
        } catch (err) {
          if (isServerManagedBootstrapPath(path) && isPermissionDeniedError(err)) {
            return { exists: false };
          }
          throw err;
        }
      },
      async setDoc(path: string, data: Record<string, unknown>) {
        try {
          await setDoc(doc(db, path), data);
        } catch (err) {
          // Server-only lifecycle/migration docs are initialized by trusted backend endpoints when client writes are restricted.
          if (isServerManagedBootstrapPath(path) && isPermissionDeniedError(err)) {
            return;
          }
          throw err;
        }
      },
      async updateDoc(path: string, patch: Record<string, unknown>) {
        try {
          await updateDoc(doc(db, path), patch);
        } catch (err) {
          if (isServerManagedBootstrapPath(path) && isPermissionDeniedError(err)) {
            return;
          }
          throw err;
        }
      },
    },
    { uid, email, displayName },
  );
}

export async function exportOwnerLegacySnapshot(uid: string) {
  const db = getDb();
  const singleDocReader = async (path: string) => {
    const snap = await getDoc(doc(db, path));
    return snap.exists() ? [{ id: snap.id, ...snap.data() }] : [];
  };
  const colReader = async (colRef: CollectionReference<DocumentData>) => {
    const snap = await getDocs(colRef);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  };
  const collectionMap: Record<LegacyCollectionName, () => Promise<Array<Record<string, unknown>>>> =
    {
      userRoot: () => singleDocReader(`users/${uid}`),
      profile: () => singleDocReader(`users/${uid}/profile/main`),
      healthProfile: () => singleDocReader(`users/${uid}/healthProfile/main`),
      lifecycleState: () => singleDocReader(`users/${uid}/lifecycleState/main`),
      migrationCheckpoint: () => singleDocReader(`users/${uid}/migrationCheckpoint/main`),
      dailyCheckins: () => colReader(checkinsCol(uid)),
      healthRecords: () => colReader(recordsCol(uid)),
      medicalReports: () => colReader(reportsCol(uid)),
      goals: () => colReader(goalsCol(uid)),
      riskAssessments: () => colReader(assessmentsCol(uid)),
      specialistGuidance: () => colReader(guidanceCol(uid)),
      notifications: () => colReader(notificationsCol(uid)),
      supportRequests: () => colReader(supportCol(uid)),
      agentSessions: () => colReader(sessionsCol(uid)),
    };

  return exportLegacySnapshot(uid, {
    readCollection: async (_ownerUid, name) => collectionMap[name](),
  });
}

export async function getUserRoot(uid: string): Promise<UserRoot | null> {
  const snap = await getDoc(userDoc(uid));
  return snap.exists() ? (snap.data() as UserRoot) : null;
}

export async function saveDeviceToken(uid: string, token: string) {
  await setDoc(
    doc(deviceTokensCol(uid), token),
    clean({ token, platform: "web", updatedAt: serverTimestamp() }),
    { merge: true },
  );
}

/* -------------------------------- profile -------------------------------- */

export async function getProfile(uid: string): Promise<Profile | null> {
  const snap = await getDoc(profileDoc(uid));
  return snap.exists() ? (snap.data() as Profile) : null;
}

export async function saveProfile(uid: string, data: Partial<Profile>) {
  await setDoc(profileDoc(uid), clean({ ...data, updatedAt: serverTimestamp() }), { merge: true });
}

export async function getHealthProfile(uid: string): Promise<HealthProfile | null> {
  const snap = await getDoc(healthProfileDoc(uid));
  return snap.exists() ? (snap.data() as HealthProfile) : null;
}

export async function saveHealthProfile(uid: string, data: Partial<HealthProfile>) {
  await setDoc(healthProfileDoc(uid), clean({ ...data, updatedAt: serverTimestamp() }), {
    merge: true,
  });
}

/* ------------------------------- check-ins -------------------------------- */

export const checkinIdForDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export async function getCheckin(uid: string, id: string): Promise<DailyCheckin | null> {
  const snap = await getDoc(doc(checkinsCol(uid), id));
  return snap.exists() ? { id: snap.id, ...(snap.data() as DailyCheckin) } : null;
}

/** Single unified atomic check-in commit path (saveCheckin retired under WP-07 DEC-034). */
function commitDay(uid: string, date: Date, data: Partial<DailyCheckin>, metadata: DocumentData) {
  const id = checkinIdForDate(date);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
  const batch = writeBatch(getDb());
  batch.set(
    doc(checkinsCol(uid), id),
    clean({
      ...data,
      date: Timestamp.fromDate(date),
      dateCivil: id,
      recordedTimezone: tz,
      schemaVersion: 2,
      ...metadata,
      updatedAt: serverTimestamp(),
    }),
    { merge: true },
  );
  syncCheckinToHealthRecords(batch, uid, id, date, data);
  return batch.commit();
}

export async function acquireSyncLease(idToken: string) {
  const res = await fetch("/api/sync/session-lease", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
  });
  const body = (await res.json()) as {
    ok: boolean;
    lease?: Record<string, unknown>;
    error?: string;
  };
  if (!res.ok || !body.ok || !body.lease) {
    throw new Error(body.error || `Sync lease request failed (${res.status}).`);
  }
  return body.lease;
}

export async function commitQueuedCheckin(
  idToken: string,
  input: {
    operationId: string;
    syncLeaseId: string;
    baseGeneration: number;
    day: string;
    occurrenceId?: string;
    recordedTimezone: string;
    payload: Record<string, unknown>;
    baseFieldValues?: Record<string, unknown>;
  },
) {
  const res = await fetch("/api/sync/commit-checkin", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(input),
  });
  const body = (await res.json()) as {
    ok: boolean;
    status?: string;
    code?: string;
    idempotent?: boolean;
    conflictingFields?: string[];
  };
  return { statusCode: res.status, ...body };
}

const ALLOWED_SYNC_PAYLOAD_KEYS = new Set([
  "sleepHours",
  "waterGlasses",
  "exerciseMinutes",
  "exerciseType",
  "foodQuality",
  "weightKg",
  "symptoms",
  "tags",
  "wellbeing",
  "systolicBP",
  "diastolicBP",
  "bloodGlucose",
  "bloodGlucoseUnit",
  "glucoseContext",
  "notes",
  "customValues",
  "fieldProvenance",
  "source",
  "verificationStatus",
]);

function sanitizeCheckinSyncPayload(data: Partial<DailyCheckin>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(data)) {
    if (ALLOWED_SYNC_PAYLOAD_KEYS.has(key) && val !== undefined) {
      out[key] = val;
    }
  }
  return out;
}

interface CachedSyncLease {
  leaseId: string;
  dataGeneration: number;
  expiresAtMs: number;
}

export async function getOrAcquireSyncLease(
  uid: string,
  idToken: string,
): Promise<CachedSyncLease> {
  const cacheKey = `hg.sync.lease.${uid}`;
  try {
    const raw = globalThis.localStorage?.getItem(cacheKey);
    if (raw) {
      const parsed = JSON.parse(raw) as CachedSyncLease;
      if (
        parsed &&
        typeof parsed.leaseId === "string" &&
        typeof parsed.dataGeneration === "number" &&
        typeof parsed.expiresAtMs === "number" &&
        Date.now() < parsed.expiresAtMs
      ) {
        return parsed;
      }
    }
  } catch {
    /* Fall through to server lease acquisition */
  }
  try {
    const fresh = (await acquireSyncLease(idToken)) as unknown as CachedSyncLease;
    try {
      globalThis.localStorage?.setItem(cacheKey, JSON.stringify(fresh));
    } catch {
      /* Optional cache */
    }
    return fresh;
  } catch (err) {
    // WP07-OBS-002: Surface clear typed error when offline without a cached sync lease
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    if (offline || err instanceof TypeError) {
      throw new Error(
        "OFFLINE_NO_LEASE: An initial online connection is required to initialize offline sync.",
      );
    }
    throw err;
  }
}

// Single unified runtime submission path: queues into durable UID-scoped hg-sync-queue
// with a server-issued DEC-034 syncLease and drains via POST /api/sync/commit-checkin.
export async function submitCheckin(
  uid: string,
  date: Date,
  data: Partial<DailyCheckin>,
  queued: (id: string, token: string) => void,
) {
  const id = checkinIdForDate(date);
  const currentUser = typeof getAuth === "function" ? getAuth().currentUser : null;
  if (currentUser && currentUser.uid === uid && typeof fetch === "function") {
    const idToken = await currentUser.getIdToken();
    const lease = await getOrAcquireSyncLease(uid, idToken);
    const rawOpId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `op_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`
        : `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
    const nowIso = new Date().toISOString();
    const payload = sanitizeCheckinSyncPayload(data);

    await trackQueuedOperation({
      uid,
      operationId: rawOpId,
      syncLeaseId: lease.leaseId,
      baseGeneration: lease.dataGeneration,
      entityType: "checkin",
      entityKey: `checkin_${id}`,
      day: id,
      ...(data.occurrenceId ? { occurrenceId: data.occurrenceId } : {}),
      recordedTimezone: tz,
      payload,
      status: "queued",
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    });
    return;
  }

  // Unit-test fallback when firebase/auth is mocked without a live Auth user
  const ref = doc(checkinsCol(uid), id);
  const token = doc(checkinsCol(uid)).id;
  let stop: () => void = () => {};
  const local = new Promise<void>((resolve) => {
    stop = onSnapshot(
      ref,
      { source: "cache", includeMetadataChanges: true },
      (snap) => {
        if (snap.metadata.hasPendingWrites && snap.get("clientWriteId") === token) resolve();
      },
      () => {
        /* The commit can still succeed without a cache listener. */
      },
    );
  });
  try {
    const committed = commitDay(uid, date, data, { clientWriteId: token });
    // After local acceptance the shell tracks the authoritative snapshot across navigation.
    await Promise.race([local, committed]);
    queued(id, token);
  } finally {
    stop();
  }
}

export function observeCheckin(
  uid: string,
  id: string,
  token: string,
  done: (data: DailyCheckin | null) => void,
) {
  const ref = doc(checkinsCol(uid), id);
  return onSnapshot(
    ref,
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.hasPendingWrites || snap.metadata.fromCache) return;
      done(snap.get("clientWriteId") === token ? (snap.data() as DailyCheckin) : null);
    },
    () => done(null),
  );
}

export async function refreshCheckin(uid: string, date: Date, data: Partial<DailyCheckin>) {
  // A blind merge must never replace an earlier creation timestamp on a cache miss.
  if (!data.createdAt && data.updatedAt) {
    const ref = doc(checkinsCol(uid), checkinIdForDate(date));
    void runTransaction(getDb(), async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists() && !snap.get("createdAt")) tx.update(ref, { createdAt: data.updatedAt });
    }).catch(() => console.warn("Check-in creation time unavailable"));
  }
  await syncCheckinToGoals(uid, date, data);

  // Proactive evaluation of adaptive notifications upon saving check-in
  try {
    const recentCheckins = await listCheckins(uid, 30);
    void syncAdaptiveNotifications(uid, recentCheckins).catch(console.warn);
  } catch (err) {
    console.warn("Adaptive notifications sync error:", err);
  }
}

export async function listCheckins(uid: string, max = 60): Promise<DailyCheckin[]> {
  const q = query(checkinsCol(uid), orderBy("date", "desc"), fbLimit(max));
  const snap = await (globalThis.navigator?.onLine === false ? getDocsFromCache(q) : getDocs(q));
  return snap.docs.map((d) => map<DailyCheckin>(d));
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: unknown | null;
  hasMore: boolean;
}

export async function listCheckinsPage(
  uid: string,
  options: {
    pageSize?: number;
    cursor?: unknown;
    startDate?: Date;
    endDate?: Date;
  } = {},
): Promise<PaginatedResult<DailyCheckin>> {
  const pageSize = Math.max(1, Math.min(options.pageSize ?? 30, 100));
  const constraints = [
    ...(options.startDate ? [where("date", ">=", Timestamp.fromDate(options.startDate))] : []),
    ...(options.endDate ? [where("date", "<=", Timestamp.fromDate(options.endDate))] : []),
    orderBy("date", "desc"),
    ...(options.cursor ? [startAfter(options.cursor)] : []),
    fbLimit(pageSize + 1),
  ];
  const q = query(checkinsCol(uid), ...constraints);
  const snap = await (globalThis.navigator?.onLine === false ? getDocsFromCache(q) : getDocs(q));
  const hasMore = snap.docs.length > pageSize;
  const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
  return {
    items: pageDocs.map((d) => map<DailyCheckin>(d)),
    nextCursor: hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
    hasMore,
  };
}

export async function listVerifiedLabRecordsPage(
  uid: string,
  options: {
    pageSize?: number;
    cursor?: unknown;
    startDate?: Date;
    endDate?: Date;
  } = {},
): Promise<PaginatedResult<HealthRecord>> {
  const pageSize = Math.max(1, Math.min(options.pageSize ?? 30, 100));
  const constraints = [
    where("sourceType", "==", "medical_report"),
    ...(options.startDate
      ? [where("recordedAt", ">=", Timestamp.fromDate(options.startDate))]
      : []),
    ...(options.endDate ? [where("recordedAt", "<=", Timestamp.fromDate(options.endDate))] : []),
    orderBy("recordedAt", "desc"),
    ...(options.cursor ? [startAfter(options.cursor)] : []),
    fbLimit(pageSize + 1),
  ];
  const q = query(recordsCol(uid), ...constraints);
  const snap = await (globalThis.navigator?.onLine === false ? getDocsFromCache(q) : getDocs(q));
  const hasMore = snap.docs.length > pageSize;
  const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
  return {
    items: pageDocs.map((d) => map<HealthRecord>(d)).filter((r) => r.userVerified === true),
    nextCursor: hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
    hasMore,
  };
}

/* ----------------------------- health records ----------------------------- */

function syncCheckinToHealthRecords(
  batch: ReturnType<typeof writeBatch>,
  uid: string,
  checkinId: string,
  date: Date,
  data: Partial<DailyCheckin>,
) {
  const metrics: Array<[string, number | null | undefined, string]> = [
    ["weight", data.weightKg, "kg"],
    ["sleep", data.sleepHours, "h"],
    ["water", data.waterGlasses, "glasses"],
    ["exercise", data.exerciseMinutes, "min"],
    ["glucose", data.bloodGlucose, data.bloodGlucoseUnit || ""],
    ["systolicBP", data.systolicBP, "mmHg"],
    ["diastolicBP", data.diastolicBP, "mmHg"],
  ];
  for (const [metric, value, unit] of metrics) {
    if (value === undefined) continue;
    const ref = doc(
      recordsCol(uid),
      data.occurrenceId ? `${checkinId}_${metric}_${data.occurrenceId}` : `${checkinId}_${metric}`,
    );
    if (value === null || Number.isNaN(value)) {
      // Deterministic record is purged if the metric was cleared to prevent stale records
      batch.delete(ref);
    } else {
      // Deterministic id => re-saving a check-in updates instead of duplicating.
      batch.set(ref, {
        metric,
        ...(data.occurrenceId ? { occurrenceId: data.occurrenceId } : {}),
        numericValue: value,
        unit,
        sourceType: "daily_checkin",
        ...(metric === "glucose" && { glucoseContext: data.glucoseContext ?? "unknown" }),
        ...(data.verificationStatus && { verificationStatus: data.verificationStatus }),
        sourceId: checkinId,
        recordedAt: Timestamp.fromDate(date),
        createdAt: serverTimestamp(),
      });
    }
  }
}

export async function listHealthRecords(
  uid: string,
  metric?: string,
  max = 200,
): Promise<HealthRecord[]> {
  const base = metric
    ? query(
        recordsCol(uid),
        where("metric", "==", metric),
        orderBy("recordedAt", "desc"),
        fbLimit(max),
      )
    : query(recordsCol(uid), orderBy("recordedAt", "desc"), fbLimit(max));
  const snap = await (globalThis.navigator?.onLine === false
    ? getDocsFromCache(base)
    : getDocs(base));
  return snap.docs.map((d) => map<HealthRecord>(d));
}

export async function addHealthRecord(uid: string, rec: HealthRecord, id?: string) {
  const payload = clean({ ...rec, createdAt: serverTimestamp() });
  if (id) await setDoc(doc(recordsCol(uid), id), payload);
  else await addDoc(recordsCol(uid), payload);
}

/* ----------------------------- medical reports ---------------------------- */

const REPORT_ALLOWED_FIELDS = new Set([
  "reportTitle",
  "reportType",
  "documentType",
  "reportDate",
  "laboratoryName",
  "uploadedAt",
  "ocrStatus",
  "verificationStatus",
  "verifiedAt",
  "localFileId",
  "pageCount",
  "notes",
  "schemaVersion",
  "dataGeneration",
]);

function pickReportFields(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (REPORT_ALLOWED_FIELDS.has(k) && v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

export async function createReport(uid: string, report: MedicalReport) {
  const dataGeneration = await readDataGeneration(uid);
  const payload = {
    ...pickReportFields(report as unknown as Record<string, unknown>),
    schemaVersion: 2,
    dataGeneration,
    uploadedAt: serverTimestamp(),
  };
  const ref = await addDoc(reportsCol(uid), payload);
  return ref.id;
}

export async function updateReport(uid: string, id: string, data: Partial<MedicalReport>) {
  const dataGeneration = await readDataGeneration(uid);
  const payload = {
    ...pickReportFields(data as unknown as Record<string, unknown>),
    schemaVersion: 2,
    dataGeneration,
  };
  await updateDoc(doc(reportsCol(uid), id), payload);
}

export async function getReport(uid: string, id: string): Promise<MedicalReport | null> {
  const snap = await getDoc(doc(reportsCol(uid), id));
  return snap.exists() ? { id: snap.id, ...(snap.data() as MedicalReport) } : null;
}

export async function listReports(uid: string, max = 50): Promise<MedicalReport[]> {
  const snap = await getDocs(query(reportsCol(uid), orderBy("uploadedAt", "desc"), fbLimit(max)));
  return snap.docs.map((d) => map<MedicalReport>(d));
}

export async function listReportsPage(
  uid: string,
  pageSize = 20,
  cursor?: QueryDocumentSnapshot<DocumentData>,
): Promise<{
  items: MedicalReport[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  const constraints = cursor
    ? [orderBy("uploadedAt", "desc"), startAfter(cursor), fbLimit(pageSize + 1)]
    : [orderBy("uploadedAt", "desc"), fbLimit(pageSize + 1)];
  const snap = await getDocs(query(reportsCol(uid), ...constraints));
  const hasMore = snap.docs.length > pageSize;
  const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
  return {
    items: pageDocs.map((d) => map<MedicalReport>(d)),
    nextCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1]! : null,
    hasMore,
  };
}

export async function deleteReport(_uid: string, id: string) {
  const currentUser = typeof getAuth === "function" ? getAuth().currentUser : null;
  const idToken = currentUser ? await currentUser.getIdToken() : null;
  if (!idToken) {
    throw new Error("Sign in to delete medical reports.");
  }
  const res = await fetch(`/api/reports/${encodeURIComponent(id)}/delete`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
  });
  const body = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || `Failed to delete medical report (${res.status}).`);
  }
}

export async function saveResult(
  uid: string,
  reportId: string,
  result: MedicalResult,
  id?: string,
) {
  const payload = clean({ ...result, createdAt: serverTimestamp() });
  if (id) {
    await setDoc(doc(resultsCol(uid, reportId), id), payload, { merge: true });
    return id;
  }
  const ref = await addDoc(resultsCol(uid, reportId), payload);
  return ref.id;
}

export async function listResults(uid: string, reportId: string): Promise<MedicalResult[]> {
  const snap = await getDocs(resultsCol(uid, reportId));
  return snap.docs.map((d) => map<MedicalResult>(d));
}

/** Only verified results are trusted by the risk engine and the agent. */
export async function listVerifiedResults(uid: string, reportId: string): Promise<MedicalResult[]> {
  return (await listResults(uid, reportId)).filter((r) => r.userVerified);
}

/**
 * Synchronizes verified medical report biomarkers into the canonical healthRecords collection
 * via the authenticated server transaction endpoint (supporting both initial verification and
 * post-verification re-verification per WP-12 / firestore.rules).
 */
export async function confirmReportResults(
  _uid: string,
  reportId: string,
  results: MedicalResult[],
) {
  for (const r of results) {
    if (!r.userVerified) throw new Error("Report row requires confirmation.");
  }
  const currentUser = typeof getAuth === "function" ? getAuth().currentUser : null;
  const idToken = currentUser ? await currentUser.getIdToken() : null;
  if (!idToken) {
    throw new Error("Sign in to confirm verified report results.");
  }
  const res = await fetch(`/api/reports/${encodeURIComponent(reportId)}/confirm`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ results }),
  });
  const body = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || `Failed to confirm report results (${res.status}).`);
  }
}

/**
 * Retrieves all user-verified medical lab results across all reports.
 * Reads directly from the canonical healthRecords store and propagates Firestore errors
 * honestly instead of masking failures as empty data (GAP-013).
 */
export async function listAllVerifiedResults(uid: string, max = 500): Promise<MedicalResult[]> {
  const q = query(
    recordsCol(uid),
    where("sourceType", "==", "medical_report"),
    orderBy("recordedAt", "desc"),
    fbLimit(max),
  );
  const snap = await getDocs(q);
  return snap.docs
    .filter((d) => d.get("userVerified") === true)
    .map((d) => {
      const data = d.data() as HealthRecord;
      return {
        id: d.id,
        testName: data.metric,
        resultValue: data.valueText ?? String(data.numericValue ?? ""),
        numericValue: data.numericValue ?? null,
        unit: data.unit ?? "",
        referenceLow: data.referenceLow ?? null,
        referenceHigh: data.referenceHigh ?? null,
        referenceText: data.referenceText ?? "",
        flag: data.flag ?? "unknown",
        userVerified: true,
        sourcePage: data.sourcePage ?? 1,
        verifiedAt: data.recordedAt ? toDate(data.recordedAt) : undefined,
        createdAt: data.createdAt ? toDate(data.createdAt) : undefined,
      };
    });
}

/* ---------------------------- risk assessments ---------------------------- */

export async function saveAssessment(uid: string, a: RiskAssessment) {
  const ref = await addDoc(assessmentsCol(uid), clean({ ...a, createdAt: serverTimestamp() }));
  return ref.id;
}

export async function listAssessments(uid: string, max = 20): Promise<RiskAssessment[]> {
  const snap = await getDocs(
    query(assessmentsCol(uid), orderBy("createdAt", "desc"), fbLimit(max)),
  );
  return snap.docs.map((d) => map<RiskAssessment>(d));
}

/* ---------------------------------- goals --------------------------------- */

async function createFromAction(
  collection: CollectionReference,
  payload: DocumentData,
  operationId?: string,
) {
  if (!operationId) return (await addDoc(collection, payload)).id;
  const ref = doc(collection, operationId);
  await runTransaction(getDb(), async (transaction) => {
    if (!(await transaction.get(ref)).exists()) transaction.set(ref, payload);
  });
  return ref.id;
}

export async function createGoal(
  uid: string,
  rawInput: {
    title: string;
    goalType: string;
    targetKind?: GoalTargetKind | undefined;
    targetValue: number;
    unit?: string | undefined;
    frequency: GoalFrequency;
    comparator?: GoalComparator | undefined;
    weekdays?: number[] | undefined;
    startDate: string;
    endDate?: string | undefined;
  },
  operationId?: string,
): Promise<string> {
  const parsed = goalSchema.parse(rawInput);
  const goalRef = operationId ? doc(goalsCol(uid), operationId) : doc(goalsCol(uid));
  if (operationId && (await getDoc(goalRef)).exists()) {
    return goalRef.id;
  }
  const dataGeneration = await readDataGeneration(uid);
  const verRef = doc(goalScheduleVersionsCol(uid, goalRef.id), "1");

  const goalDoc: Record<string, unknown> = {
    title: parsed.title,
    goalType: parsed.goalType,
    targetKind: parsed.targetKind,
    currentVersion: 1,
    startDate: parsed.startDate,
    ...(parsed.endDate ? { endDate: parsed.endDate } : {}),
    status: "active",
    progressValue: 0,
    schemaVersion: 2,
    dataGeneration,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const verDoc: Record<string, unknown> = {
    version: 1,
    effectiveFrom: parsed.startDate,
    frequency: parsed.frequency,
    ...(parsed.weekdays && parsed.weekdays.length > 0 ? { weekdays: parsed.weekdays } : {}),
    targetValue: parsed.targetValue,
    unit: parsed.unit?.trim() ? parsed.unit.trim() : null,
    comparator: parsed.comparator,
    schemaVersion: 2,
    dataGeneration,
    createdAt: serverTimestamp(),
  };

  const batch = writeBatch(getDb());
  batch.set(goalRef, goalDoc);
  batch.set(verRef, verDoc);
  await batch.commit();
  return goalRef.id;
}

export async function updateGoal(uid: string, id: string, data: Partial<Goal>) {
  if (typeof getDb !== "function") {
    await updateDoc(doc(goalsCol(uid), id), clean({ ...data, updatedAt: serverTimestamp() }));
    return;
  }
  // Strip progressValue & lastEvaluatedAt so client metadata updates never violate WP03-FINAL-001 / WP03-R006
  const safeData = { ...data };
  delete (safeData as Record<string, unknown>)["progressValue"];
  delete (safeData as Record<string, unknown>)["lastEvaluatedAt"];
  const dataGeneration = await readDataGeneration(uid);
  await updateDoc(
    doc(goalsCol(uid), id),
    clean({ ...safeData, dataGeneration, updatedAt: serverTimestamp() }),
  );
}

export async function setGoalStatus(uid: string, goalId: string, status: GoalStatus) {
  const dataGeneration = await readDataGeneration(uid);
  await updateDoc(doc(goalsCol(uid), goalId), {
    status,
    dataGeneration,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteGoal(uid: string, id: string) {
  // Client delete is blocked by firestore.rules (allow delete: if false); archive instead.
  await setGoalStatus(uid, id, "archived");
}

export async function updateGoalSchedule(
  uid: string,
  goalId: string,
  rawRevision: {
    effectiveFrom: string;
    frequency: GoalFrequency;
    weekdays?: number[] | undefined;
    targetValue: number;
    unit?: string | undefined;
    comparator?: GoalComparator | undefined;
  },
): Promise<{ version: number }> {
  const parsed = goalScheduleRevisionSchema.parse(rawRevision);
  const dataGeneration = await readDataGeneration(uid);
  const goalRef = doc(goalsCol(uid), goalId);

  return runTransaction(getDb(), async (tx) => {
    const snap = await tx.get(goalRef);
    if (!snap.exists()) {
      throw new Error(`Goal '${goalId}' not found.`);
    }
    const current = snap.data() as Goal;
    if (!goalMetricUnitCompatible(current.goalType, parsed.unit)) {
      throw new Error(`Unit '${parsed.unit}' is incompatible with ${current.goalType}.`);
    }
    if (typeof current.startDate === "string" && parsed.effectiveFrom < current.startDate) {
      throw new Error(
        `Effective date (${parsed.effectiveFrom}) cannot precede routine start date (${current.startDate}).`,
      );
    }
    const nextVersion =
      (typeof current.currentVersion === "number" ? current.currentVersion : 1) + 1;
    const nextVerRef = doc(goalScheduleVersionsCol(uid, goalId), String(nextVersion));

    tx.set(nextVerRef, {
      version: nextVersion,
      effectiveFrom: parsed.effectiveFrom,
      frequency: parsed.frequency,
      ...(parsed.weekdays && parsed.weekdays.length > 0 ? { weekdays: parsed.weekdays } : {}),
      targetValue: parsed.targetValue,
      unit: parsed.unit?.trim() ? parsed.unit.trim() : null,
      comparator: parsed.comparator,
      schemaVersion: 2,
      dataGeneration,
      createdAt: serverTimestamp(),
    });

    tx.update(goalRef, {
      currentVersion: nextVersion,
      dataGeneration,
      updatedAt: serverTimestamp(),
    });

    return { version: nextVersion };
  });
}

export async function listGoalScheduleVersions(
  uid: string,
  goalId: string,
): Promise<GoalScheduleVersion[]> {
  const snap = await getDocs(
    query(goalScheduleVersionsCol(uid, goalId), orderBy("version", "desc")),
  );
  return snap.docs.map((d) => map<GoalScheduleVersion>(d));
}

export async function listGoalPeriodLogs(uid: string, goalId: string): Promise<GoalPeriodLog[]> {
  const snap = await getDocs(goalPeriodLogsCol(uid, goalId));
  return snap.docs.map((d) => map<GoalPeriodLog>(d));
}

export async function upsertGoalPeriodLogEntry(
  uid: string,
  goalId: string,
  rawInput: {
    day: string;
    state: GoalPeriodLogEntry["state"];
    value?: number | null | undefined;
    note?: string | undefined;
  },
) {
  const monthKey = rawInput.day.slice(0, 7);
  const parsed = goalPeriodLogEntrySchema.parse({ ...rawInput, monthKey });
  const dataGeneration = await readDataGeneration(uid);
  const logRef = doc(goalPeriodLogsCol(uid, goalId), parsed.monthKey);

  await runTransaction(getDb(), async (tx) => {
    const snap = await tx.get(logRef);
    const existingEntries = snap.exists() ? ((snap.data() as GoalPeriodLog)?.entries ?? {}) : {};
    const nextEntries = {
      ...existingEntries,
      [parsed.day]: {
        state: parsed.state,
        ...(parsed.value != null ? { value: parsed.value } : {}),
        ...(parsed.note ? { note: parsed.note } : {}),
        updatedAt: new Date().toISOString(),
      },
    };
    tx.set(logRef, {
      monthKey: parsed.monthKey,
      entries: nextEntries,
      schemaVersion: 2,
      dataGeneration,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function evaluateGoalsOnServer(
  idToken: string,
  goalIds?: string[],
  todayCivil?: string,
) {
  const res = await fetch("/api/goals/evaluate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      ...(goalIds ? { goalIds } : {}),
      ...(todayCivil ? { todayCivil } : {}),
    }),
  });
  const body = (await res.json()) as { ok: boolean; error?: string; evaluated?: unknown[] };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || `Goal evaluation failed (${res.status}).`);
  }
  return body;
}

export async function listGoals(uid: string, max = 50): Promise<Goal[]> {
  const snap = await getDocs(query(goalsCol(uid), orderBy("createdAt", "desc"), fbLimit(max)));
  const goals = snap.docs.map((d) => map<Goal>(d));
  if (typeof getDb !== "function" || goals.length === 0) return goals;
  return Promise.all(
    goals.map(async (g) => {
      if (!g.id || typeof g.currentVersion !== "number") return g;
      try {
        const vSnap = await getDoc(
          doc(goalScheduleVersionsCol(uid, g.id), String(g.currentVersion)),
        );
        if (!vSnap.exists()) return g;
        const v = vSnap.data() as GoalScheduleVersion;
        return {
          ...g,
          frequency: v.frequency ?? g.frequency,
          targetValue: v.targetValue !== undefined ? v.targetValue : g.targetValue,
          unit: v.unit ?? g.unit,
          comparator: v.comparator ?? g.comparator,
          weekdays: v.weekdays ?? g.weekdays,
        };
      } catch {
        return g;
      }
    }),
  );
}

/**
 * Automatically updates active user goals based on logged check-in data.
 * Uses server-owned POST /api/goals/evaluate when authenticated (WP-11 / WP03-FINAL-001),
 * preserving the pure unit-test fallback for mocked tracking tests.
 */
export async function syncCheckinToGoals(uid: string, date: Date, data: Partial<DailyCheckin>) {
  try {
    const currentUser = typeof getAuth === "function" ? getAuth().currentUser : null;
    if (currentUser && currentUser.uid === uid && typeof fetch === "function") {
      const idToken = await currentUser.getIdToken();
      await evaluateGoalsOnServer(idToken);
      return;
    }

    const goals = await listGoals(uid, 50);
    const activeGoals = goals.filter((g) => g.status === "active");
    if (activeGoals.length === 0) return;

    let recentCheckins: Promise<DailyCheckin[]> | undefined;
    // Use local calendar days, not the last seven entries or a fixed number of hours.
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - 6);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (date >= tomorrow) return;
    const recentForGoals = () =>
      (recentCheckins ??= listCheckins(uid, 7).then((rows) =>
        rows.filter((row) => {
          const logged = toDate(row.date);
          return logged && logged >= start && logged < tomorrow;
        }),
      ));

    for (const goal of activeGoals) {
      if (goal.frequency === "daily" && date < today) continue;
      if (goal.frequency === "weekly" && date < start) continue;
      let updatedProgress: number | null = null;

      switch (goal.goalType) {
        case "exercise":
          if (data.exerciseMinutes != null && !Number.isNaN(data.exerciseMinutes)) {
            if (goal.frequency === "daily") {
              updatedProgress = data.exerciseMinutes;
            } else if (goal.frequency === "weekly") {
              const recent = await recentForGoals();
              const total = recent.reduce((sum, c) => sum + (c.exerciseMinutes || 0), 0);
              updatedProgress = total;
            } else {
              updatedProgress = data.exerciseMinutes;
            }
          }
          break;

        case "water":
          if (data.waterGlasses != null && !Number.isNaN(data.waterGlasses)) {
            if (goal.frequency === "daily") {
              updatedProgress = data.waterGlasses;
            } else if (goal.frequency === "weekly") {
              const recent = await recentForGoals();
              const total = recent.reduce((sum, c) => sum + (c.waterGlasses || 0), 0);
              updatedProgress = total;
            } else {
              updatedProgress = data.waterGlasses;
            }
          }
          break;

        case "sleep":
          if (data.sleepHours != null && !Number.isNaN(data.sleepHours)) {
            if (goal.frequency === "daily") {
              updatedProgress = data.sleepHours;
            } else if (goal.frequency === "weekly") {
              const recent = await recentForGoals();
              const readings = recent
                .map((c) => c.sleepHours)
                .filter(
                  (hours): hours is number => typeof hours === "number" && Number.isFinite(hours),
                );
              if (!readings.length) break;
              const avg = readings.reduce((sum, hours) => sum + hours, 0) / readings.length;
              updatedProgress = Math.round(avg * 10) / 10;
            } else {
              updatedProgress = data.sleepHours;
            }
          }
          break;

        case "weight":
          if (data.weightKg != null && !Number.isNaN(data.weightKg)) {
            updatedProgress = data.weightKg;
          }
          break;

        case "checkin_consistency": {
          const recent = await recentForGoals();
          updatedProgress = goal.frequency === "daily" ? 1 : recent.length;
          break;
        }

        default:
          break;
      }

      if (updatedProgress !== null && goal.id) {
        const isCompleted =
          goal.targetValue != null &&
          goal.targetValue > 0 &&
          (goal.goalType === "weight"
            ? updatedProgress <= goal.targetValue
            : updatedProgress >= goal.targetValue);

        await updateGoal(uid, goal.id, {
          progressValue: updatedProgress,
          ...(isCompleted ? { status: "completed" } : {}),
        });
      }
    }
  } catch (err) {
    console.warn("Goals sync error:", err);
  }
}

/* ------------------------------ notifications ----------------------------- */

export async function createNotification(uid: string, n: AppNotification, operationId?: string) {
  const dataGeneration = await readDataGeneration(uid);
  return createFromAction(
    notificationsCol(uid),
    clean({ ...n, schemaVersion: 2, dataGeneration, createdAt: serverTimestamp() }),
    operationId,
  );
}

export async function listNotifications(uid: string, max = 50): Promise<AppNotification[]> {
  const snap = await getDocs(
    query(notificationsCol(uid), orderBy("createdAt", "desc"), fbLimit(max)),
  );
  return snap.docs.map((d) => map<AppNotification>(d));
}

export async function updateNotification(uid: string, id: string, data: Partial<AppNotification>) {
  const dataGeneration = await readDataGeneration(uid);
  await updateDoc(
    doc(notificationsCol(uid), id),
    clean({ ...data, schemaVersion: 2, dataGeneration }),
  );
}

export interface NotificationControlsConfig {
  enabled: boolean;
  pushEnabled: boolean;
  quietHoursEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  timezone: string;
  dailyReminderTime: string;
  maxPerDay: number;
}

export async function fetchNotificationControls(
  idToken: string,
): Promise<NotificationControlsConfig> {
  const res = await fetch("/api/notifications/controls", {
    method: "GET",
    headers: { Authorization: `Bearer ${idToken}` },
    signal: AbortSignal.timeout(10000),
  });
  const body = (await res.json()) as {
    ok?: boolean;
    error?: string;
    controls?: NotificationControlsConfig;
  };
  if (!res.ok || !body.ok || !body.controls) {
    throw new Error(body.error || `Could not load notification controls (${res.status}).`);
  }
  return body.controls;
}

export async function saveNotificationControls(
  idToken: string,
  controls: NotificationControlsConfig,
): Promise<NotificationControlsConfig> {
  const res = await fetch("/api/notifications/controls", {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify(controls),
  });
  const body = (await res.json()) as {
    ok?: boolean;
    error?: string;
    controls?: NotificationControlsConfig;
  };
  if (!res.ok || !body.ok || !body.controls) {
    throw new Error(body.error || `Could not save notification controls (${res.status}).`);
  }
  return body.controls;
}

/* ----------------------------- agent sessions ----------------------------- */

export async function createSession(uid: string, s: AgentSession) {
  const dataGeneration = await readDataGeneration(uid);
  const title = (s.title || "New conversation").trim().slice(0, 80) || "New conversation";
  const expiresAt = Timestamp.fromDate(new Date(Date.now() + 90 * 24 * 60 * 60 * 1000));
  const ref = await addDoc(
    sessionsCol(uid),
    clean({
      title,
      isTemporary: false,
      messageCount: typeof s.messageCount === "number" ? s.messageCount : 0,
      expiresAt,
      schemaVersion: 2,
      dataGeneration,
      createdAt: serverTimestamp(),
      lastActivityAt: serverTimestamp(),
    }),
  );
  return ref.id;
}

export async function updateSession(uid: string, id: string, data: Partial<AgentSession>) {
  const dataGeneration = await readDataGeneration(uid);
  const patch: Record<string, unknown> = {
    isTemporary: false,
    schemaVersion: 2,
    dataGeneration,
    lastActivityAt: serverTimestamp(),
  };
  if (typeof data.title === "string" && data.title.trim()) {
    patch["title"] = data.title.trim().slice(0, 80);
  }
  if (typeof data.messageCount === "number") {
    patch["messageCount"] = data.messageCount;
  }
  await updateDoc(doc(sessionsCol(uid), id), patch);
}

export async function listSessions(uid: string, max = 25): Promise<AgentSession[]> {
  const snap = await getDocs(
    query(sessionsCol(uid), orderBy("lastActivityAt", "desc"), fbLimit(max)),
  );
  return snap.docs.map((d) => map<AgentSession>(d));
}

export async function addMessage(
  uid: string,
  sessionId: string,
  m: AgentMessage & { operationId?: string | undefined },
) {
  const dataGeneration = await readDataGeneration(uid);
  const content = (m.content || "").trim().slice(0, 8000);
  const ref = await addDoc(
    messagesCol(uid, sessionId),
    clean({
      role: "user",
      content,
      operationId: m.operationId,
      schemaVersion: 2,
      dataGeneration,
      createdAt: serverTimestamp(),
    }),
  );
  return ref.id;
}

/** Bounded history: never load an unlimited conversation. */
export async function listMessages(
  uid: string,
  sessionId: string,
  max = 50,
): Promise<AgentMessage[]> {
  const snap = await getDocs(
    query(messagesCol(uid, sessionId), orderBy("createdAt", "asc"), fbLimit(max)),
  );
  return snap.docs.map((d) => map<AgentMessage>(d));
}

export async function persistAssistantReplyOnServer(
  idToken: string,
  sessionId: string,
  input: { content: string; operationId: string },
) {
  const res = await fetch(`/api/assistant/sessions/${encodeURIComponent(sessionId)}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify(input),
  });
  const body = (await res.json()) as {
    ok?: boolean;
    duplicate?: boolean;
    messageId?: string;
    error?: string;
  };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || `Could not save assistant reply (${res.status}).`);
  }
  return body;
}

export async function deleteAssistantSessionOnServer(idToken: string, sessionId: string) {
  const res = await fetch(`/api/assistant/sessions/${encodeURIComponent(sessionId)}/delete`, {
    method: "POST",
    headers: { Authorization: `Bearer ${idToken}` },
    signal: AbortSignal.timeout(10000),
  });
  const body = (await res.json()) as { ok?: boolean; deleted?: boolean; error?: string };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || `Could not delete assistant session (${res.status}).`);
  }
  return body;
}

export async function recordConfirmedActionOnServer(
  idToken: string,
  input: { actionName: string; operationId: string; sessionId?: string | undefined },
) {
  const res = await fetch("/api/assistant/actions/confirm", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify(input),
  });
  const body = (await res.json()) as {
    ok?: boolean;
    duplicate?: boolean;
    receiptId?: string;
    error?: string;
  };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || `Could not confirm assistant action (${res.status}).`);
  }
  return body;
}

/* --------------------------- specialist guidance -------------------------- */

export async function createGuidance(uid: string, g: SpecialistGuidance) {
  const ref = await addDoc(guidanceCol(uid), clean({ ...g, createdAt: serverTimestamp() }));
  return ref.id;
}

export async function listGuidance(uid: string, max = 30): Promise<SpecialistGuidance[]> {
  const snap = await getDocs(query(guidanceCol(uid), orderBy("createdAt", "desc"), fbLimit(max)));
  return snap.docs.map((d) => map<SpecialistGuidance>(d));
}

export async function acknowledgeGuidance(uid: string, id: string) {
  await updateDoc(doc(guidanceCol(uid), id), { userAcknowledged: true });
}

/* ---------------------------- support requests ---------------------------- */

export async function createSupportRequest(
  uid: string,
  r: SupportRequest & { category?: string | undefined; subject?: string | undefined },
  operationId?: string,
) {
  const dataGeneration = await readDataGeneration(uid);
  const category = (r.category || r.type || "general").trim().slice(0, 80) || "general";
  const subject =
    (r.subject || r.reason || "Support request").trim().slice(0, 200) || "Support request";
  const message =
    (r.message || r.reason || "Support request").trim().slice(0, 4000) || "Support request";
  return createFromAction(
    supportCol(uid),
    clean({
      category,
      subject,
      message,
      status: "open",
      schemaVersion: 2,
      dataGeneration,
      createdAt: serverTimestamp(),
    }),
    operationId,
  );
}

export async function listSupportRequests(uid: string, max = 30): Promise<SupportRequest[]> {
  const snap = await getDocs(query(supportCol(uid), orderBy("createdAt", "desc"), fbLimit(max)));
  return snap.docs.map((d) => map<SupportRequest>(d));
}

export async function updateSupportRequest(uid: string, id: string, data: Partial<SupportRequest>) {
  await updateDoc(doc(supportCol(uid), id), clean({ ...data, updatedAt: serverTimestamp() }));
}

/* --------------------- custom trackers & versions (WP-10) ------------------ */

async function readDataGeneration(uid: string): Promise<number> {
  if (typeof getDb !== "function") return 1;
  const lcSnap = await getDoc(doc(getDb(), "users", uid, "lifecycleState", "main"));
  const gen = lcSnap.exists() ? lcSnap.get("dataGeneration") : 1;
  return typeof gen === "number" && Number.isInteger(gen) && gen >= 1 ? gen : 1;
}

export async function listTrackerVersions(
  uid: string,
  trackerId: string,
): Promise<TrackerVersion[]> {
  const snap = await getDocs(query(trackerVersionsCol(uid, trackerId), orderBy("version", "desc")));
  return snap.docs.map((d) => map<TrackerVersion>(d));
}

export async function listTrackerDefinitions(uid: string): Promise<TrackerDefinitionWithVersion[]> {
  const snap = await getDocs(query(trackerDefinitionsCol(uid), orderBy("label", "asc")));
  const defs = snap.docs.map((d) => map<TrackerDefinition>(d));
  const out: TrackerDefinitionWithVersion[] = [];
  for (const def of defs) {
    const vSnap = await getDoc(
      doc(trackerVersionsCol(uid, def.trackerId), String(def.currentVersion)),
    );
    if (!vSnap.exists()) continue;
    out.push({
      definition: def,
      activeVersion: map<TrackerVersion>(vSnap),
    });
  }
  return out;
}

export async function createTrackerDefinition(
  uid: string,
  rawInput: {
    trackerId: string;
    label: string;
    description?: string | null | undefined;
    valueKind: TrackerVersion["valueKind"];
    unit?: string | null | undefined;
    scaleMin?: number | null | undefined;
    scaleMax?: number | null | undefined;
    categories?: string[] | null | undefined;
    allowMultiplePerDay?: boolean | undefined;
    isSensitive?: boolean | undefined;
  },
): Promise<TrackerDefinitionWithVersion> {
  const parsed = trackerDefinitionInputSchema.parse(rawInput);
  const dataGeneration = await readDataGeneration(uid);
  const defRef = doc(trackerDefinitionsCol(uid), parsed.trackerId);
  const verRef = doc(trackerVersionsCol(uid, parsed.trackerId), "1");

  const existing = await getDoc(defRef);
  if (existing.exists()) {
    throw new Error(`Tracker '${parsed.trackerId}' already exists.`);
  }

  const cleanCategories =
    parsed.valueKind === "categorical"
      ? Array.from(new Set((parsed.categories ?? []).map((c) => c.trim()).filter(Boolean)))
      : null;

  const defDoc: Record<string, unknown> = {
    trackerId: parsed.trackerId,
    label: parsed.label,
    description: parsed.description?.trim() ? parsed.description.trim() : null,
    currentVersion: 1,
    isStandard: false,
    isSensitive: Boolean(parsed.isSensitive),
    visible: true,
    archived: false,
    schemaVersion: 2,
    dataGeneration,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const verDoc: Record<string, unknown> = {
    version: 1,
    valueKind: parsed.valueKind,
    unit: parsed.unit?.trim() ? parsed.unit.trim() : null,
    scaleMin: parsed.valueKind === "rating" ? (parsed.scaleMin ?? 1) : null,
    scaleMax: parsed.valueKind === "rating" ? (parsed.scaleMax ?? 5) : null,
    categories: cleanCategories,
    allowMultiplePerDay: Boolean(parsed.allowMultiplePerDay),
    schemaVersion: 2,
    dataGeneration,
    createdAt: serverTimestamp(),
  };

  const batch = writeBatch(getDb());
  batch.set(defRef, defDoc);
  batch.set(verRef, verDoc);
  await batch.commit();

  return {
    definition: {
      id: parsed.trackerId,
      trackerId: parsed.trackerId,
      label: parsed.label,
      description: defDoc["description"] as string | null,
      currentVersion: 1,
      isStandard: false,
      isSensitive: Boolean(parsed.isSensitive),
      visible: true,
      archived: false,
      schemaVersion: 2,
      dataGeneration,
    },
    activeVersion: {
      id: "1",
      version: 1,
      valueKind: parsed.valueKind,
      unit: verDoc["unit"] as string | null,
      scaleMin: verDoc["scaleMin"] as number | null,
      scaleMax: verDoc["scaleMax"] as number | null,
      categories: cleanCategories,
      allowMultiplePerDay: Boolean(parsed.allowMultiplePerDay),
      schemaVersion: 2,
      dataGeneration,
    },
  };
}

export async function updateTrackerDefinitionSchema(
  uid: string,
  trackerId: string,
  rawInput: {
    label: string;
    description?: string | null | undefined;
    valueKind: TrackerVersion["valueKind"];
    unit?: string | null | undefined;
    scaleMin?: number | null | undefined;
    scaleMax?: number | null | undefined;
    categories?: string[] | null | undefined;
    allowMultiplePerDay?: boolean | undefined;
    isSensitive?: boolean | undefined;
  },
): Promise<{ version: number }> {
  const parsed = trackerDefinitionInputSchema.parse({ ...rawInput, trackerId });
  const dataGeneration = await readDataGeneration(uid);
  const defRef = doc(trackerDefinitionsCol(uid), trackerId);

  const cleanCategories =
    parsed.valueKind === "categorical"
      ? Array.from(new Set((parsed.categories ?? []).map((c) => c.trim()).filter(Boolean)))
      : null;

  return runTransaction(getDb(), async (tx) => {
    const defSnap = await tx.get(defRef);
    if (!defSnap.exists()) {
      throw new Error(`Tracker '${trackerId}' not found.`);
    }
    const current = defSnap.data() as TrackerDefinition;
    const nextVersion =
      (typeof current.currentVersion === "number" ? current.currentVersion : 1) + 1;
    const nextVerRef = doc(trackerVersionsCol(uid, trackerId), String(nextVersion));

    tx.set(nextVerRef, {
      version: nextVersion,
      valueKind: parsed.valueKind,
      unit: parsed.unit?.trim() ? parsed.unit.trim() : null,
      scaleMin: parsed.valueKind === "rating" ? (parsed.scaleMin ?? 1) : null,
      scaleMax: parsed.valueKind === "rating" ? (parsed.scaleMax ?? 5) : null,
      categories: cleanCategories,
      allowMultiplePerDay: Boolean(parsed.allowMultiplePerDay),
      schemaVersion: 2,
      dataGeneration,
      createdAt: serverTimestamp(),
    });

    tx.update(defRef, {
      label: parsed.label,
      description: parsed.description?.trim() ? parsed.description.trim() : null,
      isSensitive: Boolean(parsed.isSensitive),
      currentVersion: nextVersion,
      dataGeneration,
      updatedAt: serverTimestamp(),
    });

    return { version: nextVersion };
  });
}

export async function setTrackerVisibility(uid: string, trackerId: string, visible: boolean) {
  const dataGeneration = await readDataGeneration(uid);
  await updateDoc(doc(trackerDefinitionsCol(uid), trackerId), {
    visible,
    dataGeneration,
    updatedAt: serverTimestamp(),
  });
}

export async function archiveTrackerDefinition(uid: string, trackerId: string, archived: boolean) {
  const dataGeneration = await readDataGeneration(uid);
  await updateDoc(doc(trackerDefinitionsCol(uid), trackerId), {
    archived,
    visible: archived ? false : true,
    dataGeneration,
    updatedAt: serverTimestamp(),
  });
}

/* ------------------------------ data deletion ----------------------------- */

const SUBCOLLECTIONS = [
  "dailyCheckins",
  "healthRecords",
  "riskAssessments",
  "goals",
  "notifications",
  "specialistGuidance",
  "supportRequests",
] as const;

/**
 * WP-02: Server-locked, resumable health-data wipe (`POST /api/account/wipe-health`).
 * Bumps dataGeneration & minAcceptedTimeMs on the server so prior DEC-034 leases are rejected.
 */
export async function wipeHealthDataOnServer(uid: string) {
  const { getCurrentUserIdToken } = await import("./auth");
  const token = await getCurrentUserIdToken();
  if (!token) {
    throw new Error("UNAUTHENTICATED: Sign in before wiping health data.");
  }
  const response = await fetch("/api/account/wipe-health", {
    method: "POST",
    signal: AbortSignal.timeout(30000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
  });
  const body = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    jobId?: string;
    dataGeneration?: number;
    error?: string;
  };
  if (!response.ok || !body.ok) {
    throw new Error(body.error || `WIPE_INCOMPLETE: Health data wipe failed (${response.status}).`);
  }
  try {
    globalThis.localStorage?.removeItem(`hg.sync.lease.${uid}`);
  } catch {
    /* Optional cache */
  }
  return body;
}

export async function getDeletionStatus(idToken: string) {
  const res = await fetch("/api/account/deletion-status", {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    throw new Error(`Could not fetch deletion status (${res.status}).`);
  }
  return res.json() as Promise<{
    ok: boolean;
    lifecycleState: Record<string, unknown> | null;
    deletionJobs: Array<Record<string, unknown>>;
  }>;
}

/** Legacy export routed exclusively through server-locked WP-02 wipe. */
export async function deleteAllHealthData(uid: string) {
  return wipeHealthDataOnServer(uid);
}

/* -------------------------- WP-14 backup & restore ------------------------- */

export interface BackupSnapshotMetadata {
  id?: string | undefined;
  backupId: string;
  archiveFormatVersion: string;
  destinationId: string;
  includesDocuments: boolean;
  recordCounts?: Record<string, number> | undefined;
  payloadSha256: string;
  sizeBytes: number;
  deletionStatus: "active" | "deleted";
  schemaVersion: number;
  dataGeneration: number;
  createdAt?: unknown;
  expiresAt?: unknown;
}

export async function recordBackupSnapshot(
  uid: string,
  input: {
    backupId: string;
    archiveFormatVersion: string;
    destinationId?: string | undefined;
    includesDocuments: boolean;
    recordCounts: Record<string, number>;
    payloadSha256: string;
    sizeBytes: number;
    expiresAt?: Date | undefined;
  },
): Promise<string> {
  const dataGeneration = await readDataGeneration(uid);
  const snapRef = doc(backupSnapshotsCol(uid), input.backupId);
  const defaultExpiry = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
  await setDoc(snapRef, {
    backupId: input.backupId,
    archiveFormatVersion: input.archiveFormatVersion,
    destinationId: input.destinationId || "manual_download",
    includesDocuments: input.includesDocuments,
    recordCounts: input.recordCounts,
    payloadSha256: input.payloadSha256,
    sizeBytes: Math.max(0, Math.floor(input.sizeBytes)),
    deletionStatus: "active",
    schemaVersion: 2,
    dataGeneration,
    createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromDate(input.expiresAt ?? defaultExpiry),
  });
  return input.backupId;
}

export async function listBackupSnapshots(
  uid: string,
  max = 20,
): Promise<BackupSnapshotMetadata[]> {
  const snap = await getDocs(
    query(backupSnapshotsCol(uid), orderBy("createdAt", "desc"), fbLimit(max)),
  );
  return snap.docs.map((d) => map<BackupSnapshotMetadata>(d));
}

export async function fetchBackupExport(idToken: string) {
  const res = await fetch("/api/backup/export", {
    method: "GET",
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const body = (await res.json()) as {
    ok?: boolean;
    error?: string;
    archive?: unknown;
    truncatedCollections?: string[];
  };
  if (!res.ok || !body.ok || !body.archive) {
    throw new Error(body.error || `Backup export failed (${res.status}).`);
  }
  return {
    archive: body.archive,
    truncatedCollections: Array.isArray(body.truncatedCollections) ? body.truncatedCollections : [],
  };
}

export async function previewBackupRestore(
  idToken: string,
  archive: unknown,
  mode: "merge_missing" | "overwrite_matching",
) {
  const res = await fetch("/api/backup/restore/preview", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ archive, mode }),
  });
  const body = (await res.json()) as {
    ok?: boolean;
    error?: string;
    preview?: {
      mode: string;
      payloadSha256: string;
      willCreate: number;
      willUpdate: number;
      willSkip: number;
      conflicts: number;
      totalIncoming: number;
      warnings: string[];
    };
  };
  if (!res.ok || !body.ok || !body.preview) {
    throw new Error(body.error || `Restore preview failed (${res.status}).`);
  }
  return body.preview;
}

export async function applyBackupRestore(
  idToken: string,
  archive: unknown,
  mode: "merge_missing" | "overwrite_matching",
) {
  const res = await fetch("/api/backup/restore/apply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ archive, mode, confirmRestore: true }),
  });
  const body = (await res.json()) as {
    ok?: boolean;
    error?: string;
    applied?: {
      mode: string;
      created: number;
      updated: number;
      skipped: number;
      dataGeneration: number;
    };
  };
  if (!res.ok || !body.ok || !body.applied) {
    throw new Error(body.error || `Restore apply failed (${res.status}).`);
  }
  return body.applied;
}

export async function deleteBackupSnapshotOnServer(idToken: string, backupId: string) {
  const res = await fetch(`/api/backup/snapshots/${encodeURIComponent(backupId)}/delete`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
  });
  const body = (await res.json()) as {
    ok?: boolean;
    error?: string;
    backupId?: string;
    destinationId?: string;
    deletionStatus?: string;
    scopeDisclosure?: string;
  };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || `Snapshot delete failed (${res.status}).`);
  }
  return {
    backupId: body.backupId ?? backupId,
    destinationId: body.destinationId ?? "manual_download",
    deletionStatus: body.deletionStatus ?? "deleted",
    scopeDisclosure: body.scopeDisclosure ?? "",
  };
}

export async function runBackupCleanupOnServer(
  idToken: string,
  policy: { keepLatest?: number; pruneExpired?: boolean } = {},
) {
  const res = await fetch("/api/backup/cleanup", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(policy),
  });
  const body = (await res.json()) as {
    ok?: boolean;
    error?: string;
    prunedCount?: number;
    retainedCount?: number;
    prunedIds?: string[];
    prunedSnapshots?: Array<{ backupId: string; destinationId: string }>;
    hasMore?: boolean;
    scopeDisclosure?: string;
  };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || `Backup cleanup failed (${res.status}).`);
  }
  return {
    prunedCount: body.prunedCount ?? 0,
    retainedCount: body.retainedCount ?? 0,
    prunedIds: Array.isArray(body.prunedIds) ? body.prunedIds : [],
    prunedSnapshots: Array.isArray(body.prunedSnapshots) ? body.prunedSnapshots : [],
    hasMore: Boolean(body.hasMore),
    scopeDisclosure: body.scopeDisclosure ?? "",
  };
}
