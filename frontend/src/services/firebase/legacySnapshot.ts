import { hasLegacySampleFlag } from "@/services/sampleData/sampleProfile";

export const LEGACY_SNAPSHOT_FORMAT = "hg-legacy-snapshot-v1";

export const LEGACY_SUPPORTED_COLLECTIONS = [
  "userRoot",
  "profile",
  "healthProfile",
  "lifecycleState",
  "migrationCheckpoint",
  "dailyCheckins",
  "healthRecords",
  "medicalReports",
  "goals",
  "riskAssessments",
  "specialistGuidance",
  "notifications",
  "supportRequests",
  "agentSessions",
] as const;

export type LegacyCollectionName = (typeof LEGACY_SUPPORTED_COLLECTIONS)[number];

export interface LegacySnapshotReader {
  readCollection(uid: string, name: LegacyCollectionName): Promise<Array<Record<string, unknown>>>;
}

export interface LegacySnapshotResult {
  ok: boolean;
  complete: boolean;
  status: "complete" | "partial_failure";
  failedCollections: Array<{ collection: string; error: string }>;
  snapshot: {
    format: string;
    schemaVersion: number;
    exportedAt: string;
    ownerUid: string;
    collectionInventory: Record<string, number>;
    ambiguousSampleRecords: {
      legacySampleFlagPresent: boolean;
      untaggedRecordCount: number;
      flaggedRecordIds: string[];
      disposition: "preserved_for_user_review";
    };
    collections: Record<string, Array<Record<string, unknown>>>;
  } | null;
}

/**
 * Standalone pre-migration legacy JSON snapshot (WP-06, independent of WP-14).
 * Reads owner-scoped collections without mutating or deleting any records.
 * Never reports success when any collection read fails.
 */
export async function exportLegacySnapshot(
  uid: string,
  reader: LegacySnapshotReader,
  options?: { nowIso?: string; hasLegacyFlagFn?: () => boolean },
): Promise<LegacySnapshotResult> {
  if (!uid) {
    return {
      ok: false,
      complete: false,
      status: "partial_failure",
      failedCollections: [{ collection: "auth", error: "Authenticated uid is required." }],
      snapshot: null,
    };
  }

  const collections: Record<string, Array<Record<string, unknown>>> = {};
  const collectionInventory: Record<string, number> = {};
  const failedCollections: Array<{ collection: string; error: string }> = [];

  for (const name of LEGACY_SUPPORTED_COLLECTIONS) {
    try {
      const rows = await reader.readCollection(uid, name);
      collections[name] = rows;
      collectionInventory[name] = rows.length;
    } catch (err) {
      failedCollections.push({
        collection: name,
        error: err instanceof Error ? err.message : "Collection read failed.",
      });
    }
  }

  if (failedCollections.length > 0) {
    return {
      ok: false,
      complete: false,
      status: "partial_failure",
      failedCollections,
      snapshot: null,
    };
  }

  const legacyFlag = (options?.hasLegacyFlagFn ?? hasLegacySampleFlag)();
  const checkins = collections["dailyCheckins"] ?? [];
  const flaggedRecordIds = legacyFlag
    ? checkins
        .filter((c) => !c["provenance"] && !c["schemaVersion"])
        .map((c, idx) => String(c["id"] ?? `row-${idx}`))
    : [];

  return {
    ok: true,
    complete: true,
    status: "complete",
    failedCollections: [],
    snapshot: {
      format: LEGACY_SNAPSHOT_FORMAT,
      schemaVersion: 2,
      exportedAt: options?.nowIso ?? new Date().toISOString(),
      ownerUid: uid,
      collectionInventory,
      ambiguousSampleRecords: {
        legacySampleFlagPresent: legacyFlag,
        untaggedRecordCount: flaggedRecordIds.length,
        flaggedRecordIds,
        disposition: "preserved_for_user_review",
      },
      collections,
    },
  };
}
