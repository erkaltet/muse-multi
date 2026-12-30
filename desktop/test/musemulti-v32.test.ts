import { describe, expect, it } from "vitest";
import { evaluateExit, isAllowedExitCountry, normalizeVpnCountry } from "../src/shared/vpnGate";
import { titleBarColors } from "../src/shared/titleBar";
import { parseLatestRelease } from "../src/main/privateUpdate";

// MuseMulti v3.2 — exit-country gate, full-black theme title bar, changelog in update check.
describe("VPN exit-country gate", () => {
  it("opens only for JP or SG, never ID or anything else", () => {
    expect(isAllowedExitCountry("JP")).toBe(true);
    expect(isAllowedExitCountry("sg")).toBe(true);
    expect(isAllowedExitCountry("ID")).toBe(false);
    expect(isAllowedExitCountry("US")).toBe(false);
    expect(isAllowedExitCountry("")).toBe(false);
    expect(isAllowedExitCountry(undefined)).toBe(false);
  });
  it("evaluates verdicts with reasons", () => {
    expect(evaluateExit("JP")).toEqual({ open: true, loc: "JP" });
    expect(evaluateExit("ID")).toEqual({ open: false, loc: "ID", reason: "wrong_country" });
    expect(evaluateExit("")).toEqual({ open: false, loc: "", reason: "unverified" });
  });
  it("preferred country defaults to JP", () => {
    expect(normalizeVpnCountry("SG")).toBe("SG");
    expect(normalizeVpnCountry("ID")).toBe("JP");
    expect(normalizeVpnCountry(undefined)).toBe("JP");
  });
});

describe("title bar follows theme", () => {
  it("black theme is full black, succubus stays plum, light stays light", () => {
    expect(titleBarColors("black").overlay.color).toBe("#000000");
    expect(titleBarColors("succubus").overlay.color).toBe("#150A13");
    expect(titleBarColors("light").overlay.color).toBe("#F6F3EC");
    expect(titleBarColors("system", true).overlay.color).toBe("#150A13");
    expect(titleBarColors("system", false).overlay.color).toBe("#F6F3EC");
    expect(titleBarColors(undefined).overlay.color).toBe("#150A13");
  });
});

describe("update check carries release notes", () => {
  it("parses the GitHub release body as changelog", () => {
    const r = parseLatestRelease(
      { tag_name: "v3.2.0", html_url: "https://github.com/erkaltet/muse-multi/releases/tag/v3.2.0", assets: [], body: "## Yang baru\n- Gerbang VPN" },
      "3.1.1",
    );
    expect(r.updateAvailable).toBe(true);
    expect(r.releaseNotes).toContain("Gerbang VPN");
    expect(parseLatestRelease({ tag_name: "v3.2.0" }, "3.1.1").releaseNotes).toBeNull();
  });
});

import { parseProtonWireGuard } from "../src/main/vpn";
describe("Proton WireGuard import", () => {
  const key = "A".repeat(43) + "=";
  const conf = `[Interface]\nPrivateKey = ${key}\nAddress = 10.2.0.2/32\nDNS = 10.2.0.1\nPostUp = evil-command\n\n[Peer]\nPublicKey = ${key}\nAllowedIPs = 0.0.0.0/0, ::/0\nEndpoint = jp.proton.example:51820\n`;
  it("builds a wireproxy conf with SOCKS5 and drops scripts", () => {
    const parsed = parseProtonWireGuard(conf);
    expect(parsed.endpoint).toBe("jp.proton.example:51820");
    expect(parsed.wireproxyConf).toContain("[Socks5]");
    expect(parsed.wireproxyConf).toContain("BindAddress = 127.0.0.1:40001");
    expect(parsed.wireproxyConf).not.toContain("evil-command");
    expect(parsed.wireproxyConf).not.toContain("PostUp");
  });
  it("rejects invalid or partial configs", () => {
    expect(() => parseProtonWireGuard("[Interface]\nAddress = 10.0.0.2/32\n")).toThrow();
    expect(() => parseProtonWireGuard(conf.replace("0.0.0.0/0, ::/0", "10.0.0.0/8"))).toThrow();
    expect(() => parseProtonWireGuard("")).toThrow();
  });
});
