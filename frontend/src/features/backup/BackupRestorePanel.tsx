import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, Lock, RefreshCw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  BACKUP_ENVELOPE_FORMAT,
  MIN_BACKUP_PASSPHRASE_LENGTH,
  decryptBackupArchive,
  encryptBackupArchive,
  validateBackupArchive,
  type BackupArchive,
} from "./backupArchive";
import {
  buildManagedBackupFilenameForSnapshot,
  getBackupDestinationAdapter,
  getBackupDestinationAdapters,
} from "./destinationAdapter";
import { getCurrentUserIdToken } from "@/services/firebase/auth";
import { useTranslation } from "@/locales/i18n";
import {
  applyBackupRestore,
  deleteBackupSnapshotOnServer,
  fetchBackupExport,
  listBackupSnapshots,
  previewBackupRestore,
  recordBackupSnapshot,
  runBackupCleanupOnServer,
  type BackupSnapshotMetadata,
} from "@/services/firebase/repositories";

interface RestorePreviewState {
  archive: BackupArchive;
  mode: "merge_missing" | "overwrite_matching";
  willCreate: number;
  willUpdate: number;
  willSkip: number;
  conflicts: number;
  totalIncoming: number;
  warnings: string[];
}

function triggerDownload(filename: string, content: string) {
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function BackupRestorePanel({ uid }: { uid: string | null }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState("");
  const [restoreMode, setRestoreMode] = useState<"merge_missing" | "overwrite_matching">(
    "merge_missing",
  );
  const [preview, setPreview] = useState<RestorePreviewState | null>(null);
  const [snapshots, setSnapshots] = useState<BackupSnapshotMetadata[]>([]);
  const [selectedDestination, setSelectedDestination] = useState<string>("manual_download");
  const destinations = useMemo(() => getBackupDestinationAdapters(), []);

  useEffect(() => {
    if (!uid) {
      setSnapshots([]);
      return;
    }
    void listBackupSnapshots(uid, 10)
      .then(setSnapshots)
      .catch(() => {});
  }, [uid]);

  const handlePlaintextExport = async () => {
    if (!uid) return;
    setBusy(true);
    try {
      const token = await getCurrentUserIdToken();
      if (!token) throw new Error("Sign in to export your health archive.");
      const { archive: raw, truncatedCollections } = await fetchBackupExport(token);
      if (truncatedCollections.length > 0) {
        toast.warning(
          `Export reached the per-collection limit for: ${truncatedCollections.join(", ")}.`,
        );
      }
      const archive = await validateBackupArchive(raw);
      const json = JSON.stringify(archive, null, 2);
      const filename = `healthguardian-export-v2-${new Date().toISOString().slice(0, 10)}.json`;
      triggerDownload(filename, json);
      const backupId = `bkp_${Date.now()}`;
      try {
        await recordBackupSnapshot(uid, {
          backupId,
          archiveFormatVersion: archive.archiveFormatVersion,
          destinationId: "manual_download",
          includesDocuments: archive.includesDocuments,
          recordCounts: archive.recordCounts as unknown as Record<string, number>,
          payloadSha256: archive.payloadSha256,
          sizeBytes: new Blob([json]).size,
        });
      } catch {
        toast.warning("Backup downloaded, but snapshot metadata could not be saved.");
      }
      setSnapshots(await listBackupSnapshots(uid, 10).catch(() => snapshots));
      toast.success("Versioned JSON export downloaded.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleEncryptedBackup = async () => {
    if (!uid) return;
    if (passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
      toast.error(`Passphrase must be at least ${MIN_BACKUP_PASSPHRASE_LENGTH} characters.`);
      return;
    }
    if (passphrase !== confirmPassphrase) {
      toast.error("Backup passphrases do not match.");
      return;
    }
    setBusy(true);
    try {
      const token = await getCurrentUserIdToken();
      if (!token) throw new Error("Sign in to create an encrypted backup.");
      const { archive: raw, truncatedCollections } = await fetchBackupExport(token);
      if (truncatedCollections.length > 0) {
        toast.warning(
          `Export reached the per-collection limit for: ${truncatedCollections.join(", ")}.`,
        );
      }
      const archive = await validateBackupArchive(raw);
      const envelope = await encryptBackupArchive(archive, passphrase);
      const json = JSON.stringify(envelope, null, 2);
      const backupId = `bkp_enc_${Date.now()}`;
      const filename =
        selectedDestination === "connected_folder"
          ? backupId
          : `healthguardian-backup-${new Date().toISOString().slice(0, 10)}.hgbackup.json`;
      const adapter =
        getBackupDestinationAdapter(selectedDestination) ??
        getBackupDestinationAdapter("manual_download");
      if (!adapter) throw new Error("No backup destination adapter available.");
      const writeResult = await adapter.writeBackup(filename, json, {
        uid,
        backupId,
        encrypted: true,
        includesDocuments: archive.includesDocuments,
      });
      try {
        await recordBackupSnapshot(uid, {
          backupId,
          archiveFormatVersion: archive.archiveFormatVersion,
          destinationId: writeResult.destinationId,
          includesDocuments: archive.includesDocuments,
          recordCounts: archive.recordCounts as unknown as Record<string, number>,
          payloadSha256: archive.payloadSha256,
          sizeBytes: new Blob([json]).size,
        });
      } catch {
        toast.warning("Backup saved, but snapshot metadata could not be recorded.");
      }
      setSnapshots(await listBackupSnapshots(uid, 10).catch(() => snapshots));
      setPassphrase("");
      setConfirmPassphrase("");
      toast.success(`Encrypted AES-256-GCM backup saved. ${writeResult.scopeDisclosure}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Encrypted backup failed.");
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewRestore = async () => {
    if (!uid || !restoreFile) {
      toast.error("Choose a backup file (.json or .hgbackup.json) first.");
      return;
    }
    if (restoreFile.size > 10 * 1024 * 1024) {
      toast.error("Backup file exceeds the 10 MB limit.");
      return;
    }
    setBusy(true);
    setPreview(null);
    try {
      const text = await restoreFile.text();
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        toast.error("Selected file is not valid JSON.");
        return;
      }
      const archive =
        parsed["format"] === BACKUP_ENVELOPE_FORMAT
          ? await decryptBackupArchive(parsed, restorePassphrase)
          : await validateBackupArchive(parsed);

      const token = await getCurrentUserIdToken();
      if (!token) throw new Error("Sign in to preview restore.");
      const result = await previewBackupRestore(token, archive, restoreMode);
      setPreview({
        ...result,
        archive,
        mode: restoreMode,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not read or verify backup file.");
    } finally {
      setBusy(false);
    }
  };

  const handleApplyRestore = async () => {
    if (!uid || !preview) return;
    setBusy(true);
    try {
      const token = await getCurrentUserIdToken();
      if (!token) throw new Error("Sign in to apply restore.");
      const applied = await applyBackupRestore(token, preview.archive, preview.mode);
      await qc.invalidateQueries();
      setPreview(null);
      setRestoreFile(null);
      setRestorePassphrase("");
      toast.success(
        `Restore complete: ${applied.created} created, ${applied.updated} updated, ${applied.skipped} skipped.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Restore failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleMarkSnapshotDeleted = async (backupId: string) => {
    if (!uid) return;
    setBusy(true);
    try {
      const token = await getCurrentUserIdToken();
      if (!token) throw new Error("Sign in to manage backup snapshots.");
      const res = await deleteBackupSnapshotOnServer(token, backupId);
      setSnapshots(await listBackupSnapshots(uid, 10).catch(() => snapshots));
      if (res.destinationId === "connected_folder") {
        const folderAdapter = getBackupDestinationAdapter("connected_folder");
        if (folderAdapter?.deleteBackup) {
          try {
            const localDel = await folderAdapter.deleteBackup(
              buildManagedBackupFilenameForSnapshot(uid, backupId),
              uid,
            );
            if (localDel.deletedLocally) {
              toast.success(`${res.scopeDisclosure} ${localDel.scopeDisclosure}`);
            } else {
              toast.warning(`${res.scopeDisclosure} ${localDel.scopeDisclosure}`);
            }
            return;
          } catch (localErr) {
            toast.warning(
              `${res.scopeDisclosure} Local folder file could not be removed: ${localErr instanceof Error ? localErr.message : "permission or I/O error"}.`,
            );
            return;
          }
        }
      }
      toast.success(res.scopeDisclosure || "Snapshot marked deleted.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete snapshot.");
    } finally {
      setBusy(false);
    }
  };

  const handleRunCleanup = async () => {
    if (!uid) return;
    setBusy(true);
    try {
      const token = await getCurrentUserIdToken();
      if (!token) throw new Error("Sign in to run backup cleanup.");
      const res = await runBackupCleanupOnServer(token, {
        keepLatest: 10,
        pruneExpired: true,
      });
      const folderAdapter = getBackupDestinationAdapter("connected_folder");
      let localWarnings = 0;
      if (folderAdapter?.deleteBackup) {
        for (const item of res.prunedSnapshots) {
          if (item.destinationId !== "connected_folder") continue;
          try {
            const localDel = await folderAdapter.deleteBackup(
              buildManagedBackupFilenameForSnapshot(uid, item.backupId),
              uid,
            );
            if (!localDel.deletedLocally) {
              localWarnings += 1;
            }
          } catch {
            localWarnings += 1;
          }
        }
      }
      setSnapshots(await listBackupSnapshots(uid, 10).catch(() => snapshots));
      if (localWarnings > 0) {
        toast.warning(
          `Cleanup complete: ${res.prunedCount} pruned, ${res.retainedCount} retained (${localWarnings} connected-folder file(s) could not be removed locally). ${res.scopeDisclosure}`,
        );
      } else {
        toast.success(
          `Cleanup complete: ${res.prunedCount} pruned, ${res.retainedCount} retained. ${res.scopeDisclosure}`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Backup cleanup failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Backup Destination Selector (OAD-002) */}
      <div className="space-y-2 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t("backupUi.destinationTitle")}</h3>
          <Badge variant="outline">Pluggable Adapter</Badge>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {destinations.map((dest) => {
            const configured = dest.isConfigured();
            const active = selectedDestination === dest.destinationId;
            return (
              <button
                key={dest.destinationId}
                type="button"
                disabled={!configured}
                onClick={() => setSelectedDestination(dest.destinationId)}
                className={`rounded-lg border p-2.5 text-left text-xs transition ${
                  active ? "border-primary bg-primary/5" : "border-border"
                } ${!configured ? "cursor-not-allowed opacity-60" : "hover:border-primary/60"}`}
              >
                <div className="font-medium">{dest.label}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  {!configured
                    ? dest.kind === "external_cloud"
                      ? "Not configured (OAD-002)"
                      : "Unavailable in browser"
                    : dest.supportsAppManagedDelete
                      ? "App-managed delete supported"
                      : "Manual device file (no app delete)"}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Plaintext & Encrypted Export */}
      <div className="space-y-3 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">{t("backupUi.exportTitle")}</h3>
            <p className="text-xs text-muted-foreground">
              Plaintext JSON exports are unencrypted. Use AES-256-GCM encryption for portable
              backups.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void handlePlaintextExport()}
          >
            <Download className="mr-1.5 size-3.5" /> Download JSON Export (v2)
          </Button>
        </div>

        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
          Passphrase disclosure: Encryption happens locally in your browser. HealthGuardian never
          receives your passphrase and cannot recover a forgotten backup passphrase.
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="bkp-pass" className="text-xs">
              Backup passphrase (min {MIN_BACKUP_PASSPHRASE_LENGTH} chars)
            </Label>
            <Input
              id="bkp-pass"
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Enter strong passphrase"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="bkp-pass-confirm" className="text-xs">
              Confirm passphrase
            </Label>
            <Input
              id="bkp-pass-confirm"
              type="password"
              value={confirmPassphrase}
              onChange={(e) => setConfirmPassphrase(e.target.value)}
              placeholder="Re-enter passphrase"
            />
          </div>
        </div>

        <Button
          type="button"
          size="sm"
          disabled={busy}
          onClick={() => void handleEncryptedBackup()}
        >
          <Lock className="mr-1.5 size-3.5" />{" "}
          {selectedDestination === "connected_folder"
            ? "Save Encrypted Backup to Connected Folder"
            : "Download Encrypted Backup (AES-256-GCM)"}
        </Button>
      </div>

      {/* Dry-Run Restore Preview & Confirmed Apply */}
      <div className="space-y-3 rounded-xl border p-4">
        <h3 className="text-sm font-semibold">{t("backupUi.restoreTitle")}</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="restore-file" className="text-xs">
              Backup file (.json / .hgbackup.json)
            </Label>
            <Input
              id="restore-file"
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                setRestoreFile(e.target.files?.[0] ?? null);
                setPreview(null);
              }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="restore-mode" className="text-xs">
              Conflict handling
            </Label>
            <select
              id="restore-mode"
              className="h-9 w-full rounded-md border bg-background px-2 text-xs"
              value={restoreMode}
              onChange={(e) => {
                setRestoreMode(e.target.value as "merge_missing" | "overwrite_matching");
                setPreview(null);
              }}
            >
              <option value="merge_missing">Merge missing records only</option>
              <option value="overwrite_matching">Overwrite matching records</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="restore-pass" className="text-xs">
              Passphrase (if encrypted)
            </Label>
            <Input
              id="restore-pass"
              type="password"
              value={restorePassphrase}
              onChange={(e) => setRestorePassphrase(e.target.value)}
              placeholder="Required for .hgbackup.json"
            />
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || !restoreFile}
          onClick={() => void handlePreviewRestore()}
        >
          <RefreshCw className="mr-1.5 size-3.5" /> Preview Restore (No Changes)
        </Button>

        {preview && (
          <div className="space-y-3 rounded-lg border bg-muted/30 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold flex items-center gap-1.5">
                <ShieldCheck className="size-4 text-primary" />
                Dry-Run Preview Verified (SHA-256 matched)
              </span>
              <Badge variant="outline">{preview.mode}</Badge>
            </div>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded border bg-background p-2">
                <p className="font-bold">{preview.willCreate}</p>
                <p className="text-[11px] text-muted-foreground">Create</p>
              </div>
              <div className="rounded border bg-background p-2">
                <p className="font-bold">{preview.willUpdate}</p>
                <p className="text-[11px] text-muted-foreground">Update</p>
              </div>
              <div className="rounded border bg-background p-2">
                <p className="font-bold">{preview.willSkip}</p>
                <p className="text-[11px] text-muted-foreground">Skip</p>
              </div>
              <div className="rounded border bg-background p-2">
                <p className="font-bold">{preview.totalIncoming}</p>
                <p className="text-[11px] text-muted-foreground">Incoming</p>
              </div>
            </div>
            {preview.warnings.length > 0 && (
              <p className="text-amber-700 dark:text-amber-300">{preview.warnings.join(" ")}</p>
            )}
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => void handleApplyRestore()}
              >
                <Upload className="mr-1.5 size-3.5" /> Confirm &amp; Apply Restore
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setPreview(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>

      {snapshots.length > 0 && (
        <div className="space-y-2 rounded-xl border p-4 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-foreground">Recent Backup Metadata</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void handleRunCleanup()}
            >
              <Trash2 className="mr-1.5 size-3.5" /> Prune Old Snapshots
            </Button>
          </div>
          <p className="text-[11px]">
            App-managed cleanup updates HealthGuardian snapshot records and connected-folder
            backups; manually downloaded files on your device or external copies remain outside app
            control.
          </p>
          <ul className="space-y-1.5">
            {snapshots.slice(0, 10).map((s) => (
              <li
                key={s.backupId}
                className="flex flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-1.5"
              >
                <span className="text-foreground">
                  {s.backupId} (v{s.archiveFormatVersion}) &middot; {s.destinationId} &middot;{" "}
                  <Badge
                    variant={s.deletionStatus === "deleted" ? "secondary" : "outline"}
                    className="ml-1"
                  >
                    {s.deletionStatus}
                  </Badge>
                </span>
                <span className="flex items-center gap-2">
                  <span>{Math.round(s.sizeBytes / 1024)} KB</span>
                  {s.deletionStatus !== "deleted" && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleMarkSnapshotDeleted(s.backupId)}
                    >
                      Mark Deleted
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
