import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PrivateUpdateService, installRootForExe, parseSha256File, pickInstallAssets, type FetchLike, type PrivateInstallDeps } from "../src/main/privateUpdate";

// MuseMulti v3.2.2 — "Unduh dan pasang": click-only download, SHA-256 gate, busy refusal.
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

  it("needs a token, and a rejected token is said plainly", async () => {
    const noToken = await new PrivateUpdateService(vault(null), "3.2.1", releaseFetch(), deps()).install();
    expect(noToken.status).toBe("needs_token");
    const rejected = await new PrivateUpdateService(vault("bad"), "3.2.1", releaseFetch({ latestStatus: 404 }), deps()).install();
    expect(rejected.status).toBe("needs_token");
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
