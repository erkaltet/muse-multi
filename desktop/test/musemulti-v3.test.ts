import { afterEach, describe, expect, it } from "vitest";
import { appendAutoApproveLog, autoApproveEnabled, isApproveLabel, isMuseOrigin } from "../src/shared/autoApprove";
import { buildConf, endpointCandidates, parseTrace, redactLogLine, validEndpoint } from "../src/main/vpn";
import { makeHarness, seedAccounts, type Harness } from "./helpers";

// MuseMulti v3: shared mandatory VPN (leak guard), auto-approve default ON for warga, one proxy record for all.

describe("auto-approve — labels, origin, gate, log", () => {
  it("clicks only approval-style labels, in English and Indonesian", () => {
    for (const ok of ["Approve", "Allow", "Yes, approve", "Approve all", "Always allow", "Setujui", "Izinkan akses", "Ya, setujui", "Selalu izinkan", "Allow once."]) {
      expect(isApproveLabel(ok), ok).toBe(true);
    }
    for (const no of ["Send", "Delete", "Pay", "Continue", "Login", "Approve and delete", "Cancel", ""]) {
      expect(isApproveLabel(no), no).toBe(false);
    }
  });

  it("only muse.ai pages are touched", () => {
    expect(isMuseOrigin("https://muse.ai/thread/1")).toBe(true);
    expect(isMuseOrigin("https://www.muse.ai/")).toBe(true);
    expect(isMuseOrigin("https://www.facebook.com/login")).toBe(false);
    expect(isMuseOrigin("http://muse.ai/")).toBe(false);
    expect(isMuseOrigin("not a url")).toBe(false);
  });

  it("global and per-account switches both default ON; either off stops it", () => {
    expect(autoApproveEnabled(undefined, undefined)).toBe(true);
    expect(autoApproveEnabled(true, false)).toBe(true);
    expect(autoApproveEnabled(false, false)).toBe(false);
    expect(autoApproveEnabled(true, true)).toBe(false);
  });

  it("log is capped and sanitised", () => {
    let entries = appendAutoApproveLog([], { at: "2026-12-24T00:00:00Z", accountId: "a1", accountName: "muse2", label: "Approve", snippet: "x".repeat(300) }, 2);
    entries = appendAutoApproveLog(entries, { at: "2026-12-24T00:01:00Z", accountId: "a1", accountName: "muse2", label: "Allow", snippet: "s" }, 2);
    entries = appendAutoApproveLog(entries, { at: "2026-12-24T00:02:00Z", accountId: "a2", accountName: "muse3", label: "Setujui", snippet: "s" }, 2);
    expect(entries).toHaveLength(2);
    expect(entries[0]!.label).toBe("Allow");
    expect(entries[1]!.snippet.length).toBeLessThanOrEqual(160);
  });
});

describe("shared VPN — pure helpers", () => {
  it("endpoint rotation: last working first, deduped, validated", () => {
    const list = endpointCandidates("engage.cloudflareclient.com:2408", "162.159.192.1:4500");
    expect(list[0]).toBe("162.159.192.1:4500");
    expect(new Set(list).size).toBe(list.length);
    expect(list).toContain("engage.cloudflareclient.com:2408");
    expect(validEndpoint("bad host:99999")).toBeNull();
    expect(validEndpoint("engage.cloudflareclient.com:2408")).toBe("engage.cloudflareclient.com:2408");
  });

  it("trace parsing requires warp on/plus fields", () => {
    const trace = parseTrace("loc=SG\ncolo=SIN\nwarp=on\nip=1.2.3.4\n");
    expect(trace).toEqual({ loc: "SG", colo: "SIN", warp: "on", ip: "1.2.3.4" });
    expect(parseTrace("warp=off").warp).toBe("off");
  });

  it("log redaction hides keys", () => {
    expect(redactLogLine("PrivateKey = abcdef")).not.toContain("abcdef");
    expect(redactLogLine('"privateKey":"secret"')).not.toContain("secret");
    expect(redactLogLine(`key ${"A".repeat(43)}= end`)).toContain("[redacted-key]");
  });

  it("wireproxy config binds the shared SOCKS5 and nothing else", () => {
    const conf = buildConf(
      {
        privateKey: "PRIV",
        config: {
          client_id: Buffer.from([1, 2, 3]).toString("base64"),
          interface: { addresses: { v4: "172.16.0.2", v6: "fd01::2" } },
          peers: [{ public_key: "PUB", endpoint: { host: "engage.cloudflareclient.com:2408" } }],
        },
      },
      "162.159.192.1:4500",
    );
    expect(conf).toContain("BindAddress = 127.0.0.1:40001");
    expect(conf).toContain("Endpoint = 162.159.192.1:4500");
    expect(conf).toContain("Reserved = 1,2,3");
  });
});

describe("shared VPN — coordinator", () => {
  let h: Harness;
  afterEach(() => h?.close());

  it("every account points at the one shared VPN proxy; a new account needs no proxy choice", async () => {
    h = makeHarness();
    const [a, b] = await seedAccounts(h, ["muse2", "muse3"]);
    const shared = h.coord.ensureSharedVpnProxy();
    expect(shared).toMatchObject({ scheme: "socks5", host: "127.0.0.1", port: 40001 });
    expect(h.repo.getAccount(a!)!.proxyId).toBe(shared.id);
    expect(h.repo.getAccount(b!)!.proxyId).toBe(shared.id);
    const c = h.coord.addAccount({ alias: "muse4", avatar: 1 });
    expect(h.repo.getAccount(c.id)!.proxyId).toBe(shared.id);
  });

  it("settings default: auto-approve ON, hide-email off, upstream update check off, auto-update ON (v3.2.3)", () => {
    h = makeHarness();
    const s = h.coord.settings();
    expect(s.autoApproveGlobal).toBe(true);
    expect(s.autoApproveOff).toBe("");
    expect(s.hideEmail).toBe(false);
    expect(s.updateCheck).toBe(false);
    expect(s.autoUpdate).toBe(true);
    expect(s.apiEnabled).toBe(false);
  });
});
