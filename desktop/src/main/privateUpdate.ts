import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { registerSecret } from "../shared/redact";
import { isNewer, isVersion } from "../shared/updates";

// MuseMulti v3.1 — manual update check against the PRIVATE GitHub repo erkaltet/muse-multi.
// The repo is private, so the check needs a GitHub token the user saves in the vault
// (`githubUpdateToken`, via `update.setToken`); without one the answer is a clear "perlu token",
// never a raw HTTP error. v3.2.2 adds the user's own "Unduh dan pasang" click: download the release
// zip, verify its SHA-256 against the release .sha256.txt, stage it, then hand over to the bundle's
// own install.ps1 (the one installer path) and quit so it can replace the app and relaunch. Nothing
// is checked periodically and nothing downloads without that click; the upstream SITE_URL updater
// is never used here.

export const GITHUB_UPDATE_TOKEN_KEY = "githubUpdateToken";
export const PRIVATE_REPO = "erkaltet/muse-multi";
const RELEASES_LATEST_URL = `https://api.github.com/repos/${PRIVATE_REPO}/releases/latest`;

export interface PrivateUpdateResult {
  status: "ok" | "needs_token" | "error";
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
  status: "installing" | "busy" | "needs_token" | "up_to_date" | "error";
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

export class PrivateUpdateService {
  constructor(
    private readonly vault: UpdateTokenVault,
    private readonly current: string,
    private readonly fetchFn: FetchLike,
    private readonly installDeps?: PrivateInstallDeps,
  ) {}

  private token(): string | null {
    try {
      const t = this.vault.get(GITHUB_UPDATE_TOKEN_KEY)?.trim();
      return t ? t : null;
    } catch {
      return null; // saved but unreadable here: same answer as no token, the user saves it again
    }
  }

  /** IPC `update.setToken`: save (or clear with null/empty) the GitHub token in the vault. */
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

  /** IPC `update.checkPrivate`: latest release of the private repo vs this app's version. */
  async check(): Promise<PrivateUpdateResult> {
    const token = this.token();
    if (!token) {
      return withAliases({
        status: "needs_token",
        current: this.current,
        latest: null,
        updateAvailable: false,
        releaseUrl: null,
        assetName: null,
        releaseNotes: null,
        hasToken: false,
        message: `perlu token: repo ${PRIVATE_REPO} privat, isi token GitHub dulu untuk cek update`,
      });
    }
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchFn(RELEASES_LATEST_URL, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "MuseMulti",
        },
      });
    } catch {
      return withAliases({ status: "error", current: this.current, latest: null, updateAvailable: false, releaseUrl: null, assetName: null, releaseNotes: null, hasToken: true, message: "Tidak bisa menghubungi GitHub; cek koneksi lalu coba lagi" });
    }
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      // A private repo answers 404 to a token without access: that is a token problem, said plainly.
      return withAliases({
        status: "needs_token",
        current: this.current,
        latest: null,
        updateAvailable: false,
        releaseUrl: null,
        assetName: null,
        releaseNotes: null,
        hasToken: true,
        message: `perlu token yang bisa membaca repo ${PRIVATE_REPO}; token tersimpan ditolak atau tidak punya akses`,
      });
    }
    if (!res.ok) {
      return withAliases({ status: "error", current: this.current, latest: null, updateAvailable: false, releaseUrl: null, assetName: null, releaseNotes: null, hasToken: true, message: `GitHub menjawab ${res.status}; coba lagi nanti` });
    }
    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      return withAliases({ status: "error", current: this.current, latest: null, updateAvailable: false, releaseUrl: null, assetName: null, releaseNotes: null, hasToken: true, message: "Jawaban GitHub tidak terbaca" });
    }
    return { ...parseLatestRelease(raw, this.current), hasToken: true };
  }

  /**
   * IPC `update.installPrivate` — the user's "Unduh dan pasang" click. Refuses while jobs run,
   * downloads the release zip + .sha256.txt with the saved token, installs only on a checksum
   * match, stages outside the app folder, then hands over to the bundle's install.ps1 and quits.
   * Any failure leaves the running version untouched.
   */
  async install(): Promise<PrivateInstallResult> {
    const d = this.installDeps;
    if (!d) return { status: "error", version: null, message: "Pemasangan update belum siap di app ini" };
    const running = d.inFlight();
    if (running > 0)
      return { status: "busy", version: null, message: `Masih ada ${running} tugas warga berjalan; tunggu selesai dulu, baru pasang update` };
    const token = this.token();
    if (!token)
      return { status: "needs_token", version: null, message: `perlu token: repo ${PRIVATE_REPO} privat, isi token GitHub dulu untuk unduh update` };
    const headers = { Authorization: `Bearer ${token}`, "User-Agent": "MuseMulti" };
    let raw: unknown;
    try {
      const res = await this.fetchFn(RELEASES_LATEST_URL, {
        headers: { ...headers, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      });
      if (res.status === 401 || res.status === 403 || res.status === 404)
        return { status: "needs_token", version: null, message: `perlu token yang bisa membaca repo ${PRIVATE_REPO}; token tersimpan ditolak atau tidak punya akses` };
      if (!res.ok) return { status: "error", version: null, message: `GitHub menjawab ${res.status}; coba lagi nanti` };
      raw = await res.json();
    } catch {
      return { status: "error", version: null, message: "Tidak bisa menghubungi GitHub; cek koneksi lalu coba lagi" };
    }
    const parsed = parseLatestRelease(raw, this.current);
    if (parsed.status !== "ok" || !parsed.latest)
      return { status: "error", version: null, message: parsed.message ?? "Rilis terbaru di GitHub tidak terbaca" };
    if (!parsed.updateAvailable)
      return { status: "up_to_date", version: parsed.latest, message: "Sudah versi terbaru, tidak ada yang dipasang" };
    const assets = pickInstallAssets((raw as ReleaseShape).assets);
    if (!assets)
      return { status: "error", version: parsed.latest, message: "Rilis terbaru tidak punya zip portable + berkas checksum; update tidak dipasang" };
    const assetUrl = (id: number) => `https://api.github.com/repos/${PRIVATE_REPO}/releases/assets/${id}`;
    let expected: string | null;
    let zipBytes: Buffer;
    try {
      const shaRes = await this.fetchFn(assetUrl(assets.sha.id), { headers: { ...headers, Accept: "application/octet-stream" } });
      if (!shaRes.ok) return { status: "error", version: parsed.latest, message: `Unduh checksum gagal (GitHub ${shaRes.status}); update tidak dipasang` };
      expected = shaRes.text ? parseSha256File(await shaRes.text(), assets.zip.name) : null;
      if (!expected) return { status: "error", version: parsed.latest, message: "Berkas checksum rilis tidak terbaca; update tidak dipasang" };
      const zipRes = await this.fetchFn(assetUrl(assets.zip.id), { headers: { ...headers, Accept: "application/octet-stream" } });
      if (!zipRes.ok) return { status: "error", version: parsed.latest, message: `Unduh zip update gagal (GitHub ${zipRes.status}); update tidak dipasang` };
      if (!zipRes.arrayBuffer) return { status: "error", version: parsed.latest, message: "Unduhan update tidak terbaca; versi sekarang tetap dipakai" };
      zipBytes = Buffer.from(await zipRes.arrayBuffer());
    } catch {
      return { status: "error", version: parsed.latest, message: "Unduhan update gagal di tengah jalan; versi sekarang tetap dipakai" };
    }
    const actual = createHash("sha256").update(zipBytes).digest("hex");
    if (actual !== expected)
      return { status: "error", version: parsed.latest, message: "Checksum zip update tidak cocok; berkas dibuang, versi sekarang tetap dipakai" };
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
        return { status: "error", version: parsed.latest, message: "Isi zip update tidak lengkap; versi sekarang tetap dipakai" };
      if (d.inFlight() > 0)
        return { status: "busy", version: parsed.latest, message: "Ada tugas warga baru berjalan; pemasangan dibatalkan, coba lagi setelah selesai" };
      d.log?.("info", "private update install", { from: this.current, to: parsed.latest });
      d.spawnInstaller(script, d.installRoot);
    } catch {
      return { status: "error", version: parsed.latest, message: "Menyiapkan pemasangan update gagal; versi sekarang tetap dipakai" };
    }
    setTimeout(() => d.quit(), 600);
    return { status: "installing", version: parsed.latest, message: `Memasang versi ${parsed.latest}; app akan restart sendiri` };
  }
}
