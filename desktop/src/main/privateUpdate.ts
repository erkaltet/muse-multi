import { registerSecret } from "../shared/redact";
import { isNewer, isVersion } from "../shared/updates";

// MuseMulti v3.1 — manual update check against the PRIVATE GitHub repo erkaltet/muse-multi.
// The repo is private, so the check needs a GitHub token the user saves in the vault
// (`githubUpdateToken`, via `update.setToken`); without one the answer is a clear "perlu token",
// never a raw HTTP error. Check only: nothing is downloaded or installed, and the upstream
// SITE_URL updater is never used here.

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

export type FetchLike = (url: string, init: { headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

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
}
