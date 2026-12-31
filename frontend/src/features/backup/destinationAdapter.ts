import {
  getStoredFolderHandle,
  isFileSystemAccessSupported,
} from "@/services/localStorage/folderAccess";

export type BackupDestinationKind = "manual_download" | "connected_folder" | "external_cloud";

export type BackupDestinationErrorCode =
  | "DESTINATION_NOT_CONFIGURED"
  | "FOLDER_NOT_CONNECTED"
  | "PERMISSION_DENIED"
  | "INVALID_BACKUP_FILENAME"
  | "UNENCRYPTED_FOLDER_BACKUP_BLOCKED";

export class BackupDestinationError extends Error {
  readonly code: BackupDestinationErrorCode;

  constructor(code: BackupDestinationErrorCode, message: string) {
    super(message);
    this.name = "BackupDestinationError";
    this.code = code;
  }
}

export interface BackupWriteMetadata {
  uid: string;
  backupId: string;
  encrypted: boolean;
  includesDocuments?: boolean | undefined;
}

export interface BackupWriteResult {
  ok: true;
  destinationId: string;
  filename: string;
  appManaged: boolean;
  scopeDisclosure: string;
}

export interface BackupDeleteResult {
  ok: boolean;
  destinationId: string;
  deletedLocally: boolean;
  scopeDisclosure: string;
}

export interface BackupDestinationAdapter {
  readonly destinationId: string;
  readonly label: string;
  readonly kind: BackupDestinationKind;
  readonly supportsAppManagedDelete: boolean;
  isConfigured(): boolean;
  writeBackup(
    filename: string,
    content: string,
    metadata: BackupWriteMetadata,
  ): Promise<BackupWriteResult>;
  deleteBackup?(backupIdOrFilename: string, uid?: string): Promise<BackupDeleteResult>;
}

const SAFE_BACKUP_FILENAME_RE = /^[A-Za-z0-9._-]{1,128}$/;

function uidPrefix(uid: string): string {
  const safe = uid.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  return safe || "user";
}

export function buildManagedBackupFilename(uid: string, rawFilename: string): string {
  const base = rawFilename.trim();
  if (!SAFE_BACKUP_FILENAME_RE.test(base) || base === "." || base === "..") {
    throw new BackupDestinationError(
      "INVALID_BACKUP_FILENAME",
      "Backup filename contains invalid characters.",
    );
  }
  const normalized = base.endsWith(".hgbackup.json") ? base : `${base}.hgbackup.json`;
  const prefix = `hg-${uidPrefix(uid)}-`;
  return normalized.startsWith(prefix) ? normalized : `${prefix}${normalized}`;
}

export function buildManagedBackupFilenameForSnapshot(uid: string, backupId: string): string {
  return buildManagedBackupFilename(uid, backupId);
}

export function isAppManagedBackupFilename(uid: string, filename: string): boolean {
  if (!uid || !SAFE_BACKUP_FILENAME_RE.test(filename)) return false;
  const prefix = `hg-${uidPrefix(uid)}-`;
  return filename.startsWith(prefix) && filename.endsWith(".hgbackup.json");
}

function defaultTriggerDownload(filename: string, content: string): void {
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

export class ManualDownloadAdapter implements BackupDestinationAdapter {
  readonly destinationId = "manual_download";
  readonly label = "Manual Browser Download";
  readonly kind: BackupDestinationKind = "manual_download";
  readonly supportsAppManagedDelete = false;
  private readonly triggerDownloadFn: (filename: string, content: string) => void;

  constructor(triggerDownloadFn?: (filename: string, content: string) => void) {
    this.triggerDownloadFn = triggerDownloadFn ?? defaultTriggerDownload;
  }

  isConfigured(): boolean {
    return true;
  }

  async writeBackup(
    filename: string,
    content: string,
    _metadata: BackupWriteMetadata,
  ): Promise<BackupWriteResult> {
    if (!SAFE_BACKUP_FILENAME_RE.test(filename) || filename === "." || filename === "..") {
      throw new BackupDestinationError(
        "INVALID_BACKUP_FILENAME",
        "Backup filename contains invalid characters.",
      );
    }
    this.triggerDownloadFn(filename, content);
    return {
      ok: true,
      destinationId: this.destinationId,
      filename,
      appManaged: false,
      scopeDisclosure:
        "Downloaded to your device's Downloads folder. Manually downloaded files are outside HealthGuardian app-managed deletion.",
    };
  }

  async deleteBackup(): Promise<BackupDeleteResult> {
    return {
      ok: false,
      destinationId: this.destinationId,
      deletedLocally: false,
      scopeDisclosure:
        "Manual browser downloads cannot be deleted by HealthGuardian; remove the file directly from your device.",
    };
  }
}

export interface ConnectedFolderAdapterOptions {
  getHandle?: ((uid: string) => Promise<FileSystemDirectoryHandle | null>) | undefined;
  isSupported?: (() => boolean) | undefined;
}

type PermissionCapableDirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission?: (desc: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (desc: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
};

async function ensureWritePermission(handle: PermissionCapableDirectoryHandle): Promise<void> {
  if (typeof handle.queryPermission === "function") {
    const perm = await handle.queryPermission({ mode: "readwrite" });
    if (perm === "granted") return;
    if (typeof handle.requestPermission !== "function") {
      throw new BackupDestinationError(
        "PERMISSION_DENIED",
        "Write permission to the connected folder was denied.",
      );
    }
  }
  if (typeof handle.requestPermission === "function") {
    const perm = await handle.requestPermission({ mode: "readwrite" });
    if (perm === "granted") return;
    throw new BackupDestinationError(
      "PERMISSION_DENIED",
      "Write permission to the connected folder was denied.",
    );
  }
}

export class ConnectedFolderAdapter implements BackupDestinationAdapter {
  readonly destinationId = "connected_folder";
  readonly label = "Connected Local Folder";
  readonly kind: BackupDestinationKind = "connected_folder";
  readonly supportsAppManagedDelete = true;
  private readonly getHandleFn: (uid: string) => Promise<FileSystemDirectoryHandle | null>;
  private readonly isSupportedFn: () => boolean;

  constructor(options?: ConnectedFolderAdapterOptions) {
    this.getHandleFn = options?.getHandle ?? getStoredFolderHandle;
    this.isSupportedFn = options?.isSupported ?? isFileSystemAccessSupported;
  }

  isConfigured(): boolean {
    return this.isSupportedFn();
  }

  async writeBackup(
    filename: string,
    content: string,
    metadata: BackupWriteMetadata,
  ): Promise<BackupWriteResult> {
    if (!this.isConfigured()) {
      throw new BackupDestinationError(
        "DESTINATION_NOT_CONFIGURED",
        "Connected local folder backup is not supported in this browser.",
      );
    }
    if (!metadata.uid) {
      throw new BackupDestinationError(
        "FOLDER_NOT_CONNECTED",
        "Authenticated user ID is required for connected-folder backup.",
      );
    }
    if (!metadata.encrypted) {
      throw new BackupDestinationError(
        "UNENCRYPTED_FOLDER_BACKUP_BLOCKED",
        "Only AES-256-GCM encrypted (.hgbackup.json) backups may be written to a connected folder.",
      );
    }
    const dirHandle = await this.getHandleFn(metadata.uid);
    if (!dirHandle) {
      throw new BackupDestinationError(
        "FOLDER_NOT_CONNECTED",
        "No connected local folder is configured for this account.",
      );
    }
    await ensureWritePermission(dirHandle as PermissionCapableDirectoryHandle);
    const managedName = buildManagedBackupFilename(metadata.uid, filename);
    const fileHandle = await dirHandle.getFileHandle(managedName, { create: true });
    const writable = (await fileHandle.createWritable()) as FileSystemWritableFileStream & {
      abort?: () => Promise<void>;
    };
    try {
      await writable.write(content);
      await writable.close();
    } catch (err) {
      await writable.abort?.().catch(() => {});
      throw err;
    }
    return {
      ok: true,
      destinationId: this.destinationId,
      filename: managedName,
      appManaged: true,
      scopeDisclosure:
        "Encrypted backup saved to your connected local folder as an app-managed .hgbackup.json file.",
    };
  }

  async deleteBackup(filename: string, uid?: string): Promise<BackupDeleteResult> {
    if (!uid || !isAppManagedBackupFilename(uid, filename)) {
      throw new BackupDestinationError(
        "INVALID_BACKUP_FILENAME",
        "Only HealthGuardian-managed .hgbackup.json files owned by the signed-in user may be deleted.",
      );
    }
    const dirHandle = await this.getHandleFn(uid);
    if (!dirHandle) {
      return {
        ok: false,
        destinationId: this.destinationId,
        deletedLocally: false,
        scopeDisclosure:
          "Connected folder is no longer attached; snapshot metadata updated, but local file was not removed.",
      };
    }
    await ensureWritePermission(dirHandle as PermissionCapableDirectoryHandle);
    await dirHandle.removeEntry(filename);
    return {
      ok: true,
      destinationId: this.destinationId,
      deletedLocally: true,
      scopeDisclosure:
        "Removed app-managed encrypted backup file from your connected local folder.",
    };
  }
}

export class ExternalCloudStubAdapter implements BackupDestinationAdapter {
  readonly destinationId = "external_cloud_unconfigured";
  readonly label = "External Cloud Storage (OAD-002)";
  readonly kind: BackupDestinationKind = "external_cloud";
  readonly supportsAppManagedDelete = false;

  isConfigured(): boolean {
    return false;
  }

  async writeBackup(): Promise<BackupWriteResult> {
    throw new BackupDestinationError(
      "DESTINATION_NOT_CONFIGURED",
      "External cloud backup destinations are disabled under OAD-002 until provider OAuth credentials and explicit user consent are configured.",
    );
  }

  async deleteBackup(): Promise<BackupDeleteResult> {
    return {
      ok: false,
      destinationId: this.destinationId,
      deletedLocally: false,
      scopeDisclosure:
        "External cloud destination is not configured (OAD-002); no remote copy was modified.",
    };
  }
}

export interface BackupDestinationRegistryOptions {
  triggerDownload?: ((filename: string, content: string) => void) | undefined;
  connectedFolder?: ConnectedFolderAdapterOptions | undefined;
}

export function getBackupDestinationAdapters(
  options?: BackupDestinationRegistryOptions,
): BackupDestinationAdapter[] {
  return [
    new ManualDownloadAdapter(options?.triggerDownload),
    new ConnectedFolderAdapter(options?.connectedFolder),
    new ExternalCloudStubAdapter(),
  ];
}

export function getBackupDestinationAdapter(
  destinationId: string,
  options?: BackupDestinationRegistryOptions,
): BackupDestinationAdapter | null {
  return (
    getBackupDestinationAdapters(options).find((a) => a.destinationId === destinationId) ?? null
  );
}
