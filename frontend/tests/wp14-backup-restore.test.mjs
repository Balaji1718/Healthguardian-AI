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

test("WP-14: AES-256-GCM encrypt/decrypt round-trip uses random salt/IV and verifies payloadSha256", async () => {
  const backup = loadTs("features/backup/backupArchive.ts");
  const collections = {
    profile: { displayName: "Test User", timezone: "Asia/Kolkata" },
    healthProfile: { allergies: ["Peanuts"] },
    trackerDefinitions: [
      { id: "tr1", label: "Mood", currentVersion: 1, versions: [{ id: "1", version: 1 }] },
    ],
    dailyCheckins: [{ id: "2026-12-20", dateCivil: "2026-12-20", sleepHours: 7.5 }],
    healthRecords: [{ id: "2026-12-20_sleep", metric: "sleep", numericValue: 7.5 }],
    medicalReports: [{ id: "rep1", reportTitle: "CBC", results: [{ id: "row-0", testName: "Hb" }] }],
    goals: [
      {
        id: "g1",
        title: "Walk",
        scheduleVersions: [{ id: "1", version: 1 }],
        periodLogs: [{ id: "2026-12", monthKey: "2026-12", entries: {} }],
      },
    ],
    notifications: [],
    supportRequests: [],
  };

  const payloadSha256 = await backup.computePayloadSha256(collections);
  const archive = {
    archiveFormatVersion: "2.0",
    schemaVersion: 2,
    exportedAt: "2026-12-26T10:00:00.000Z",
    includesDocuments: false,
    recordCounts: {
      profile: 1,
      healthProfile: 1,
      trackerDefinitions: 1,
      dailyCheckins: 1,
      healthRecords: 1,
      medicalReports: 1,
      goals: 1,
      notifications: 0,
      supportRequests: 0,
    },
    payloadSha256,
    collections,
  };

  const passphrase = "Strong-Test-Passphrase-2026!";
  const env1 = await backup.encryptBackupArchive(archive, passphrase);
  const env2 = await backup.encryptBackupArchive(archive, passphrase);

  assert.equal(env1.format, "healthguardian-encrypted-backup");
  assert.equal(env1.cipher.algorithm, "AES-256-GCM");
  assert.notEqual(env1.kdf.saltBase64, env2.kdf.saltBase64);
  assert.notEqual(env1.cipher.ivBase64, env2.cipher.ivBase64);
  assert.notEqual(env1.ciphertextBase64, env2.ciphertextBase64);

  const decrypted = await backup.decryptBackupArchive(env1, passphrase);
  assert.equal(decrypted.payloadSha256, payloadSha256);
  assert.equal(decrypted.collections.dailyCheckins[0].sleepHours, 7.5);
});

test("WP-14: wrong passphrase, tampered ciphertext, tampered checksum, short passphrase & bad version fail closed", async () => {
  const backup = loadTs("features/backup/backupArchive.ts");
  const collections = {
    profile: null,
    healthProfile: null,
    trackerDefinitions: [],
    dailyCheckins: [{ id: "2026-12-20", sleepHours: 8 }],
    healthRecords: [],
    medicalReports: [],
    goals: [],
    notifications: [],
    supportRequests: [],
  };
  const payloadSha256 = await backup.computePayloadSha256(collections);
  const archive = {
    archiveFormatVersion: "2.0",
    schemaVersion: 2,
    exportedAt: "2026-12-26T10:00:00.000Z",
    includesDocuments: false,
    recordCounts: {
      profile: 0,
      healthProfile: 0,
      trackerDefinitions: 0,
      dailyCheckins: 1,
      healthRecords: 0,
      medicalReports: 0,
      goals: 0,
      notifications: 0,
      supportRequests: 0,
    },
    payloadSha256,
    collections,
  };

  // Short passphrase rejected
  await assert.rejects(() => backup.encryptBackupArchive(archive, "short"), /at least 10/);

  const env = await backup.encryptBackupArchive(archive, "CorrectPassphrase123!");

  // Wrong passphrase fails closed
  await assert.rejects(
    () => backup.decryptBackupArchive(env, "WrongPassphrase123!"),
    /Could not decrypt backup/,
  );

  // Tampered ciphertext fails closed
  const tamperedCipher = {
    ...env,
    ciphertextBase64:
      (env.ciphertextBase64[0] === "A" ? "B" : "A") + env.ciphertextBase64.slice(1),
  };
  await assert.rejects(
    () => backup.decryptBackupArchive(tamperedCipher, "CorrectPassphrase123!"),
    /Could not decrypt backup/,
  );

  // Tampered plaintext payloadSha256 fails closed
  const tamperedArchive = {
    ...archive,
    collections: { ...collections, dailyCheckins: [{ id: "2026-12-20", sleepHours: 2 }] },
  };
  await assert.rejects(
    () => backup.validateBackupArchive(tamperedArchive),
    /checksum verification failed/i,
  );

  // Unsupported version fails closed
  await assert.rejects(
    () => backup.validateBackupArchive({ ...archive, archiveFormatVersion: "1.0" }),
    /Unsupported archive format version/,
  );

  // WP14-R002: excessive kdf.iterations (> 1_000_000), missing payloadSha256, and wrong IV length fail closed
  await assert.rejects(
    () =>
      backup.decryptBackupArchive(
        { ...env, kdf: { ...env.kdf, iterations: 1_500_000 } },
        "CorrectPassphrase123!",
      ),
    /malformed/i,
  );
  const { payloadSha256: _omit, ...envWithoutSha } = env;
  await assert.rejects(
    () => backup.decryptBackupArchive(envWithoutSha, "CorrectPassphrase123!"),
    /malformed/i,
  );
  await assert.rejects(
    () =>
      backup.decryptBackupArchive(
        { ...env, cipher: { ...env.cipher, ivBase64: Buffer.from([1, 2, 3]).toString("base64") } },
        "CorrectPassphrase123!",
      ),
    /salt or IV length/i,
  );
});

test("WP-14: settings.tsx mounts BackupRestorePanel once and passphrase never leaves browser", () => {
  const settingsSrc = readFileSync(path.resolve("frontend/src/routes/app/settings.tsx"), "utf8");
  const matches = settingsSrc.match(/<BackupRestorePanel\b/g) || [];
  assert.equal(matches.length, 1, "settings.tsx must mount <BackupRestorePanel /> exactly once");

  const repoSrc = readFileSync(
    path.resolve("frontend/src/services/firebase/repositories.ts"),
    "utf8",
  );
  assert.equal(repoSrc.includes("passphrase"), false, "repositories.ts must never send passphrase");
});
