export const BACKUP_ARCHIVE_FORMAT_VERSION = "2.0";
export const BACKUP_ENVELOPE_FORMAT = "healthguardian-encrypted-backup";
export const BACKUP_PBKDF2_ITERATIONS = 210_000;
export const MIN_BACKUP_PASSPHRASE_LENGTH = 10;

export type BackupErrorCode =
  | "WEAK_PASSPHRASE"
  | "WRONG_PASSPHRASE_OR_CORRUPT"
  | "CHECKSUM_MISMATCH"
  | "UNSUPPORTED_ARCHIVE_VERSION"
  | "INVALID_ARCHIVE_SCHEMA";

export class BackupArchiveError extends Error {
  code: BackupErrorCode;
  constructor(code: BackupErrorCode, message: string) {
    super(message);
    this.name = "BackupArchiveError";
    this.code = code;
  }
}

export interface BackupRecordCounts {
  profile: number;
  healthProfile: number;
  trackerDefinitions: number;
  dailyCheckins: number;
  healthRecords: number;
  medicalReports: number;
  goals: number;
  notifications: number;
  supportRequests: number;
}

export interface BackupCollections {
  profile: Record<string, unknown> | null;
  healthProfile: Record<string, unknown> | null;
  trackerDefinitions: Array<Record<string, unknown>>;
  dailyCheckins: Array<Record<string, unknown>>;
  healthRecords: Array<Record<string, unknown>>;
  medicalReports: Array<Record<string, unknown>>;
  goals: Array<Record<string, unknown>>;
  notifications: Array<Record<string, unknown>>;
  supportRequests: Array<Record<string, unknown>>;
  localDocuments?: Array<Record<string, unknown>> | undefined;
}

export interface BackupArchive {
  archiveFormatVersion: string;
  schemaVersion: number;
  exportedAt: string;
  sourceUidHint?: string | undefined;
  includesDocuments: boolean;
  recordCounts: BackupRecordCounts;
  payloadSha256: string;
  collections: BackupCollections;
}

export interface EncryptedBackupEnvelope {
  format: string;
  archiveFormatVersion: string;
  kdf: {
    algorithm: "PBKDF2";
    hash: "SHA-256";
    iterations: number;
    saltBase64: string;
  };
  cipher: {
    algorithm: "AES-256-GCM";
    ivBase64: string;
  };
  payloadSha256: string;
  ciphertextBase64: string;
}

export function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalJson(item));
  }
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        sorted[key] = canonicalJson(v);
      }
    }
    return sorted;
  }
  return value;
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto subtle API is unavailable in this environment.");
  }
  return subtle;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export async function computePayloadSha256(collections: BackupCollections): Promise<string> {
  const subtle = getSubtleCrypto();
  const encoded = new TextEncoder().encode(JSON.stringify(canonicalJson(collections)));
  const digest = await subtle.digest("SHA-256", encoded);
  return bytesToHex(new Uint8Array(digest));
}

export async function validateBackupArchive(raw: unknown): Promise<BackupArchive> {
  if (!raw || typeof raw !== "object") {
    throw new BackupArchiveError(
      "INVALID_ARCHIVE_SCHEMA",
      "Backup file is not a valid JSON object.",
    );
  }
  const obj = raw as Record<string, unknown>;
  if (obj["archiveFormatVersion"] !== BACKUP_ARCHIVE_FORMAT_VERSION) {
    throw new BackupArchiveError(
      "UNSUPPORTED_ARCHIVE_VERSION",
      `Unsupported archive format version: ${String(obj["archiveFormatVersion"] ?? "unknown")}.`,
    );
  }
  if (obj["schemaVersion"] !== 2 || !obj["collections"] || typeof obj["collections"] !== "object") {
    throw new BackupArchiveError(
      "INVALID_ARCHIVE_SCHEMA",
      "Backup archive is missing required v2 collections.",
    );
  }
  const cols = obj["collections"] as Record<string, unknown>;
  const requiredArrays = [
    "trackerDefinitions",
    "dailyCheckins",
    "healthRecords",
    "medicalReports",
    "goals",
    "notifications",
    "supportRequests",
  ];
  for (const key of requiredArrays) {
    if (!Array.isArray(cols[key])) {
      throw new BackupArchiveError(
        "INVALID_ARCHIVE_SCHEMA",
        `Backup archive collection '${key}' must be an array.`,
      );
    }
  }
  const expectedSha = typeof obj["payloadSha256"] === "string" ? obj["payloadSha256"] : "";
  if (!/^[0-9a-f]{64}$/i.test(expectedSha)) {
    throw new BackupArchiveError(
      "INVALID_ARCHIVE_SCHEMA",
      "Backup archive is missing a valid SHA-256 checksum.",
    );
  }
  const computedSha = await computePayloadSha256(cols as unknown as BackupCollections);
  if (computedSha.toLowerCase() !== expectedSha.toLowerCase()) {
    throw new BackupArchiveError(
      "CHECKSUM_MISMATCH",
      "Backup payload checksum verification failed. The file may be corrupted or tampered with.",
    );
  }
  return raw as BackupArchive;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const baseKey = await subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: toArrayBuffer(salt),
      iterations,
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptBackupArchive(
  archive: BackupArchive,
  passphrase: string,
): Promise<EncryptedBackupEnvelope> {
  if (typeof passphrase !== "string" || passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
    throw new BackupArchiveError(
      "WEAK_PASSPHRASE",
      `Backup passphrase must be at least ${MIN_BACKUP_PASSPHRASE_LENGTH} characters long.`,
    );
  }
  const validated = await validateBackupArchive(archive);
  const subtle = getSubtleCrypto();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, BACKUP_PBKDF2_ITERATIONS);
  const plaintext = new TextEncoder().encode(JSON.stringify(validated));
  const ciphertextBuf = await subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    key,
    plaintext,
  );

  return {
    format: BACKUP_ENVELOPE_FORMAT,
    archiveFormatVersion: BACKUP_ARCHIVE_FORMAT_VERSION,
    kdf: {
      algorithm: "PBKDF2",
      hash: "SHA-256",
      iterations: BACKUP_PBKDF2_ITERATIONS,
      saltBase64: bytesToBase64(salt),
    },
    cipher: {
      algorithm: "AES-256-GCM",
      ivBase64: bytesToBase64(iv),
    },
    payloadSha256: validated.payloadSha256,
    ciphertextBase64: bytesToBase64(new Uint8Array(ciphertextBuf)),
  };
}

export async function decryptBackupArchive(
  envelope: unknown,
  passphrase: string,
): Promise<BackupArchive> {
  if (!envelope || typeof envelope !== "object") {
    throw new BackupArchiveError(
      "INVALID_ARCHIVE_SCHEMA",
      "Encrypted backup is not a valid JSON object.",
    );
  }
  const env = envelope as Record<string, unknown>;
  if (env["format"] !== BACKUP_ENVELOPE_FORMAT) {
    throw new BackupArchiveError("INVALID_ARCHIVE_SCHEMA", "Unrecognized encrypted backup format.");
  }
  if (env["archiveFormatVersion"] !== BACKUP_ARCHIVE_FORMAT_VERSION) {
    throw new BackupArchiveError(
      "UNSUPPORTED_ARCHIVE_VERSION",
      `Unsupported encrypted backup version: ${String(env["archiveFormatVersion"] ?? "unknown")}.`,
    );
  }
  if (typeof passphrase !== "string" || passphrase.length === 0) {
    throw new BackupArchiveError("WEAK_PASSPHRASE", "Enter your backup passphrase to decrypt.");
  }

  const kdf = env["kdf"] as Record<string, unknown> | undefined;
  const cipher = env["cipher"] as Record<string, unknown> | undefined;
  if (
    !kdf ||
    kdf["algorithm"] !== "PBKDF2" ||
    kdf["hash"] !== "SHA-256" ||
    typeof kdf["iterations"] !== "number" ||
    !Number.isInteger(kdf["iterations"]) ||
    kdf["iterations"] < 100_000 ||
    kdf["iterations"] > 1_000_000 ||
    typeof kdf["saltBase64"] !== "string" ||
    !cipher ||
    cipher["algorithm"] !== "AES-256-GCM" ||
    typeof cipher["ivBase64"] !== "string" ||
    typeof env["payloadSha256"] !== "string" ||
    !/^[0-9a-f]{64}$/i.test(env["payloadSha256"]) ||
    typeof env["ciphertextBase64"] !== "string"
  ) {
    throw new BackupArchiveError("INVALID_ARCHIVE_SCHEMA", "Encrypted backup header is malformed.");
  }

  let salt: Uint8Array;
  let iv: Uint8Array;
  let ciphertext: Uint8Array;
  try {
    salt = base64ToBytes(kdf["saltBase64"]);
    iv = base64ToBytes(cipher["ivBase64"]);
    ciphertext = base64ToBytes(env["ciphertextBase64"]);
  } catch {
    throw new BackupArchiveError("INVALID_ARCHIVE_SCHEMA", "Encrypted backup encoding is invalid.");
  }
  if (salt.length < 16 || iv.length !== 12) {
    throw new BackupArchiveError(
      "INVALID_ARCHIVE_SCHEMA",
      "Encrypted backup salt or IV length is invalid.",
    );
  }

  let plaintextBytes: ArrayBuffer;
  try {
    const key = await deriveAesKey(passphrase, salt, kdf["iterations"]);
    plaintextBytes = await getSubtleCrypto().decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext),
    );
  } catch {
    throw new BackupArchiveError(
      "WRONG_PASSPHRASE_OR_CORRUPT",
      "Could not decrypt backup. Check your passphrase or verify the file is not corrupted.",
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(plaintextBytes));
  } catch {
    throw new BackupArchiveError(
      "WRONG_PASSPHRASE_OR_CORRUPT",
      "Decrypted backup payload is not valid JSON.",
    );
  }

  const archive = await validateBackupArchive(parsed);
  if (
    typeof env["payloadSha256"] === "string" &&
    env["payloadSha256"].toLowerCase() !== archive.payloadSha256.toLowerCase()
  ) {
    throw new BackupArchiveError(
      "CHECKSUM_MISMATCH",
      "Encrypted backup envelope checksum does not match decrypted payload.",
    );
  }
  return archive;
}
