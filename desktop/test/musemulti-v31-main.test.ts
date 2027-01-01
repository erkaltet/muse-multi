import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyPendingRestore, applyPendingVaultRestore, BackupService, decryptBackup, encryptBackup } from "../src/main/backup";
import { openDatabase } from "../src/main/db";
import { TaskService } from "../src/main/employee/tasks";
import { PrivateUpdateService, normalizeReleaseTag, parseLatestRelease } from "../src/main/privateUpdate";
import type { JobRow } from "../src/main/repo";
import { isOverloadOutcome, nextOverloadAttempt } from "../src/shared/overloadRetry";
import { loginItemSettings, startHidden } from "../src/shared/platform";
import type { Asset } from "../src/shared/types";
import { flush, h, seedProfile, useEmployeeHarness } from "./employeeHarness";
import { sqlite } from "./helpers";

// MuseMulti v3.1 (worker B): overload auto-retry, auto-start rules, encrypted backup/restore,
// ruler activity log, private-repo update check.

describe("overload detection", () => {
  const base = { fileCount: 0 };
  it.each([
    [{ state: "completed", resultText: "model_overloaded" }, true],
    [{ state: "completed", resultText: "Sorry, the model is overloaded right now. Please try again later." }, true],
    [{ state: "completed", resultText: "Maaf, layanan sedang sibuk. Coba lagi nanti." }, true],
    [{ state: "failed", errorClass: "PROVIDER_ERROR", errorMessage: "overloaded_error: model_overloaded" }, true],
    [{ state: "failed", errorMessage: "Service is overloaded" }, true],
    // Normal answers and other errors never retry.
    [{ state: "completed", resultText: "Selesai. Berikut ringkasannya: server yang overloaded perlu antrean." }, false],
    [{ state: "completed", resultText: "x".repeat(3000) + " model_overloaded" }, false],
    [{ state: "completed", resultText: "model_overloaded", fileCount: 1 }, false],
    [{ state: "completed", resultText: "model_overloaded", choiceCount: 1 }, false],
    [{ state: "failed", errorClass: "QUOTA_LIMIT", errorMessage: "Tài khoản đã hết hạn mức" }, false],
    [{ state: "failed", errorClass: "PROVIDER_ERROR", errorMessage: "Muse gặp lỗi kỹ thuật" }, false],
    [{ state: "cancelled", errorMessage: "model_overloaded" }, false],
    [{ state: "generating", resultText: "model_overloaded" }, false],
  ] as const)("outcome %o -> %s", (o, want) => {
    expect(isOverloadOutcome({ ...base, ...o })).toBe(want);
  });
  it("chain bound", () => {
    expect(nextOverloadAttempt(0, 10)).toBe(1);
    expect(nextOverloadAttempt(9, 10)).toBe(10);
    expect(nextOverloadAttempt(10, 10)).toBeNull();
    expect(nextOverloadAttempt(0, 0)).toBeNull();
  });
});

describe("auto-start rules", () => {
  it("login item starts hidden in the tray; off removes it", () => {
    expect(loginItemSettings(true)).toEqual({ openAtLogin: true, args: ["--hidden"], name: "MuseMulti" });
    expect(loginItemSettings(false)).toEqual({ openAtLogin: false, args: ["--hidden"], name: "MuseMulti" });
    expect(startHidden(["MuseMulti.exe", "--hidden"])).toBe(true);
    expect(startHidden(["MuseMulti.exe"])).toBe(false);
  });
});

// ------------------------------------------------------------------ retry integration

useEmployeeHarness();

interface Rig {
  tasks: TaskService;
  jobs: Map<string, JobRow>;
  created: { id: string; prompt: string }[];
  assets: Map<string, Asset[]>;
  settings: { max: number; delaySec: number };
}
let rig: Rig | null = null;
function makeRig(settings = { max: 10, delaySec: 5 }): Rig {
  const jobs = new Map<string, JobRow>();
  const created: Rig["created"] = [];
  const assets = new Map<string, Asset[]>();
  let no = 0;
  const tasks = new TaskService(h.store, h.svc, {
    now: () => h.now,
    account: (id) => h.accounts.find((a) => a.id === id) ?? null,
    job: (id) => jobs.get(id) ?? null,
    assets: (id) => assets.get(id) ?? [],
    createChatJob: (i) => {
      const id = `job-${++no}`;
      jobs.set(id, { id, kind: "chat", state: "queued", prompt: i.prompt, accountPref: i.accountId, accountId: null, conversationId: i.conversationId, submitIntentAt: null, acceptedAt: null, errorClass: null, errorMessage: null, resultText: null, resultTextTruncated: false, choices: [], clientRequestId: i.clientRequestId } as unknown as JobRow);
      created.push({ id, prompt: i.prompt });
      return id;
    },
    cancelJob: () => undefined,
    emit: () => undefined,
    log: () => undefined,
    overloadRetrySettings: () => settings,
  });
  return (rig = { tasks, jobs, created, assets, settings });
}
async function employee(): Promise<string> {
  seedProfile("acc-a", "Muse1");
  const e = await h.svc.createFromAccount({ name: "Muse1", accountId: "acc-a" });
  return e.handle;
}
async function answer(r: Rig, jobId: string, patch: Partial<JobRow>): Promise<void> {
  const j = { ...r.jobs.get(jobId)!, accountId: "acc-a", submitIntentAt: h.now, acceptedAt: h.now, conversationId: `mc_${jobId}`, ...patch } as JobRow;
  r.jobs.set(jobId, j);
  r.tasks.onJob(j);
  await flush();
}
afterEach(() => {
  rig?.tasks.stop();
  rig = null;
  vi.useRealTimers();
});

describe("overload auto-retry (new task, same prompt, bounded)", () => {
  it("waits the configured delay, creates a NEW task with the same prompt/title/giver, logs the chain, stops at max", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const r = makeRig({ max: 2, delaySec: 5 });
    const handle = await employee();
    const t = r.tasks.assign({ employee: handle, prompt: "Buat clip hook Makima", title: "Hook Makima", by: { id: "key-ein", label: "Ein (ruler)" } });
    await flush();
    expect(r.created).toHaveLength(1);
    await answer(r, r.created[0].id, { state: "completed", resultText: "model_overloaded" });
    expect(r.tasks.get(t.code)).toMatchObject({ state: "failed", error: "model_overloaded" });
    const scheduled = r.tasks.detail(t.code).events.filter((e) => e.kind === "overload_retry");
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].data).toMatchObject({ attempt: 1, max: 2, delaySec: 5 });

    vi.advanceTimersByTime(4999);
    await flush();
    expect(r.tasks.list()).toHaveLength(1); // not yet
    vi.advanceTimersByTime(1);
    await flush();
    const list = r.tasks.list();
    expect(list).toHaveLength(2);
    const retry1 = list.find((x) => x.code !== t.code)!;
    expect(retry1).toMatchObject({ prompt: "Buat clip hook Makima", title: "Hook Makima", ownerId: "key-ein", ownerLabel: "Ein (ruler)" });
    expect(r.tasks.detail(t.code).events.filter((e) => e.kind === "overload_retry").at(-1)?.data).toMatchObject({ attempt: 1, retryCode: retry1.code });
    expect(r.tasks.detail(retry1.code).events.find((e) => e.kind === "assigned")?.data).toMatchObject({ attempt: 1, retryOf: t.code });

    // Second overload -> attempt 2; third overload -> chain stops (max 2).
    await answer(r, r.created[1].id, { state: "failed", errorClass: "PROVIDER_ERROR", errorMessage: "overloaded_error" });
    vi.advanceTimersByTime(5000);
    await flush();
    expect(r.tasks.list()).toHaveLength(3);
    await answer(r, r.created[2].id, { state: "completed", resultText: "Sorry, the service is overloaded. Try again later." });
    vi.advanceTimersByTime(60_000);
    await flush();
    expect(r.tasks.list()).toHaveLength(3);

    // Activity log carries giver, employee, title, final state and chain position, newest first.
    const log = r.tasks.activityLog(200);
    expect(log.map((x) => x.code)).toEqual([...r.tasks.list()].map((x) => x.code));
    expect(log.at(-1)).toMatchObject({ code: t.code, employeeName: "Muse1", title: "Hook Makima", givenBy: "Ein (ruler)", ownerLabel: "Ein (ruler)", state: "failed", retryAttempt: 0, retryOf: null, retryCode: retry1.code });
    expect(log[0]).toMatchObject({ retryAttempt: 2, state: "failed" });
    expect(r.tasks.activityLog(1)).toHaveLength(1);
  });

  it("never retries a normal answer, an answer with a file, or a non-overload failure", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const r = makeRig();
    const handle = await employee();
    const a = r.tasks.assign({ employee: handle, prompt: "Tugas normal" });
    const b = r.tasks.assign({ employee: handle, prompt: "Tugas berfile" });
    const c = r.tasks.assign({ employee: handle, prompt: "Tugas kuota" });
    await flush();
    await answer(r, r.created[0].id, { state: "completed", resultText: "Beres, ini hasilnya." });
    r.assets.set(r.created[1].id, [{ id: "f1", jobId: r.created[1].id, kind: "file", mime: "video/mp4", bytes: 10, filename: "clip.mp4", path: "/x/clip.mp4", trashedAt: null } as unknown as Asset]);
    await answer(r, r.created[1].id, { state: "completed", resultText: "model_overloaded" });
    await answer(r, r.created[2].id, { state: "failed", errorClass: "QUOTA_LIMIT", errorMessage: "Tài khoản đã hết hạn mức" });
    vi.advanceTimersByTime(600_000);
    await flush();
    expect(r.tasks.list()).toHaveLength(3);
    expect([a, b, c].map((t) => r.tasks.get(t.code).state)).toEqual(["done", "done", "failed"]);
  });

  it("a pending retry survives a restart (rescheduled from the persisted event)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const r = makeRig({ max: 3, delaySec: 5 });
    const handle = await employee();
    const t = r.tasks.assign({ employee: handle, prompt: "Prompt yang sama" });
    await flush();
    await answer(r, r.created[0].id, { state: "completed", resultText: "model_overloaded" });
    r.tasks.stop(); // app closes during the pause
    const r2 = makeRig({ max: 3, delaySec: 5 });
    r2.tasks.recover();
    await flush();
    expect(r2.tasks.list()).toHaveLength(1);
    vi.advanceTimersByTime(5000);
    await flush();
    expect(r2.tasks.list()).toHaveLength(2);
    expect(r2.tasks.list()[0]).toMatchObject({ prompt: "Prompt yang sama" });
    expect(r2.tasks.detail(t.code).events.filter((e) => e.kind === "overload_retry").at(-1)?.data.retryCode).toBe(r2.tasks.list()[0].code);
  });
});

// ------------------------------------------------------------------ backup

describe("encrypted backup", () => {
  it("AES-256-GCM + scrypt roundtrip; wrong passphrase and tampering fail", () => {
    const plain = Buffer.from("isi backup rahasia", "utf8");
    const file = encryptBackup(plain, "passphrase-benar");
    expect(file.toString("utf8")).not.toContain("rahasia");
    expect(decryptBackup(file, "passphrase-benar")).toEqual(plain);
    expect(() => decryptBackup(file, "passphrase-salah")).toThrowError(expect.objectContaining({ code: "bad_passphrase" }));
    const tampered = Buffer.from(file.toString("utf8").replace(/"data":"(.)/, (_m, c: string) => `"data":"${c === "A" ? "B" : "A"}`), "utf8");
    expect(() => decryptBackup(tampered, "passphrase-benar")).toThrowError(expect.objectContaining({ code: "bad_passphrase" }));
  });

  it("export -> restore stages store+employees+vault, keeps the old store aside on apply, sessions excluded", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mm-backup-"));
    try {
      const dbPath = path.join(dir, "data", "muse.sqlite");
      const { db } = openDatabase(sqlite, dbPath, path.join(dir, "backups"));
      db.prepare("INSERT INTO settings(key,value) VALUES('theme','\"succubus\"')").run();
      const employeesDir = path.join(dir, "employees");
      const blob = Buffer.from("profil karyawan", "utf8");
      const { createHash } = require("node:crypto") as typeof import("node:crypto");
      const sha = createHash("sha256").update(blob).digest("hex");
      fs.mkdirSync(path.join(employeesDir, "em_test1", "blobs"), { recursive: true });
      fs.writeFileSync(path.join(employeesDir, "em_test1", "blobs", sha), blob);
      const vaultData = new Map<string, string>([["githubUpdateToken", "token-rahasia-123"]]);
      const vault = {
        entries: () => ({ entries: Object.fromEntries(vaultData), skipped: 0 }),
        get: (k: string) => vaultData.get(k) ?? null,
        set: (k: string, v: string) => void vaultData.set(k, v),
        delete: (k: string) => void vaultData.delete(k),
      };
      const svc = new BackupService({
        db,
        dbPath,
        employeesDir,
        roamingDir: dir,
        vault,
        settings: () => ({ theme: "succubus" }),
        appVersion: "3.1.0",
        sqlite,
        saveFileDialog: async () => null,
        openFileDialog: async () => null,
        log: () => undefined,
      });
      const file = path.join(dir, "cadangan.musemulti-backup");
      const out = svc.exportTo(file, "passphrase-benar");
      expect(out).toMatchObject({ employeeFiles: 1, vaultEntries: 1, includes: { store: true, settings: true, employees: true, vault: true, chromiumSessions: false, libraryFiles: false } });
      expect(out.note).toContain("login ulang");
      expect(fs.readFileSync(file, "utf8")).not.toContain("token-rahasia-123");
      db.close();

      expect(() => svc.restoreFrom(file, "passphrase-salah")).toThrowError(expect.objectContaining({ code: "bad_passphrase" }));
      expect(fs.existsSync(`${dbPath}.restore-pending`)).toBe(false);

      const restored = svc.restoreFrom(file, "passphrase-benar");
      expect(restored).toMatchObject({ restartRequired: true, staged: true, employeeFiles: 1, vaultEntries: 1 });
      expect(fs.existsSync(`${dbPath}.restore-pending`)).toBe(true);
      expect(fs.readFileSync(path.join(`${employeesDir}.restore-pending`, "em_test1", "blobs", sha))).toEqual(blob);
      // Live store untouched until restart; then old store/employees are renamed aside, not deleted.
      const applied = applyPendingRestore({ db: dbPath, employees: employeesDir, roaming: dir }, 123456);
      expect(applied?.keptStore).toBe(`${dbPath}.before-restore-123456`);
      expect(fs.existsSync(applied!.keptStore!)).toBe(true);
      expect(fs.existsSync(applied!.keptEmployees!)).toBe(true);
      expect(fs.readFileSync(dbPath).subarray(0, 15).toString()).toBe("SQLite format 3");
      expect(fs.readFileSync(path.join(employeesDir, "em_test1", "blobs", sha))).toEqual(blob);
      expect(applyPendingRestore({ db: dbPath, employees: employeesDir, roaming: dir })).toBeNull();
      // Vault entries come back through the pending key, then the key is gone.
      vaultData.delete("githubUpdateToken");
      expect(applyPendingVaultRestore(vault)).toBe(1);
      expect(vaultData.get("githubUpdateToken")).toBe("token-rahasia-123");
      expect(applyPendingVaultRestore(vault)).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ------------------------------------------------------------------ private update

describe("repo update check (public since v3.2.3)", () => {
  const fakeVault = () => {
    const m = new Map<string, string>();
    return { m, get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), delete: (k: string) => void m.delete(k) };
  };
  it("v3.2.3: without a token the public check works and sends no Authorization", async () => {
    const seen: { auth?: string }[] = [];
    const svc = new PrivateUpdateService(fakeVault(), "3.0.0", async (_url, init) => {
      seen.push({ auth: init.headers.Authorization });
      return {
        ok: true,
        status: 200,
        json: async () => ({ tag_name: "v3.1.0", html_url: "https://github.com/erkaltet/muse-multi/releases/tag/v3.1.0", assets: [] }),
      };
    });
    const r = await svc.check();
    expect(r).toMatchObject({ status: "ok", current: "3.0.0", latest: "3.1.0", updateAvailable: true, hasToken: false });
    expect(seen).toEqual([{ auth: undefined }]);
  });
  it("with a token: compares versions and picks the installer asset; token never in the result", async () => {
    const vault = fakeVault();
    const seen: { url: string; auth?: string }[] = [];
    const svc = new PrivateUpdateService(vault, "3.0.0", async (url, init) => {
      seen.push({ url, auth: init.headers.Authorization });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: "v3.1.0",
          html_url: "https://github.com/erkaltet/muse-multi/releases/tag/v3.1.0",
          assets: [{ name: "notes.txt" }, { name: "MuseMulti-3.1.0-Setup-win-x64.exe" }],
        }),
      };
    });
    expect(svc.setToken("  ghp_rahasia  ")).toEqual({ hasToken: true });
    expect(vault.m.get("githubUpdateToken")).toBe("ghp_rahasia");
    const r = await svc.check();
    expect(seen).toEqual([{ url: "https://api.github.com/repos/erkaltet/muse-multi/releases/latest", auth: "Bearer ghp_rahasia" }]);
    expect(r).toMatchObject({ status: "ok", current: "3.0.0", latest: "3.1.0", updateAvailable: true, assetName: "MuseMulti-3.1.0-Setup-win-x64.exe", hasToken: true });
    expect(JSON.stringify(r)).not.toContain("ghp_rahasia");
    expect(svc.setToken(null)).toEqual({ hasToken: false });
  });
  it("v3.2.3: a rejected saved token retries without it instead of failing", async () => {
    const vault = fakeVault();
    vault.set("githubUpdateToken", "ghp_salah");
    const svc = new PrivateUpdateService(vault, "3.1.0", async (_url, init) =>
      init.headers.Authorization
        ? { ok: false, status: 404, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => ({ tag_name: "v3.2.0", html_url: "https://github.com/erkaltet/muse-multi/releases/tag/v3.2.0", assets: [] }) },
    );
    expect(await svc.check()).toMatchObject({ status: "ok", latest: "3.2.0", hasToken: true, updateAvailable: true });
  });
  it("tag parsing and same-version comparison", () => {
    expect(normalizeReleaseTag("v3.1")).toBe("3.1.0");
    expect(normalizeReleaseTag("release-3")).toBeNull();
    expect(parseLatestRelease({ tag_name: "v3.0.0", html_url: "https://github.com/x/y", assets: [] }, "3.0.0")).toMatchObject({ latest: "3.0.0", updateAvailable: false, assetName: null });
    expect(parseLatestRelease({ tag_name: "v2.9.9" }, "3.0.0").updateAvailable).toBe(false);
  });
});
