import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PrivateUpdateService, installRootForExe, parseSha256File, pickInstallAssets, type FetchLike, type PrivateInstallDeps } from "../src/main/privateUpdate";
import { autoUpdateDecision } from "../src/shared/autoUpdate";

// MuseMulti v3.2.2 — "Unduh dan pasang": click download, SHA-256 gate, busy refusal.
// v3.2.3 — repo public (no token required) + automatic update on the same path.
const ZIP = Buffer.from("fake portable zip bytes");
const SHA = createHash("sha256").update(ZIP).digest("hex");
const ZIP_NAME = "MuseMulti-portable-3.2.2.zip";

function vault(token: string | null) {
  return { get: () => token, set: () => undefined, delete: () => undefined };
}

function releaseFetch(opts: { shaBody?: string; zip?: Buffer; latestStatus?: number } = {}): FetchLike {
  return async (url) => {
    if (url.endsWith("/releases/latest")) {
      const status = opts.latestStatus ?? 200;
      return {
        ok: status === 200,
        status,
        json: async () => ({
          tag_name: "v3.2.2",
          html_url: "https://github.com/erkaltet/muse-multi/releases/tag/v3.2.2",
          assets: [
            { name: ZIP_NAME, id: 11 },
            { name: `${ZIP_NAME}.sha256.txt`, id: 12 },
          ],
        }),
      };
    }
    if (url.endsWith("/assets/12"))
      return { ok: true, status: 200, json: async () => ({}), text: async () => opts.shaBody ?? `${SHA.toUpperCase()}  ${ZIP_NAME}\n` };
    if (url.endsWith("/assets/11")) {
      const bytes = opts.zip ?? ZIP;
      return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
    }
    throw new Error(`unexpected ${url}`);
  };
}

function deps(over: Partial<PrivateInstallDeps> = {}): PrivateInstallDeps & { spawned: string[][]; quit: ReturnType<typeof vi.fn> } {
  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), "mm-update-"));
  const spawned: string[][] = [];
  return {
    inFlight: () => 0,
    stagingDir,
    extractZip: async (_zip, dest) => {
      fs.mkdirSync(dest, { recursive: true });
      fs.writeFileSync(path.join(dest, "install.ps1"), "# installer");
      fs.writeFileSync(path.join(dest, "app.zip"), "payload");
    },
    spawnInstaller: (script, root) => spawned.push([script, root]),
    installRoot: "C:\\Users\\fide\\AppData\\Local\\Programs\\MuseMulti",
    quit: vi.fn(),
    spawned,
    ...over,
  } as PrivateInstallDeps & { spawned: string[][]; quit: ReturnType<typeof vi.fn> };
}

describe("private update install (v3.2.2)", () => {
  it("downloads, verifies checksum, stages, spawns installer on a match", async () => {
    const d = deps();
    const svc = new PrivateUpdateService(vault("tok"), "3.2.1", releaseFetch(), d);
    const r = await svc.install();
    expect(r.status).toBe("installing");
    expect(r.version).toBe("3.2.2");
    expect(d.spawned).toHaveLength(1);
    expect(d.spawned[0][0]).toContain("install.ps1");
    expect(fs.existsSync(path.join(d.stagingDir, "v3.2.2", ZIP_NAME))).toBe(true);
  });

  it("refuses on checksum mismatch and never spawns the installer", async () => {
    const d = deps();
    const svc = new PrivateUpdateService(vault("tok"), "3.2.1", releaseFetch({ zip: Buffer.from("tampered") }), d);
    const r = await svc.install();
    expect(r.status).toBe("error");
    expect(r.message).toContain("Checksum");
    expect(d.spawned).toHaveLength(0);
  });

  it("refuses while warga tasks are running, before any download", async () => {
    const d = deps({ inFlight: () => 2 });
    const fetchFn = vi.fn(releaseFetch());
    const svc = new PrivateUpdateService(vault("tok"), "3.2.1", fetchFn, d);
    const r = await svc.install();
    expect(r.status).toBe("busy");
    expect(fetchFn).not.toHaveBeenCalled();
    expect(d.spawned).toHaveLength(0);
  });

  it("v3.2.3: no token needed (public repo); a rejected saved token retries without it", async () => {
    const d1 = deps();
    const noToken = await new PrivateUpdateService(vault(null), "3.2.1", releaseFetch(), d1).install();
    expect(noToken.status).toBe("installing");
    expect(d1.spawned).toHaveLength(1);
    // Saved-but-rejected token: first answer 404 with auth, then the public retry succeeds.
    let calls = 0;
    const flaky: FetchLike = async (url, init) => {
      calls++;
      if (init.headers.Authorization) return { ok: false, status: 404, json: async () => ({}) };
      return releaseFetch()(url, init);
    };
    const d2 = deps();
    const rejected = await new PrivateUpdateService(vault("bad"), "3.2.1", flaky, d2).install();
    expect(rejected.status).toBe("installing");
    expect(calls).toBeGreaterThan(1);
    expect(d2.spawned).toHaveLength(1);
  });

  it("pure helpers: assets, sha file, install root", () => {
    expect(pickInstallAssets([{ name: ZIP_NAME, id: 1 }, { name: `${ZIP_NAME}.sha256.txt`, id: 2 }])?.zip.id).toBe(1);
    expect(pickInstallAssets([{ name: ZIP_NAME, id: 1 }])).toBeNull();
    expect(parseSha256File(`${SHA}  ${ZIP_NAME}`, ZIP_NAME)).toBe(SHA);
    expect(parseSha256File(`${SHA}  other.zip`, ZIP_NAME)).toBeNull();
    const root = path.join("Programs", "MuseMulti");
    expect(installRootForExe(path.join(root, "app-3.2.1", "MuseMulti.exe"))).toBe(root);
    expect(installRootForExe(path.join(root, "MuseMulti.exe"))).toBe(root);
  });
});

describe("automatic update (v3.2.3)", () => {
  it("decision logic: off does nothing, newer downloads, busy waits, idle installs", () => {
    expect(autoUpdateDecision({ enabled: false, updateAvailable: true, staged: true, inFlight: 0 })).toBe("off");
    expect(autoUpdateDecision({ enabled: true, updateAvailable: false, staged: false, inFlight: 0 })).toBe("none");
    expect(autoUpdateDecision({ enabled: true, updateAvailable: null, staged: false, inFlight: 0 })).toBe("none");
    expect(autoUpdateDecision({ enabled: true, updateAvailable: true, staged: false, inFlight: 3 })).toBe("download");
    expect(autoUpdateDecision({ enabled: true, updateAvailable: true, staged: true, inFlight: 3 })).toBe("wait_idle");
    expect(autoUpdateDecision({ enabled: true, updateAvailable: true, staged: true, inFlight: 0 })).toBe("install");
  });

  it("newer + idle: downloads, verifies, notifies, installs; just-updated note is kept for next run", async () => {
    const notified: string[] = [];
    const d = deps({ autoEnabled: () => true, notifyAutoInstall: (v) => notified.push(v) });
    const svc = new PrivateUpdateService(vault(null), "3.2.1", releaseFetch(), d);
    const st = await svc.runAutoCheck();
    expect(st.state).toBe("installing");
    expect(st.latest).toBe("3.2.2");
    expect(notified).toEqual(["3.2.2"]);
    expect(d.spawned).toHaveLength(1);
    // Next run on the new version reads the pending note and shows the changelog until dismissed.
    const next = new PrivateUpdateService(vault(null), "3.2.2", releaseFetch(), d);
    expect(next.autoStatus().justUpdated).toMatchObject({ from: "3.2.1", to: "3.2.2" });
    expect(next.dismissJustUpdated().justUpdated).toBeNull();
  });

  it("busy: downloads in the background, waits, installs on the idle retry without re-downloading", async () => {
    let running = 2;
    const fetchFn = vi.fn(releaseFetch());
    const d = deps({ autoEnabled: () => true, inFlight: () => running });
    const svc = new PrivateUpdateService(vault(null), "3.2.1", fetchFn, d);
    const waiting = await svc.runAutoCheck();
    expect(waiting.state).toBe("waiting_idle");
    expect(d.spawned).toHaveLength(0);
    const callsWhileBusy = fetchFn.mock.calls.length;
    running = 0;
    const done = await svc.runAutoCheck();
    expect(done.state).toBe("installing");
    expect(d.spawned).toHaveLength(1);
    expect(fetchFn.mock.calls.length).toBe(callsWhileBusy); // staged bundle reused
  });

  it("toggle off: no fetch, no download, no install", async () => {
    const fetchFn = vi.fn(releaseFetch());
    const d = deps({ autoEnabled: () => false });
    const svc = new PrivateUpdateService(vault(null), "3.2.1", fetchFn, d);
    const st = await svc.runAutoCheck();
    expect(st.state).toBe("off");
    expect(st.enabled).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(d.spawned).toHaveLength(0);
  });

  it("checksum failure: keeps the old version, error status, installer never spawned", async () => {
    const d = deps({ autoEnabled: () => true });
    const svc = new PrivateUpdateService(vault(null), "3.2.1", releaseFetch({ zip: Buffer.from("tampered") }), d);
    const st = await svc.runAutoCheck();
    expect(st.state).toBe("error");
    expect(st.message).toContain("Checksum");
    expect(d.spawned).toHaveLength(0);
  });

  it("already latest: up_to_date, nothing downloaded or installed", async () => {
    const d = deps({ autoEnabled: () => true });
    const svc = new PrivateUpdateService(vault(null), "3.2.2", releaseFetch(), d);
    const st = await svc.runAutoCheck();
    expect(st.state).toBe("up_to_date");
    expect(d.spawned).toHaveLength(0);
  });
});
