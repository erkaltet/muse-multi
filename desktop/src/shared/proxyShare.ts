// Build 3.2 R142–R147 — a proxy may serve several accounts. Who uses a proxy is never stored on the proxy: it is read
// from the accounts (`account.proxyId`, the one source of truth), so the picker, the account card, the proxy table and
// the main process always agree. Pure TypeScript (no Electron/DOM) so main, renderer and tests share it.

import { isDirectProxy, SHARED_VPN_HOST, SHARED_VPN_PORT } from "./directConnection";

export interface ShareProxy {
  id: string;
  label: string;
  health: string;
  latencyMs: number | null;
  scheme?: string;
  host?: string;
  port?: number;
}

export interface ShareAccount {
  id: string;
  alias: string;
  proxyId: string | null;
  createdAt: number;
}

/** Accounts on `proxyId`, oldest first (stable order for labels); `except` leaves one account out (the one being edited). */
export function proxyUsers<A extends ShareAccount>(proxyId: string, accounts: readonly A[], except?: string | null): A[] {
  return accounts
    .filter((a) => a.proxyId === proxyId && a.id !== except)
    .sort((a, b) => a.createdAt - b.createdAt || a.alias.localeCompare(b.alias));
}

/** “Mây, Gió” — at most `max` names, then “+N” for the rest (names are never translated). */
export function namesSummary(names: readonly string[], max = 2): string {
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} +${names.length - max}`;
}

export interface ProxyChoice<P, A> {
  proxy: P;
  /** Other accounts on this proxy (the account being edited is left out). */
  users: A[];
}

const latency = (p: ShareProxy) => (p.latencyMs == null ? Number.POSITIVE_INFINITY : p.latencyMs);

/**
 * R144 — the order every proxy picker shows: unused first, then fewer users first; within a group lowest latency
 * first, then label. The opt-in direct connection always comes last, so it is never the first thing offered. `healthyOnly` is the add-account rule (only a healthy proxy may start a new account).
 */
export function proxyChoices<P extends ShareProxy, A extends ShareAccount>(
  proxies: readonly P[],
  accounts: readonly A[],
  opts: { healthyOnly?: boolean; forAccountId?: string | null } = {},
): ProxyChoice<P, A>[] {
  return proxies
    .filter((p) => !opts.healthyOnly || p.health === "healthy")
    .map((proxy) => ({ proxy, users: proxyUsers(proxy.id, accounts, opts.forAccountId) }))
    .sort((a, b) => Number(isDirectProxy(a.proxy)) - Number(isDirectProxy(b.proxy)) || a.users.length - b.users.length || latency(a.proxy) - latency(b.proxy) || a.proxy.label.localeCompare(b.proxy.label));
}

/**
 * R143 — the proxy a new account gets when none is chosen: healthy, used by nobody, lowest latency. Never a shared
 * one: sharing is always the user's explicit choice. Never the direct connection either: going without a proxy is too.
 */
export function suggestProxy<P extends ShareProxy>(proxies: readonly P[], accounts: readonly ShareAccount[]): P | null {
  const first = proxyChoices(proxies.filter((p) => !isDirectProxy(p)), accounts, { healthyOnly: true })[0];
  return first && first.users.length === 0 ? first.proxy : null;
}

/** The one shared-VPN proxy record (local SOCKS5 of the embedded tunnel) every account routes through. */
export function isSharedVpnProxy(p: ShareProxy): boolean {
  return p.scheme === "socks5" && p.host === SHARED_VPN_HOST && p.port === SHARED_VPN_PORT;
}

/**
 * MuseMulti v3.2.1 — what “Thêm tài khoản” may offer: only the shared VPN. It stays listed when another
 * account already uses it, so sharing is the user's explicit click (R143); the direct entry and legacy
 * per-account proxies are never offered, because a new account must start behind the same fail-closed
 * exit-country gate as every other account. v3.2.3: the shared VPN stays listed even while it is not
 * healthy yet — hiding it left Continue grey with no explanation (the Muse2 block); the dialog shows the
 * reason instead and lights Continue up once the VPN is green (see addAccountContinueReady).
 */
export function addAccountProxyChoices<P extends ShareProxy, A extends ShareAccount>(proxies: readonly P[], accounts: readonly A[]): ProxyChoice<P, A>[] {
  return proxyChoices(proxies.filter(isSharedVpnProxy), accounts);
}

/**
 * MuseMulti v3.2.3 — may “Thêm tài khoản” continue on this shared-VPN choice? Only once the VPN is green:
 * either the proxy record itself is healthy, or the live VPN status says green (the record can lag one
 * snapshot behind the tunnel, which is exactly how Muse2 got blocked while Muse1 already showed green).
 */
export function addAccountContinueReady(proxy: ShareProxy | null | undefined, vpnGreen: boolean): boolean {
  return !!proxy && (proxy.health === "healthy" || vpnGreen);
}

/** Proxies with at least one account (the “assigned” count of the proxy table). */
export function usedProxyCount(proxies: readonly { id: string }[], accounts: readonly { proxyId: string | null }[]): number {
  const used = new Set(accounts.map((a) => a.proxyId).filter((x): x is string => !!x));
  return proxies.filter((p) => used.has(p.id)).length;
}
