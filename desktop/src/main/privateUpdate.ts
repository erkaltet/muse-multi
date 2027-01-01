import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { registerSecret } from "../shared/redact";
import { isNewer, isVersion } from "../shared/updates";
import {
  AUTO_UPDATE_CHECK_INTERVAL_MS,
  AUTO_UPDATE_FIRST_DELAY_MS,
  AUTO_UPDATE_IDLE_RETRY_MS,
  autoUpdateDecision,
} from "../shared/autoUpdate";

// MuseMulti update against the GitHub repo erkaltet/muse-multi. The repo was private until v3.2.2, so
// the check needed a GitHub token saved in the vault (`githubUpdateToken`, via `update.setToken`).
// v3.2.3: the repo is public, so no token is required — a saved token is still sent when present (and a
// rejected one is retried without it, never a hard failure). The user's own "Unduh dan pasang" click
// (v3.2.2) still works, and v3.2.3 adds automatic update on top of the same path: check on app open and
// every 12 hours, download the release zip in the background, verify its SHA-256 against the release
// .sha256.txt, stage it, then hand over to the bundle's own install.ps1 and relaunch ONLY while no
// job/generation is running — while work runs it waits and retries, never interrupts. Any failure keeps
// the running version and retries at the next check. The upstream SITE_URL updater is never used here.

export const GITHUB_UPDATE_TOKEN_KEY = "githubUpdateToken";
export const PRIVATE_REPO = "erkaltet/muse-multi";
const RELEASES_LATEST_URL = `https://api.github.com/repos/${PRIVATE_REPO}/releases/latest`;

export interface PrivateUpdateResult {
  status: "ok" | "error";
  current: string;
  latest: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
  assetName: string | null;
  /** GitHub release body (changelog) shown in the app's update check. */
  releaseNotes: string | null;
  hasToken: boolean;
  /** Clear Indonesian explanation for the UI when status is not "ok" (never contains the token). */
  message: string | null;
  /** Aliases for the Settings UI: available=updateAvailable, latestVersion/version=latest, currentVersion=current, url/htmlUrl=releaseUrl. */
  available: boolean;
  latestVersion: string | null;
  version: string | null;
  currentVersion: string;
  url: string | null;
  htmlUrl: string | null;
}

type PrivateUpdateCore = Omit<PrivateUpdateResult, "available" | "latestVersion" | "version" | "currentVersion" | "url" | "htmlUrl">;
function aliasFields(r: Pick<PrivateUpdateCore, "updateAvailable" | "latest" | "current" | "releaseUrl">) {
  return { available: r.updateAvailable, latestVersion: r.latest, version: r.latest, currentVersion: r.current, url: r.releaseUrl, htmlUrl: r.releaseUrl };
}
function withAliases(r: PrivateUpdateCore): PrivateUpdateResult {
  return { ...r, ...aliasFields(r) };
}

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text?: () => Promise<string>; arrayBuffer?: () => Promise<ArrayBuffer> }>;

export interface PrivateInstallResult {
  status: "installing" | "busy" | "up_to_date" | "error";
  version: string | null;
  /** Clear Indonesian explanation for the UI (never contains the token). */
  message: string;
}

/** Everything install() needs from the host; injected so tests run without Electron or Windows. */
export interface PrivateInstallDeps {
  /** Jobs/generation running right now; install is refused while > 0. */
  inFlight(): number;
  /** Folder the verified zip is staged in (outside the app folder and the data folders). */
  stagingDir: string;
  /** Extracts the staged zip into dest (PowerShell Expand-Archive on Windows). */
  extractZip(zipPath: string, dest: string): Promise<void>;
  /** Starts the bundle's install.ps1 for installRoot, detached, through cmd's `start`. */
  spawnInstaller(scriptPath: string, installRoot: string): void;
  /** Where the new version installs: the folder holding app-<version>, or the portable folder. */
  installRoot: string;
  quit(): void;
  log?(level: string, message: string, data?: Record<string, unknown>): void;
  /** v3.2.3 automatic update: the Settings toggle, read fresh at every step (default on). */
  autoEnabled?(): boolean;
  /** v3.2.3: in-app notice right before an automatic install restarts the app. */
  notifyAutoInstall?(version: string): void;
  /** v3.2.3: every automatic-update status change, for the Settings card. */
  onAutoStatus?(status: AutoUpdateStatus): void;
  /** Injectable timers so tests drive the scheduler without real waits. */
  timers?: {
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(id: unknown): void;
    setInterval(fn: () => void, ms: number): unknown;
    clearInterval(id: unknown): void;
  };
}

export type AutoUpdateState = "off" | "idle" | "checking" | "downloading" | "waiting_idle" | "installing" | "up_to_date" | "error";

/** What Settings › Tentang shows about automatic update, including the just-updated changelog. */
export interface AutoUpdateStatus {
  enabled: boolean;
  state: AutoUpdateState;
  current: string;
  latest: string | null;
  /** Clear Indonesian status line (never contains the token). */
  message: string | null;
  checkedAt: number | null;
  /** Set on the first run after an update installed: previous version + release notes, until dismissed. */
  justUpdated: { from: string; to: string; notes: string | null } | null;
}

interface ReleaseAsset { name: string; id: number }

/** The portable zip + its checksum file from a release's assets; null when either is missing. */
export function pickInstallAssets(assets: unknown): { zip: ReleaseAsset; sha: ReleaseAsset } | null {
  const list = (Array.isArray(assets) ? assets : []).filter(
    (a): a is ReleaseAsset => !!a && typeof (a as ReleaseAsset).name === "string" && typeof (a as ReleaseAsset).id === "number",
  );
  const zip = list.find((a) => /^MuseMulti-portable-.+\.zip$/i.test(a.name));
  const sha = zip ? list.find((a) => a.name.toLowerCase() === `${zip.name.toLowerCase()}.sha256.txt`) : undefined;
  return zip && sha ? { zip, sha } : null;
}

/** `<hash>  <name>` line for zipName in a .sha256.txt body; lowercase hex or null. */
export function parseSha256File(body: string, zipName: string): string | null {
  for (const line of body.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line.trim());
    if (m && m[2].trim().toLowerCase() === zipName.toLowerCase()) return m[1].toLowerCase();
  }
  return null;
}

/** Install root for an exe path: parent of an app-<version> folder, else the exe's own folder. */
export function installRootForExe(exePath: string): string {
  const dir = path.dirname(exePath);
  return /^app-\d+\.\d+\.\d+/.test(path.basename(dir)) ? path.dirname(dir) : dir;
}

/** `v3.1` / `3.1.0` / `v3.1.0-beta.1` -> a semver string, or null when the tag is not a version. */
export function normalizeReleaseTag(tag: unknown): string | null {
  if (typeof tag !== "string") return null;
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?(-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(tag.trim());
  if (!m) return null;
  const v = `${m[1]}.${m[2]}.${m[3] ?? "0"}${m[4] ?? ""}`;
  return isVersion(v) ? v : null;
}

interface ReleaseShape {
  tag_name?: unknown;
  html_url?: unknown;
  assets?: unknown;
  body?: unknown;
}

/** Parses a GitHub "latest release" answer into the check result (pure; mock-fetch tested). */
export function parseLatestRelease(raw: unknown, current: string): Omit<PrivateUpdateResult, "hasToken"> {
  const core = parseLatestReleaseCore(raw, current);
  return { ...core, ...aliasFields(core) };
}
function parseLatestReleaseCore(raw: unknown, current: string): Omit<PrivateUpdateCore, "hasToken"> {
  const r = (raw ?? {}) as ReleaseShape;
  const latest = normalizeReleaseTag(r.tag_name);
  if (!latest) {
    return { status: "error", current, latest: null, updateAvailable: false, releaseUrl: null, assetName: null, releaseNotes: null, message: "Rilis terbaru di GitHub tidak terbaca versinya" };
  }
  const releaseUrl = typeof r.html_url === "string" && r.html_url.startsWith("https://github.com/") ? r.html_url : null;
  const assets = Array.isArray(r.assets) ? r.assets.filter((a): a is { name: string } => !!a && typeof (a as { name?: unknown }).name === "string") : [];
  const asset =
    assets.find((a) => /\.exe$/i.test(a.name)) ?? assets.find((a) => /musemulti/i.test(a.name) && /\.(zip|msi)$/i.test(a.name)) ?? assets[0] ?? null;
  return {
    status: "ok",
    current,
    latest,
    updateAvailable: isNewer(latest, current),
    releaseUrl,
    assetName: asset?.name ?? null,
    releaseNotes: typeof r.body === "string" && r.body.trim() ? r.body.trim().slice(0, 8000) : null,
    message: null,
  };
}

export interface UpdateTokenVault {
  get(ref: string): string | null;
  set(ref: string, value: string): void;
  delete(ref: string): void;
}

/** A downloaded, checksum-verified, extracted bundle ready for install.ps1. */
interface StagedUpdate {
  version: string;
  script: string;
  notes: string | null;
}

export class PrivateUpdateService {
  private staged: StagedUpdate | null = null;
  private autoState: AutoUpdateState = "idle";
  private autoLatest: string | null = null;
  private autoMessage: string | null = null;
  private autoCheckedAt: number | null = null;
  private justUpdated: AutoUpdateStatus["justUpdated"] = null;
  private autoTimers: unknown[] = [];
  private autoRunning = false;
  private autoStarted = false;

  constructor(
    private readonly vault: UpdateTokenVault,
    private readonly current: string,
    private readonly fetchFn: FetchLike,
    private readonly installDeps?: PrivateInstallDeps,
  ) {
    this.readPending();
  }

  private token(): string | null {
    try {
      const t = this.vault.get(GITHUB_UPDATE_TOKEN_KEY)?.trim();
      return t ? t : null;
    } catch {
      return null; // saved but unreadable here: same as no token, and no token is needed any more
    }
  }

  /** IPC `update.setToken`: save (or clear with null/empty) the optional GitHub token in the vault. */
  setToken(token: string | null): { hasToken: boolean } {
    const t = token?.trim();
    if (!t) {
      this.vault.delete(GITHUB_UPDATE_TOKEN_KEY);
      return { hasToken: false };
    }
    registerSecret(t);
    this.vault.set(GITHUB_UPDATE_TOKEN_KEY, t);
    return { hasToken: true };
  }

  /**
   * One GitHub request. The repo is public: no token is sent unless one is saved, and a saved token
   * GitHub rejects (401/403/404) is retried once without it instead of failing the update.
   */
  private async github(url: string, accept: string): Promise<Awaited<ReturnType<FetchLike>>> {
    const token = this.token();
    const headers = (withToken: boolean): Record<string, string> => ({
      ...(withToken && token ? { Authorization: `Bearer ${token}` } : {}),
      Accept: accept,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "MuseMulti",
    });
    const res = await this.fetchFn(url, { headers: headers(true) });
    if (token && (res.status === 401 || res.status === 403 || res.status === 404)) {
      return this.fetchFn(url, { headers: headers(false) });
    }
    return res;
  }

  /** Latest release raw JSON, or a clear Indonesian error message. */
  private async fetchLatest(): Promise<{ raw: unknown } | { error: string }> {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.github(RELEASES_LATEST_URL, "application/vnd.github+json");
    } catch {
      return { error: "Tidak bisa menghubungi GitHub; cek koneksi lalu coba lagi" };
    }
    if (!res.ok) return { error: `GitHub menjawab ${res.status}; coba lagi nanti` };
    try {
      return { raw: await res.json() };
    } catch {
      return { error: "Jawaban GitHub tidak terbaca" };
    }
  }

  /** IPC `update.checkPrivate`: latest release of the public repo vs this app's version. No token needed. */
  async check(): Promise<PrivateUpdateResult> {
    const hasToken = !!this.token();
    const got = await this.fetchLatest();
    if ("error" in got) {
      return withAliases({ status: "error", current: this.current, latest: null, updateAvailable: false, releaseUrl: null, assetName: null, releaseNotes: null, hasToken, message: got.error });
    }
    return { ...parseLatestRelease(got.raw, this.current), hasToken };
  }

  /**
   * Download + checksum-verify + stage the latest release (no install). Safe while jobs run: nothing
   * here touches the running app. An already-staged same version is reused, never re-downloaded.
   */
  private async downloadLatest(): Promise<{ staged: StagedUpdate } | { result: PrivateInstallResult }> {
    const d = this.installDeps;
    if (!d) return { result: { status: "error", version: null, message: "Pemasangan update belum siap di app ini" } };
    const got = await this.fetchLatest();
    if ("error" in got) return { result: { status: "error", version: null, message: got.error } };
    const parsed = parseLatestRelease(got.raw, this.current);
    if (parsed.status !== "ok" || !parsed.latest)
      return { result: { status: "error", version: null, message: parsed.message ?? "Rilis terbaru di GitHub tidak terbaca" } };
    if (!parsed.updateAvailable)
      return { result: { status: "up_to_date", version: parsed.latest, message: "Sudah versi terbaru, tidak ada yang dipasang" } };
    if (this.staged?.version === parsed.latest && fs.existsSync(this.staged.script)) return { staged: this.staged };
    const assets = pickInstallAssets((got.raw as ReleaseShape).assets);
    if (!assets)
      return { result: { status: "error", version: parsed.latest, message: "Rilis terbaru tidak punya zip portable + berkas checksum; update tidak dipasang" } };
    const assetUrl = (id: number) => `https://api.github.com/repos/${PRIVATE_REPO}/releases/assets/${id}`;
    let expected: string | null;
    let zipBytes: Buffer;
    try {
      const shaRes = await this.github(assetUrl(assets.sha.id), "application/octet-stream");
      if (!shaRes.ok) return { result: { status: "error", version: parsed.latest, message: `Unduh checksum gagal (GitHub ${shaRes.status}); update tidak dipasang` } };
      expected = shaRes.text ? parseSha256File(await shaRes.text(), assets.zip.name) : null;
      if (!expected) return { result: { status: "error", version: parsed.latest, message: "Berkas checksum rilis tidak terbaca; update tidak dipasang" } };
      const zipRes = await this.github(assetUrl(assets.zip.id), "application/octet-stream");
      if (!zipRes.ok) return { result: { status: "error", version: parsed.latest, message: `Unduh zip update gagal (GitHub ${zipRes.status}); update tidak dipasang` } };
      if (!zipRes.arrayBuffer) return { result: { status: "error", version: parsed.latest, message: "Unduhan update tidak terbaca; versi sekarang tetap dipakai" } };
      zipBytes = Buffer.from(await zipRes.arrayBuffer());
    } catch {
      return { result: { status: "error", version: parsed.latest, message: "Unduhan update gagal di tengah jalan; versi sekarang tetap dipakai" } };
    }
    const actual = createHash("sha256").update(zipBytes).digest("hex");
    if (actual !== expected)
      return { result: { status: "error", version: parsed.latest, message: "Checksum zip update tidak cocok; berkas dibuang, versi sekarang tetap dipakai" } };
    // Stage outside the app/data folders; only a complete, verified bundle reaches install.ps1,
    // which keeps the previous version for rollback and never touches data.
    const stage = path.join(d.stagingDir, `v${parsed.latest}`);
    try {
      fs.rmSync(stage, { recursive: true, force: true });
      fs.mkdirSync(stage, { recursive: true });
      const zipPath = path.join(stage, assets.zip.name);
      fs.writeFileSync(zipPath, zipBytes);
      const bundle = path.join(stage, "bundle");
      await d.extractZip(zipPath, bundle);
      const script = path.join(bundle, "install.ps1");
      if (!fs.existsSync(script) || !fs.existsSync(path.join(bundle, "app.zip")))
        return { result: { status: "error", version: parsed.latest, message: "Isi zip update tidak lengkap; versi sekarang tetap dipakai" } };
      this.staged = { version: parsed.latest, script, notes: parsed.releaseNotes };
      return { staged: this.staged };
    } catch {
      return { result: { status: "error", version: parsed.latest, message: "Menyiapkan pemasangan update gagal; versi sekarang tetap dipakai" } };
    }
  }

  /** Hand a staged bundle to install.ps1 and quit so it can replace the app and relaunch. Idle only. */
  private installStaged(staged: StagedUpdate): PrivateInstallResult {
    const d = this.installDeps!;
    if (d.inFlight() > 0)
      return { status: "busy", version: staged.version, message: "Ada tugas warga berjalan; pemasangan menunggu sampai selesai" };
    try {
      this.writePending(staged);
      d.log?.("info", "update install", { from: this.current, to: staged.version });
      d.spawnInstaller(staged.script, d.installRoot);
    } catch {
      return { status: "error", version: staged.version, message: "Menyiapkan pemasangan update gagal; versi sekarang tetap dipakai" };
    }
    setTimeout(() => d.quit(), 600);
    return { status: "installing", version: staged.version, message: `Memasang versi ${staged.version}; app akan restart sendiri` };
  }

  /**
   * IPC `update.installPrivate` — the user's "Unduh dan pasang" click. Refuses while jobs run (before
   * any download), then downloads + verifies + installs. Any failure leaves the running version untouched.
   */
  async install(): Promise<PrivateInstallResult> {
    const d = this.installDeps;
    if (!d) return { status: "error", version: null, message: "Pemasangan update belum siap di app ini" };
    const running = d.inFlight();
    if (running > 0)
      return { status: "busy", version: null, message: `Masih ada ${running} tugas warga berjalan; tunggu selesai dulu, baru pasang update` };
    const got = await this.downloadLatest();
    if ("result" in got) return got.result;
    return this.installStaged(got.staged);
  }

  // ------------------------------------------------------------------ automatic update (v3.2.3)

  private pendingFile(): string | null {
    return this.installDeps ? path.join(this.installDeps.stagingDir, "auto-pending.json") : null;
  }

  /** Remember what is being installed so the next run can show the just-updated changelog. */
  private writePending(staged: StagedUpdate): void {
    const file = this.pendingFile();
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ from: this.current, to: staged.version, notes: staged.notes }));
    } catch {
      /* the changelog note is best-effort; the install itself must not fail on it */
    }
  }

  private readPending(): void {
    const file = this.pendingFile();
    if (!file) return;
    try {
      const p = JSON.parse(fs.readFileSync(file, "utf8")) as { from?: unknown; to?: unknown; notes?: unknown };
      if (typeof p.from === "string" && p.to === this.current) {
        this.justUpdated = { from: p.from, to: this.current, notes: typeof p.notes === "string" ? p.notes : null };
      }
    } catch {
      /* no pending update note */
    }
  }

  /** IPC `update.dismissAutoJustUpdated`: the user closed the just-updated changelog. */
  dismissJustUpdated(): AutoUpdateStatus {
    this.justUpdated = null;
    const file = this.pendingFile();
    if (file) fs.rmSync(file, { force: true });
    return this.autoStatus();
  }

  autoStatus(): AutoUpdateStatus {
    const enabled = this.installDeps?.autoEnabled ? this.installDeps.autoEnabled() : true;
    return {
      enabled,
      state: enabled ? this.autoState : "off",
      current: this.current,
      latest: this.autoLatest,
      message: this.autoMessage,
      checkedAt: this.autoCheckedAt,
      justUpdated: this.justUpdated,
    };
  }

  private setAuto(state: AutoUpdateState, message: string | null, latest?: string | null): void {
    this.autoState = state;
    this.autoMessage = message;
    if (latest !== undefined) this.autoLatest = latest;
    this.installDeps?.onAutoStatus?.(this.autoStatus());
  }

  private timers() {
    return (
      this.installDeps?.timers ?? {
        setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
        clearTimeout: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>),
        setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
        clearInterval: (id: unknown) => clearInterval(id as ReturnType<typeof setInterval>),
      }
    );
  }

  /** Start the automatic schedule: first check shortly after app open, then every 12 hours. */
  startAuto(): void {
    if (this.autoStarted || !this.installDeps) return;
    this.autoStarted = true;
    const t = this.timers();
    this.autoTimers.push(t.setTimeout(() => void this.runAutoCheck(), AUTO_UPDATE_FIRST_DELAY_MS));
    this.autoTimers.push(t.setInterval(() => void this.runAutoCheck(), AUTO_UPDATE_CHECK_INTERVAL_MS));
  }

  stopAuto(): void {
    const t = this.timers();
    for (const id of this.autoTimers) {
      t.clearTimeout(id);
      t.clearInterval(id);
    }
    this.autoTimers = [];
    this.autoStarted = false;
  }

  /** The toggle was just switched on (or Settings asks): check now instead of waiting 12 hours. */
  kickAuto(): void {
    void this.runAutoCheck();
  }

  /**
   * One automatic cycle: check, download + verify in the background, then install only while idle.
   * While jobs run the verified bundle waits and idleness is re-checked every few minutes; switching
   * the toggle off at any point stops the cycle before anything installs.
   */
  async runAutoCheck(): Promise<AutoUpdateStatus> {
    const d = this.installDeps;
    if (!d || this.autoRunning) return this.autoStatus();
    if (autoUpdateDecision({ enabled: d.autoEnabled ? d.autoEnabled() : true, updateAvailable: null, staged: false, inFlight: 0 }) === "off") {
      this.setAuto("off", null);
      return this.autoStatus();
    }
    this.autoRunning = true;
    try {
      // A verified bundle already waiting for idleness needs no new network check to proceed.
      if (this.staged) return this.continueAuto();
      this.setAuto("checking", null);
      const checked = await this.check();
      this.autoCheckedAt = Date.now();
      if (checked.status !== "ok") {
        // Keep this version; the next scheduled check retries.
        this.setAuto("error", checked.message, checked.latest);
        return this.autoStatus();
      }
      let decision = autoUpdateDecision({
        enabled: d.autoEnabled ? d.autoEnabled() : true,
        updateAvailable: checked.updateAvailable,
        staged: false, // an already-staged bundle returned through continueAuto() above
        inFlight: d.inFlight(),
      });
      if (decision === "off") {
        this.setAuto("off", null, checked.latest);
        return this.autoStatus();
      }
      if (decision === "none") {
        this.setAuto("up_to_date", "Sudah versi terbaru", checked.latest);
        return this.autoStatus();
      }
      if (decision === "download") {
        this.setAuto("downloading", `Mengunduh versi ${checked.latest} di latar belakang`, checked.latest);
        const got = await this.downloadLatest();
        if ("result" in got) {
          this.setAuto(got.result.status === "up_to_date" ? "up_to_date" : "error", got.result.message, got.result.version);
          return this.autoStatus();
        }
        decision = autoUpdateDecision({
          enabled: d.autoEnabled ? d.autoEnabled() : true,
          updateAvailable: true,
          staged: true,
          inFlight: d.inFlight(),
        });
      }
      if (decision === "off") {
        this.setAuto("off", null, checked.latest);
        return this.autoStatus();
      }
      return this.continueAuto();
    } finally {
      this.autoRunning = false;
    }
  }
  /** A staged, verified bundle: wait for idleness, or notify + install + relaunch. Toggle off stops it. */
  private continueAuto(): AutoUpdateStatus {
    const d = this.installDeps!;
    const staged = this.staged!;
    const decision = autoUpdateDecision({
      enabled: d.autoEnabled ? d.autoEnabled() : true,
      updateAvailable: true,
      staged: true,
      inFlight: d.inFlight(),
    });
    if (decision === "off") {
      this.setAuto("off", null, staged.version);
      return this.autoStatus();
    }
    if (decision === "wait_idle") {
      this.setAuto("waiting_idle", `Versi ${staged.version} siap dipasang; menunggu tugas warga selesai`, staged.version);
      const t = this.timers();
      this.autoTimers.push(t.setTimeout(() => void this.runAutoCheck(), AUTO_UPDATE_IDLE_RETRY_MS));
      return this.autoStatus();
    }
    // install: notify first so the restart is never a surprise, then hand over to install.ps1.
    this.setAuto("installing", `Memasang versi ${staged.version}; app akan restart sendiri`, staged.version);
    d.notifyAutoInstall?.(staged.version);
    const r = this.installStaged(staged);
    if (r.status === "busy") {
      const t = this.timers();
      this.autoTimers.push(t.setTimeout(() => void this.runAutoCheck(), AUTO_UPDATE_IDLE_RETRY_MS));
      this.setAuto("waiting_idle", r.message, r.version);
    } else if (r.status !== "installing") {
      this.setAuto("error", r.message, r.version);
    }
    return this.autoStatus();
  }
}
