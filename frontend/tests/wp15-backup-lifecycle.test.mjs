import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

function loadTs(relPath, mocks = {}) {
  const fullPath = path.resolve("frontend/src", relPath);
  const src = readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "module", "require", outputText);
  fn(mod.exports, mod, (spec) => {
    if (spec in mocks) return mocks[spec];
    throw new Error(`Unexpected require(${spec}) in ${relPath}`);
  });
  return mod.exports;
}

const folderAccessMock = {
  getStoredFolderHandle: async () => null,
  isFileSystemAccessSupported: () => false,
};

test("WP-15: ManualDownloadAdapter reports supportsAppManagedDelete=false and honest disclosure", async () => {
  const { ManualDownloadAdapter } = loadTs("features/backup/destinationAdapter.ts", {
    "@/services/localStorage/folderAccess": folderAccessMock,
  });
  const downloads = [];
  const adapter = new ManualDownloadAdapter((filename, content) => {
    downloads.push({ filename, content });
  });
  assert.equal(adapter.destinationId, "manual_download");
  assert.equal(adapter.supportsAppManagedDelete, false);
  assert.equal(adapter.isConfigured(), true);

  const writeRes = await adapter.writeBackup("healthguardian-backup.hgbackup.json", '{"ok":true}', {
    uid: "demo-user-wp15",
    backupId: "bkp_1",
    encrypted: true,
  });
  assert.equal(writeRes.ok, true);
  assert.equal(writeRes.appManaged, false);
  assert.match(writeRes.scopeDisclosure, /outside HealthGuardian app-managed deletion/i);
  assert.equal(downloads.length, 1);

  const delRes = await adapter.deleteBackup("bkp_1", "demo-user-wp15");
  assert.equal(delRes.deletedLocally, false);
  assert.match(delRes.scopeDisclosure, /cannot be deleted by HealthGuardian/i);
});

test("WP-15: ExternalCloudStubAdapter fails closed with DESTINATION_NOT_CONFIGURED and 0 network calls", async () => {
  const { ExternalCloudStubAdapter } = loadTs("features/backup/destinationAdapter.ts", {
    "@/services/localStorage/folderAccess": folderAccessMock,
  });
  const adapter = new ExternalCloudStubAdapter();
  assert.equal(adapter.isConfigured(), false);
  assert.equal(adapter.supportsAppManagedDelete, false);

  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error("Network call should not happen");
  };
  try {
    await assert.rejects(
      () =>
        adapter.writeBackup("bkp.hgbackup.json", "{}", {
          uid: "demo-user-wp15",
          backupId: "bkp_cloud",
          encrypted: true,
        }),
      (err) => err?.code === "DESTINATION_NOT_CONFIGURED",
    );
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("WP-15: ConnectedFolderAdapter writes encrypted backups and deletes only app-managed UID files", async () => {
  const { ConnectedFolderAdapter } = loadTs("features/backup/destinationAdapter.ts", {
    "@/services/localStorage/folderAccess": folderAccessMock,
  });
  const files = new Map();
  const mockHandle = {
    queryPermission: async () => "granted",
    getFileHandle: async (name) => ({
      createWritable: async () => {
        let buf = "";
        return {
          write: async (chunk) => {
            buf += chunk;
          },
          close: async () => {
            files.set(name, buf);
          },
        };
      },
    }),
    removeEntry: async (name) => {
      files.delete(name);
    },
  };

  const adapter = new ConnectedFolderAdapter({
    isSupported: () => true,
    getHandle: async (uid) => (uid === "demo-user-wp15" ? mockHandle : null),
  });
  assert.equal(adapter.isConfigured(), true);
  assert.equal(adapter.supportsAppManagedDelete, true);

  await assert.rejects(
    () =>
      adapter.writeBackup("plain.json", "{}", {
        uid: "demo-user-wp15",
        backupId: "bkp_plain",
        encrypted: false,
      }),
    (err) => err?.code === "UNENCRYPTED_FOLDER_BACKUP_BLOCKED",
  );

  const writeRes = await adapter.writeBackup("2026-12-27.hgbackup.json", '{"enc":1}', {
    uid: "demo-user-wp15",
    backupId: "bkp_folder",
    encrypted: true,
  });
  assert.equal(writeRes.ok, true);
  assert.equal(writeRes.appManaged, true);
  assert.ok(files.has(writeRes.filename));

  await assert.rejects(
    () => adapter.deleteBackup("personal-lab-report.pdf", "demo-user-wp15"),
    (err) => err?.code === "INVALID_BACKUP_FILENAME",
  );
  await assert.rejects(
    () => adapter.deleteBackup(writeRes.filename, "other-user"),
    (err) => err?.code === "INVALID_BACKUP_FILENAME",
  );

  const delRes = await adapter.deleteBackup(writeRes.filename, "demo-user-wp15");
  assert.equal(delRes.ok, true);
  assert.equal(delRes.deletedLocally, true);
  assert.equal(files.has(writeRes.filename), false);
});

test("WP-15: BackupRestorePanel surfaces OAD-002 destination status and cleanup scope disclosure", () => {
  const src = readFileSync(
    path.resolve("frontend/src/features/backup/BackupRestorePanel.tsx"),
    "utf8",
  ).replace(/\s+/g, " ");
  assert.match(src, /getBackupDestinationAdapters/);
  assert.match(src, /Not configured \(OAD-002\)/);
  assert.match(src, /runBackupCleanupOnServer/);
  assert.match(src, /deleteBackupSnapshotOnServer/);
  assert.match(src, /buildManagedBackupFilenameForSnapshot/);
  assert.match(src, /folderAdapter\.deleteBackup/);
  assert.match(src, /Save Encrypted Backup to Connected Folder/);
  assert.match(
    src,
    /manually downloaded files on your device or external copies remain outside app control/,
  );
});

test("WP-15: WP15-R001/R003 collision-free UID filenames, permission deny & stream abort", async () => {
  const {
    ConnectedFolderAdapter,
    buildManagedBackupFilenameForSnapshot,
    isAppManagedBackupFilename,
  } = loadTs("features/backup/destinationAdapter.ts", {
    "@/services/localStorage/folderAccess": folderAccessMock,
  });

  const wp14File = buildManagedBackupFilenameForSnapshot("demo-user-wp14", "bkp_same_1");
  const wp15File = buildManagedBackupFilenameForSnapshot("demo-user-wp15", "bkp_same_1");
  assert.notEqual(wp14File, wp15File);
  assert.equal(isAppManagedBackupFilename("demo-user-wp14", wp15File), false);
  assert.equal(isAppManagedBackupFilename("demo-user-wp15", wp15File), true);

  const deniedHandle = {
    queryPermission: async () => "denied",
  };
  const deniedAdapter = new ConnectedFolderAdapter({
    isSupported: () => true,
    getHandle: async () => deniedHandle,
  });
  await assert.rejects(
    () =>
      deniedAdapter.writeBackup("bkp_denied", "{}", {
        uid: "demo-user-wp15",
        backupId: "bkp_denied",
        encrypted: true,
      }),
    (err) => err?.code === "PERMISSION_DENIED",
  );

  let aborted = false;
  const failingHandle = {
    queryPermission: async () => "granted",
    getFileHandle: async () => ({
      createWritable: async () => ({
        write: async () => {
          throw new Error("Disk full");
        },
        close: async () => {},
        abort: async () => {
          aborted = true;
        },
      }),
    }),
  };
  const failingAdapter = new ConnectedFolderAdapter({
    isSupported: () => true,
    getHandle: async () => failingHandle,
  });
  await assert.rejects(
    () =>
      failingAdapter.writeBackup("bkp_fail", "{}", {
        uid: "demo-user-wp15",
        backupId: "bkp_fail",
        encrypted: true,
      }),
    /Disk full/,
  );
  assert.equal(aborted, true);
});
