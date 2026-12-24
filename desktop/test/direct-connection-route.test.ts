import { describe, expect, it } from "vitest";
import { directChosen, proxyRulesFor, SHARED_VPN_RULES } from "../src/shared/directConnection";
import { parseProxyList } from "../src/shared/proxyParse";

// MuseMulti v3: one shared mandatory VPN. Every account session routes through the embedded WARP SOCKS5,
// whatever proxy record it holds; there is no direct mode and no per-account proxy/region.

describe("shared VPN — the route every account session gets", () => {
  it("always the shared VPN SOCKS5, never direct, never a per-account proxy", () => {
    expect(SHARED_VPN_RULES).toBe("socks5://127.0.0.1:40001");
    expect(proxyRulesFor(null)).toBe(SHARED_VPN_RULES);
    expect(proxyRulesFor(undefined)).toBe(SHARED_VPN_RULES);
    expect(proxyRulesFor({ scheme: "direct", host: "127.0.0.1", port: 9 })).toBe(SHARED_VPN_RULES);
    expect(proxyRulesFor({ scheme: "http", host: "10.0.0.1", port: 8080 })).toBe(SHARED_VPN_RULES);
    expect(proxyRulesFor({ scheme: "socks5", host: "10.0.0.2", port: 1080 })).toBe(SHARED_VPN_RULES);
  });

  it("direct is never chosen, for any account", () => {
    const proxies: Record<string, { scheme: string }> = { D: { scheme: "direct" }, P: { scheme: "http" } };
    const get = (id: string) => proxies[id] ?? null;
    expect(directChosen({ proxyId: "D" }, get)).toBe(false);
    expect(directChosen({ proxyId: "P" }, get)).toBe(false);
    expect(directChosen({ proxyId: null }, get)).toBe(false);
    expect(directChosen(null, get)).toBe(false);
  });

  it("a pasted list cannot create a direct entry: `direct://` lines are refused", () => {
    const parsed = parseProxyList("direct://127.0.0.1:9\ndirect://10.0.0.9:8080\n10.0.0.1:8080");
    expect(parsed.filter((r) => r.ok).map((r) => r.value?.scheme)).toEqual(["http"]);
    expect(parsed.some((r) => (r.value?.scheme as string) === "direct")).toBe(false);
  });
});
