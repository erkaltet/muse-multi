import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CommandError } from "./commandError";
import { SCHEMA_VERSION, type Database, type SqliteModule } from "./db";
import { makeZip, readZip } from "./zip";

// MuseMulti v3.1 — one-click encrypted backup + restore (local file only, never cloud).
//
// The file is a JSON envelope: scrypt(passphrase) -> AES-256-GCM over a ZIP holding
//   manifest.json, store/muse.sqlite (a VACUUM INTO snapshot, settings included), settings.json,
//   vault.json (the vault's secrets, so tokens/keys travel only inside this encryption),
//   employees/<id>/blobs/<sha256> (employee profile bytes), ui-locale when present.
// Chromium login sessions (Partitions/acc-*) are deliberately NOT included: they are machine-bound
// cookies that cannot be restored safely on another machine, so after a restore each account signs
// in again. Library media files are not included either (the store only points at them).
//
// Restore never swaps the live store under the running app: it validates everything, stages the new
// store/employees next to the old ones (`*.restore-pending`), parks the vault entries back in the
// vault under a pending key, and asks for a restart. On the next start `applyPendingRestore` renames
// the old store/employees aside (kept, never deleted) and puts the staged ones in place before the
// store opens.

export const BACKUP_FORMAT = "musemulti-backup";
export const BACKUP_VERSION = 1;
export const BACKUP_EXT = "musemulti-backup";
export const BACKUP_NOTE =
  "Sesi login Chromium tidak ikut backup; setelah restore perlu login ulang tiap akun. File media di library juga tidak ikut.";
const PENDING_VAULT_KEY = "backup:pendingRestore";
const AAD = Buffer.from(`${BACKUP_FORMAT}:${BACKUP_VERSION}`, "utf8");
const SCRYPT = { N: 32768, r: 8, p: 1, keyLen: 32, maxmem: 128 * 1024 * 1024 } as const;
const EMP_ID_RE = /^em_[A-Za-z0-9-]{1,64}$/;
const SHA_RE = /^[0-9a-f]{64}$/;

export interface BackupIncludes {
  store: true;
  settings: true;
  employees: true;
  vault: true;
  chromiumSessions: false;
  libraryFiles: false;
}
const INCLUDES: BackupIncludes = { store: true, settings: true, employees: true, vault: true, chromiumSessions: false, libraryFiles: false };

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  app: "MuseMulti";
  createdAt: string;
  appVersion: string;
  schemaVersion: number;
  includes: BackupIncludes;
  note: string;
}

export interface BackupExportResult {
  path: string;
  bytes: number;
  createdAt: string;
  includes: BackupIncludes;
  employeeFiles: number;
  vaultEntries: number;
  vaultSkipped: number;
  note: string;
}
export interface BackupRestoreResult {
  restartRequired: true;
  staged: true;
  createdAt: string;
  appVersion: string;
  includes: BackupIncludes;
  employeeFiles: number;
  vaultEntries: number;
  note: string;
}

// ------------------------------------------------------------------ envelope crypto

interface Envelope {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  createdAt: string;
  kdf: { name: "scrypt"; salt: string; N: number; r: number; p: number; keyLen: number };
  cipher: { name: "aes-256-gcm"; iv: string; tag: string };
  data: string;
}

function deriveKey(passphrase: string, salt: Buffer, N: number, r: number, p: number, keyLen: number): Buffer {
  return scryptSync(passphrase, salt, keyLen, { N, r, p, maxmem: SCRYPT.maxmem });
}

/** Encrypts the backup ZIP bytes into the `.musemulti-backup` file bytes. */
export function encryptBackup(plain: Buffer, passphrase: string, createdAt = new Date().toISOString()): Buffer {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = deriveKey(passphrase, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p, SCRYPT.keyLen);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(AAD);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  const envelope: Envelope = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt,
    kdf: { name: "scrypt", salt: salt.toString("base64"), N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, keyLen: SCRYPT.keyLen },
    cipher: { name: "aes-256-gcm", iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64") },
    data: data.toString("base64"),
  };
  return Buffer.from(JSON.stringify(envelope), "utf8");
}

/** Decrypts a backup file. A wrong passphrase (or a tampered file) fails the GCM tag: `bad_passphrase`. */
export function decryptBackup(file: Buffer, passphrase: string): Buffer {
  let envelope: Envelope;
  try {
    envelope = JSON.parse(file.toString("utf8")) as Envelope;
  } catch {
    throw new CommandError("File backup tidak terbaca atau bukan backup MuseMulti", "invalid_backup");
  }
  if (
    envelope?.format !== BACKUP_FORMAT ||
    envelope.version !== BACKUP_VERSION ||
    envelope.kdf?.name !== "scrypt" ||
    envelope.cipher?.name !== "aes-256-gcm" ||
    typeof envelope.data !== "string"
  ) {
    throw new CommandError("File backup tidak terbaca atau bukan backup MuseMulti", "invalid_backup");
  }
  const { N, r, p, keyLen } = envelope.kdf;
  // Bound the KDF work a hostile file can ask for.
  if (![N, r, p, keyLen].every((n) => Number.isInteger(n) && n > 0) || N > 1 << 20 || r > 32 || p > 16 || keyLen !== 32) {
    throw new CommandError("File backup tidak terbaca atau bukan backup MuseMulti", "invalid_backup");
  }
  try {
    const key = deriveKey(passphrase, Buffer.from(envelope.kdf.salt, "base64"), N, r, p, keyLen);
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.cipher.iv, "base64"));
    decipher.setAAD(AAD);
    decipher.setAuthTag(Buffer.from(envelope.cipher.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]);
  } catch {
    throw new CommandError("Passphrase salah atau file backup rusak", "bad_passphrase");
  }
}

// ------------------------------------------------------------------ service

export interface BackupVault {
  entries(): { entries: Record<string, string>; skipped: number };
  get(ref: string): string | null;
  set(ref: string, value: string): void;
  delete(ref: string): void;
}
export interface BackupDeps {
  db: Database;
  dbPath: string;
  employeesDir: string;
  roamingDir: string;
  vault: BackupVault;
  settings(): unknown;
  appVersion: string;
  sqlite: SqliteModule;
  saveFileDialog(defaultName: string, ext: typeof BACKUP_EXT): Promise<string | null>;
  openFileDialog(): Promise<string | null>;
  log(level: "info" | "warn" | "error", scope: string, msg: string, data?: Record<string, unknown>): void;
  now?(): number;
}

const pad = (n: number) => String(n).padStart(2, "0");
export function backupFileName(at: number): string {
  const d = new Date(at);
  return `MuseMulti-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.${BACKUP_EXT}`;
}

export class BackupService {
  constructor(private readonly d: BackupDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  /** IPC `backup.export`: save dialog, then the encrypted file. Null when the user cancels. */
  async export(passphrase: string): Promise<BackupExportResult | null> {
    const file = await this.d.saveFileDialog(backupFileName(this.now()), BACKUP_EXT);
    if (!file) return null;
    return this.exportTo(file, passphrase);
  }

  exportTo(file: string, passphrase: string): BackupExportResult {
    if (passphrase.length < 8) throw new CommandError("Passphrase backup minimal 8 karakter", "validation");
    const createdAt = new Date(this.now()).toISOString();
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      app: "MuseMulti",
      createdAt,
      appVersion: this.d.appVersion,
      schemaVersion: SCHEMA_VERSION,
      includes: INCLUDES,
      note: BACKUP_NOTE,
    };
    // Consistent store snapshot (WAL included), taken beside the live store and removed after reading.
    const snap = `${this.d.dbPath}.backup-${process.pid}-${this.now()}.tmp`;
    fs.rmSync(snap, { force: true });
    let storeBytes: Buffer;
    try {
      this.d.db.exec(`VACUUM INTO '${snap.replace(/'/g, "''")}'`);
      storeBytes = fs.readFileSync(snap);
    } finally {
      fs.rmSync(snap, { force: true });
    }
    const entries: { name: string; data: Uint8Array }[] = [
      { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2), "utf8") },
      { name: "store/muse.sqlite", data: storeBytes },
      { name: "settings.json", data: Buffer.from(JSON.stringify(this.d.settings(), null, 2), "utf8") },
    ];
    const { entries: vaultEntries, skipped } = this.d.vault.entries();
    entries.push({ name: "vault.json", data: Buffer.from(JSON.stringify(vaultEntries), "utf8") });
    let employeeFiles = 0;
    for (const empId of this.employeeIds()) {
      const dir = path.join(this.d.employeesDir, empId, "blobs");
      for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
        if (!SHA_RE.test(name)) continue;
        entries.push({ name: `employees/${empId}/blobs/${name}`, data: fs.readFileSync(path.join(dir, name)) });
        employeeFiles++;
      }
    }
    const locale = path.join(this.d.roamingDir, "ui-locale");
    if (fs.existsSync(locale)) entries.push({ name: "ui-locale", data: fs.readFileSync(locale) });
    const bytes = encryptBackup(makeZip(entries, new Date(this.now())), passphrase, createdAt);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes, { mode: 0o600 });
    this.d.log("info", "backup", "exported", { bytes: bytes.length, employeeFiles, vaultEntries: Object.keys(vaultEntries).length, vaultSkipped: skipped });
    return { path: file, bytes: bytes.length, createdAt, includes: INCLUDES, employeeFiles, vaultEntries: Object.keys(vaultEntries).length, vaultSkipped: skipped, note: BACKUP_NOTE };
  }

  /** IPC `backup.restore`: open dialog + passphrase, validate, stage, ask for restart. Null when cancelled. */
  async restore(passphrase: string): Promise<BackupRestoreResult | null> {
    const file = await this.d.openFileDialog();
    if (!file) return null;
    return this.restoreFrom(file, passphrase);
  }

  restoreFrom(file: string, passphrase: string): BackupRestoreResult {
    const plain = decryptBackup(fs.readFileSync(file), passphrase);
    let zip;
    try {
      zip = readZip(plain, { maxEntries: 50_000, maxFileBytes: 2 * 1024 * 1024 * 1024, maxTotalBytes: 4 * 1024 * 1024 * 1024 });
    } catch {
      throw new CommandError("Isi backup rusak atau tidak terbaca", "invalid_backup");
    }
    const byName = new Map(zip.map((e) => [e.name, e.data]));
    const manifest = this.readManifest(byName.get("manifest.json"));
    const store = byName.get("store/muse.sqlite");
    if (!store) throw new CommandError("Backup tidak berisi store MuseMulti", "invalid_backup");
    this.validateStore(store);
    let vaultEntries: Record<string, string> = {};
    const vaultRaw = byName.get("vault.json");
    if (vaultRaw) {
      try {
        const parsed = JSON.parse(vaultRaw.toString("utf8")) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Object.values(parsed).every((v) => typeof v === "string")) throw new Error("shape");
        vaultEntries = parsed as Record<string, string>;
      } catch {
        throw new CommandError("Isi backup rusak atau tidak terbaca", "invalid_backup");
      }
    }
    // Stage employees first (each blob must hash to its name), then the store, then park the vault
    // entries in the vault itself — nothing plaintext is left on disk, and the live data is untouched
    // until the restart applies the staged restore.
    const stagedEmployees = `${this.d.employeesDir}.restore-pending`;
    fs.rmSync(stagedEmployees, { recursive: true, force: true });
    let employeeFiles = 0;
    try {
      for (const e of zip) {
        if (e.dir) continue;
        const m = /^employees\/(em_[A-Za-z0-9-]{1,64})\/blobs\/([0-9a-f]{64})$/.exec(e.name);
        if (m) {
          if (createHash("sha256").update(e.data).digest("hex") !== m[2]) throw new CommandError("Isi backup rusak atau tidak terbaca", "invalid_backup");
          const target = path.join(stagedEmployees, m[1], "blobs", m[2]);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, e.data);
          employeeFiles++;
        } else if (!["manifest.json", "store/muse.sqlite", "settings.json", "vault.json", "ui-locale"].includes(e.name)) {
          throw new CommandError("Isi backup rusak atau tidak terbaca", "invalid_backup");
        }
      }
      fs.mkdirSync(path.dirname(this.d.dbPath), { recursive: true });
      fs.writeFileSync(`${this.d.dbPath}.restore-pending`, store, { mode: 0o600 });
      const locale = byName.get("ui-locale");
      if (locale) fs.writeFileSync(path.join(this.d.roamingDir, "ui-locale.restore-pending"), locale);
      this.d.vault.set(PENDING_VAULT_KEY, JSON.stringify(vaultEntries));
    } catch (err) {
      fs.rmSync(stagedEmployees, { recursive: true, force: true });
      fs.rmSync(`${this.d.dbPath}.restore-pending`, { force: true });
      throw err;
    }
    this.d.log("info", "backup", "restore staged", { createdAt: manifest.createdAt, employeeFiles, vaultEntries: Object.keys(vaultEntries).length });
    return {
      restartRequired: true,
      staged: true,
      createdAt: manifest.createdAt,
      appVersion: manifest.appVersion,
      includes: INCLUDES,
      employeeFiles,
      vaultEntries: Object.keys(vaultEntries).length,
      note: BACKUP_NOTE,
    };
  }

  private employeeIds(): string[] {
    try {
      return fs.readdirSync(this.d.employeesDir).filter((n) => EMP_ID_RE.test(n));
    } catch {
      return [];
    }
  }

  private readManifest(raw: Buffer | undefined): BackupManifest {
    try {
      const m = JSON.parse((raw ?? Buffer.alloc(0)).toString("utf8")) as BackupManifest;
      if (m.format !== BACKUP_FORMAT || m.version !== BACKUP_VERSION || typeof m.createdAt !== "string") throw new Error("shape");
      return m;
    } catch {
      throw new CommandError("Backup tidak berisi manifest MuseMulti yang valid", "invalid_backup");
    }
  }

  /** The staged store must open, pass quick_check, carry the app tables and not be from a newer schema. */
  private validateStore(store: Buffer): void {
    if (store.length < 100 || store.subarray(0, 16).toString("latin1") !== "SQLite format 3\0") {
      throw new CommandError("Store di dalam backup tidak valid", "invalid_backup");
    }
    const tmp = `${this.d.dbPath}.restore-check-${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(tmp), { recursive: true });
    fs.writeFileSync(tmp, store, { mode: 0o600 });
    try {
      const db = new this.d.sqlite.DatabaseSync(tmp, { readOnly: true });
      try {
        const check = db.prepare("PRAGMA quick_check").get() as Record<string, string> | undefined;
        if (!check || Object.values(check)[0] !== "ok") throw new CommandError("Store di dalam backup tidak valid", "invalid_backup");
        const schema = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get() as { value: string } | undefined;
        if (!schema || Number(schema.value) > SCHEMA_VERSION) {
          throw new CommandError("Backup berasal dari versi MuseMulti yang lebih baru; update app dulu sebelum restore", "invalid_backup");
        }
        for (const table of ["settings", "accounts", "employees", "employee_tasks"]) {
          if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) {
            throw new CommandError("Store di dalam backup tidak valid", "invalid_backup");
          }
        }
      } finally {
        db.close();
      }
    } catch (e) {
      if (e instanceof CommandError) throw e;
      throw new CommandError("Store di dalam backup tidak valid", "invalid_backup");
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
}

// ------------------------------------------------------------------ apply on next start

export interface PendingRestorePaths {
  db: string;
  employees: string;
  roaming: string;
}

/**
 * Called at start-up before the store opens: if a restore was staged, the current store/employees are
 * renamed aside with a timestamp (kept for diagnosis/undo, never deleted) and the staged ones take
 * their place. Returns what was kept, or null when nothing was staged.
 */
export function applyPendingRestore(paths: PendingRestorePaths, now = Date.now()): { keptStore: string | null; keptEmployees: string | null } | null {
  const stagedStore = `${paths.db}.restore-pending`;
  if (!fs.existsSync(stagedStore)) return null;
  let keptStore: string | null = null;
  if (fs.existsSync(paths.db)) {
    keptStore = `${paths.db}.before-restore-${now}`;
    fs.renameSync(paths.db, keptStore);
    for (const suffix of ["-wal", "-shm"]) if (fs.existsSync(paths.db + suffix)) fs.renameSync(paths.db + suffix, keptStore + suffix);
  }
  fs.mkdirSync(path.dirname(paths.db), { recursive: true });
  fs.renameSync(stagedStore, paths.db);
  let keptEmployees: string | null = null;
  const stagedEmployees = `${paths.employees}.restore-pending`;
  if (fs.existsSync(stagedEmployees)) {
    if (fs.existsSync(paths.employees)) {
      keptEmployees = `${paths.employees}.before-restore-${now}`;
      fs.renameSync(paths.employees, keptEmployees);
    }
    fs.renameSync(stagedEmployees, paths.employees);
  }
  const stagedLocale = path.join(paths.roaming, "ui-locale.restore-pending");
  if (fs.existsSync(stagedLocale)) fs.renameSync(stagedLocale, path.join(paths.roaming, "ui-locale"));
  return { keptStore, keptEmployees };
}

/** After the vault opens at start-up: put the staged restore's vault entries back, then forget them. */
export function applyPendingVaultRestore(vault: BackupVault): number {
  let raw: string | null = null;
  try {
    raw = vault.get(PENDING_VAULT_KEY);
  } catch {
    return 0;
  }
  if (!raw) return 0;
  let n = 0;
  try {
    const entries = JSON.parse(raw) as Record<string, string>;
    for (const [k, v] of Object.entries(entries)) {
      if (k === PENDING_VAULT_KEY || typeof v !== "string") continue;
      vault.set(k, v);
      n++;
    }
  } catch {
    /* a damaged pending entry is dropped below, never guessed at */
  }
  vault.delete(PENDING_VAULT_KEY);
  return n;
}
