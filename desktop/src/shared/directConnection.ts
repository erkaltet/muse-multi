// MuseMulti v3: ONE shared mandatory VPN for every account. The embedded WARP tunnel (main/vpn.ts, wireproxy)
// exposes a local SOCKS5; every account partition and job is routed through it, whatever per-account proxy record
// an older store may hold. There is no direct mode and no per-account proxy/region in v3: if the tunnel is not
// verified (warp=on/plus), the SOCKS5 port is dead and traffic fails closed instead of leaking out directly.
// Pure TypeScript, shared by main and renderer.

/** Local SOCKS5 of the shared embedded WARP tunnel. */
export const SHARED_VPN_HOST = "127.0.0.1";
export const SHARED_VPN_PORT = 40001;
export const SHARED_VPN_RULES = `socks5://${SHARED_VPN_HOST}:${SHARED_VPN_PORT}`;

/** Legacy upstream exports kept so old records/code paths still compile; the direct entry is never honoured. */
export const DIRECT_SCHEME = "direct";
export const DIRECT_ENTRY = { label: "DIRECT", scheme: DIRECT_SCHEME, host: "127.0.0.1", port: 9 } as const;
export const DIRECT_RULES = "direct://";
export const DEAD_END_RULES = "127.0.0.1:9";

/**
 * The Chromium proxy rules for every account session: always the shared VPN SOCKS5. The account's stored proxy
 * record is ignored on purpose — one shared tunnel, no per-account regions, never `direct://`.
 */
export function proxyRulesFor(_p?: { scheme?: string; host: string; port: number } | null | undefined): string {
  return SHARED_VPN_RULES;
}

export function blocksDirectEntry(p: { scheme?: string; host: string; port: number }): boolean {
  return !isDirectProxy(p) && p.host === DIRECT_ENTRY.host && p.port === DIRECT_ENTRY.port;
}

export function isDirectProxy(p: { scheme?: string } | null | undefined): boolean {
  return p?.scheme === DIRECT_SCHEME;
}

/** Direct traffic is never allowed in MuseMulti v3, for any account. */
export function directChosen(
  _account?: { proxyId: string | null } | null | undefined,
  _proxyById?: (id: string) => { scheme?: string } | null | undefined,
): boolean {
  return false;
}
