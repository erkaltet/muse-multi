'use strict';
// Pure config helpers, testable without Electron.
//
// v2 design rule (Fide): ONE shared network for every account.
// There is deliberately no per-account proxy/region field anywhere.
const PRESETS = {
  muse: { label: 'Muse', url: 'https://muse.ai' },
  gemini: { label: 'Gemini', url: 'https://gemini.google.com' },
  chatgpt: { label: 'ChatGPT', url: 'https://chatgpt.com' },
  custom: { label: 'Custom URL', url: '' },
};
// Embedded VPN (WARP/WireGuard via bundled wireproxy) local SOCKS5.
const VPN_ENDPOINT = '127.0.0.1:40001';
// Cloudflare WARP local proxy mode (user-installed WARP app, proxy mode).
const WARP_ENDPOINT = '127.0.0.1:40000';
const NETWORK_MODES = ['vpn', 'direct', 'warp', 'proxy'];
const DEFAULT_IDLE_MINUTES = 15;
const { sanitizeTemplates } = require('./broadcast');

function defaultAccounts() {
  return ['Ein', 'Muse1', 'Muse2', 'Muse3', 'Muse4'].map((name, i) => ({
    id: 'akun' + (i + 1),
    name,
    preset: 'muse',
    startUrl: PRESETS.muse.url,
    autoApprove: true, // default ON (Fide's explicit choice, v2.1)
    label: '',
    favorite: false,
    note: '',
  }));
}

function defaultNetwork() {
  return { mode: 'vpn', proxyType: 'socks5', proxyEndpoint: '' };
}

function defaultSettings() {
  return { idleMinutes: DEFAULT_IDLE_MINUTES, webhookUrl: '', autoApproveGlobal: true, hideEmail: false };
}

// Endpoint = host:port only. Credentials are refused on purpose:
// config must never store passwords.
function validateEndpoint(endpoint) {
  if (!endpoint) return { ok: true, value: '' };
  const v = String(endpoint).trim();
  if (v.includes('@')) return { ok: false, error: 'Jangan masukkan username/password proxy. Cukup host:port.' };
  if (!/^[A-Za-z0-9.-]+:\d{1,5}$/.test(v)) return { ok: false, error: 'Format proxy harus host:port, contoh proxy.contoh.com:8080' };
  const port = Number(v.split(':').pop());
  if (port < 1 || port > 65535) return { ok: false, error: 'Port proxy tidak valid.' };
  return { ok: true, value: v };
}

// Custom / webhook / WebDAV URLs: https only (http allowed for localhost
// dev servers). URLs carrying credentials are refused so no token or
// password ever lands in saved config.
function validateUrl(raw, { allowEmpty = false } = {}) {
  const v = String(raw || '').trim();
  if (!v) return allowEmpty ? { ok: true, value: '' } : { ok: false, error: 'URL kosong.' };
  let u;
  try { u = new URL(v); } catch (_) { return { ok: false, error: 'URL tidak valid: ' + v }; }
  if (u.username || u.password) return { ok: false, error: 'URL tidak boleh berisi username/password/token.' };
  const local = ['localhost', '127.0.0.1', '::1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) {
    return { ok: false, error: 'URL harus https (http hanya untuk localhost).' };
  }
  return { ok: true, value: u.toString() };
}

function sanitizeAccount(raw, fallbackId) {
  const a = raw && typeof raw === 'object' ? raw : {};
  const preset = PRESETS[a.preset] ? a.preset : 'muse';
  let startUrl = PRESETS[preset].url;
  if (preset === 'custom') {
    const check = validateUrl(a.startUrl || '');
    startUrl = check.ok ? check.value : PRESETS.muse.url;
  }
  return {
    id: /^[A-Za-z0-9_-]+$/.test(a.id || '') ? a.id : fallbackId,
    name: String(a.name || 'Akun').trim().slice(0, 40) || 'Akun',
    preset,
    startUrl,
    // Default ON: only an explicit false turns an account off, so v2.0
    // configs (no field) migrate to auto-approve enabled.
    autoApprove: a.autoApprove !== false,
    // Organization (v2.2): user data, included in encrypted backup.
    label: String(a.label || '').trim().slice(0, 40),
    favorite: a.favorite === true,
    note: String(a.note || '').slice(0, 500),
    // region/proxyType/proxyEndpoint from v1 are intentionally dropped.
  };
}

function sanitizeNetwork(raw) {
  const n = raw && typeof raw === 'object' ? raw : {};
  const endpoint = validateEndpoint(n.proxyEndpoint || '');
  return {
    mode: NETWORK_MODES.includes(n.mode) ? n.mode : 'vpn',
    proxyType: n.proxyType === 'http' ? 'http' : 'socks5',
    proxyEndpoint: endpoint.ok ? endpoint.value : '',
  };
}

function sanitizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const idle = Number(s.idleMinutes);
  const webhook = validateUrl(s.webhookUrl || '', { allowEmpty: true });
  return {
    idleMinutes: Number.isFinite(idle) ? Math.min(24 * 60, Math.max(0, Math.round(idle))) : DEFAULT_IDLE_MINUTES,
    webhookUrl: webhook.ok ? webhook.value : '',
    // Global kill switch, default ON: only explicit false disables.
    autoApproveGlobal: s.autoApproveGlobal !== false,
    // Hide-email blur for screen recording, default OFF.
    hideEmail: s.hideEmail === true,
  };
}

// Proxy rules for the ONE shared network. null = direct connection.
function networkProxyRules(network) {
  const n = sanitizeNetwork(network);
  if (n.mode === 'direct') return null;
  if (n.mode === 'vpn') return `socks5://${VPN_ENDPOINT}`;
  if (n.mode === 'warp') return `socks5://${WARP_ENDPOINT}`;
  if (!n.proxyEndpoint) return null; // caller must treat proxy-without-endpoint as down, never direct
  return `${n.proxyType}://${n.proxyEndpoint}`;
}

// Migrate any saved shape to v2 {version, accounts, network, settings}.
// Legacy v1 = bare array of accounts with per-account region/proxy.
// Account ids are preserved so persistent partitions (logins) survive.
function migrateConfig(raw) {
  if (raw && !Array.isArray(raw) && Array.isArray(raw.accounts) && raw.accounts.length) {
    return {
      version: 2,
      accounts: dedupeIds(raw.accounts.map((a, i) => sanitizeAccount(a, 'akun' + (i + 1)))),
      network: sanitizeNetwork(raw.network),
      settings: sanitizeSettings(raw.settings),
      templates: sanitizeTemplates(raw.templates),
    };
  }
  if (Array.isArray(raw) && raw.length) {
    const accounts = dedupeIds(raw.map((a, i) => sanitizeAccount(a, 'akun' + (i + 1))));
    // Shared network inferred from the legacy setup: VPN wins (it was the
    // v1.1 default), then a saved proxy endpoint, then WARP lokal, else direct.
    let network = { mode: 'direct', proxyType: 'socks5', proxyEndpoint: '' };
    const proxyAccount = raw.find((a) => a && ['singapore', 'japan', 'custom'].includes(a.region)
      && validateEndpoint(a.proxyEndpoint || '').value);
    if (raw.some((a) => a && a.region === 'vpn')) network.mode = 'vpn';
    else if (proxyAccount) {
      network = {
        mode: 'proxy',
        proxyType: proxyAccount.proxyType === 'http' ? 'http' : 'socks5',
        proxyEndpoint: validateEndpoint(proxyAccount.proxyEndpoint).value,
      };
    } else if (raw.some((a) => a && a.region === 'warp')) network.mode = 'warp';
    return { version: 2, accounts, network, settings: defaultSettings(), templates: [] };
  }
  return { version: 2, accounts: defaultAccounts(), network: defaultNetwork(), settings: defaultSettings(), templates: [] };
}

function dedupeIds(accounts) {
  const seen = new Set();
  return accounts.map((a, i) => {
    let id = a.id;
    if (seen.has(id)) id = id + '-' + (i + 1);
    seen.add(id);
    return { ...a, id };
  });
}

// Next sequential names like Muse5, Muse6... skipping names already used.
function bulkNames(existingNames, count, prefix = 'Muse') {
  const used = new Set((existingNames || []).map((n) => String(n).toLowerCase()));
  const names = [];
  let n = 1;
  while (names.length < count) {
    const candidate = prefix + n;
    n += 1;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      names.push(candidate);
    }
  }
  return names;
}

// DeepSleep selection: awake, not the active account, idle past the timeout.
// idleMinutes 0 = never auto-sleep. Pure so it is unit-testable.
function sleepCandidates({ accounts, awakeIds, activeId, lastActiveAt, now, idleMinutes, autoApproveGlobal }) {
  if (!idleMinutes || idleMinutes <= 0) return [];
  const awake = new Set(awakeIds || []);
  const limit = idleMinutes * 60 * 1000;
  return (accounts || [])
    .filter((a) => awake.has(a.id) && a.id !== activeId)
    // Auto-approve accounts are exempt from AUTO DeepSleep: a sleeping
    // view cannot approve. Manual sleep still works and pauses it.
    .filter((a) => !(autoApproveGlobal !== false && a.autoApprove !== false))
    .filter((a) => now - (lastActiveAt[a.id] || 0) >= limit)
    .map((a) => a.id);
}

function safeFolderName(name) {
  const cleaned = String(name || 'Akun').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/\.+$/, '');
  return cleaned.slice(0, 60) || 'Akun';
}

// Collision-safe filename given a predicate exists(name) -> bool.
function collisionSafeName(filename, exists) {
  const safe = safeFolderName(filename) || 'unduhan';
  if (!exists(safe)) return safe;
  const dot = safe.lastIndexOf('.');
  const base = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : '';
  for (let i = 1; ; i += 1) {
    const candidate = `${base} (${i})${ext}`;
    if (!exists(candidate)) return candidate;
  }
}


// ---- organization (v2.2) -------------------------------------------------

// Display order: favorites pinned first, then original (manual) order.
function sortAccounts(accounts) {
  return (accounts || [])
    .map((a, i) => ({ a, i }))
    .sort((x, y) => (Number(Boolean(y.a.favorite)) - Number(Boolean(x.a.favorite))) || (x.i - y.i))
    .map(({ a }) => a);
}

// Search/filter over name, label, note, preset. Empty query = all.
function filterAccounts(accounts, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [...(accounts || [])];
  return (accounts || []).filter((a) => [a.name, a.label, a.note, a.preset]
    .some((v) => String(v || '').toLowerCase().includes(q)));
}

// Deterministic per-account color from the account id (anti-swap identity).
function accountColor(id) {
  const s = String(id || '');
  let hash = 0;
  for (let i = 0; i < s.length; i += 1) hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
  const hue = Math.abs(hash) % 360;
  return 'hsl(' + hue + ', 75%, 62%)';
}

// Login/auth page detection from the URL only (host + path, no page text).
function isAuthUrl(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch (_) { return false; }
  if (/(^|\.)(facebook|instagram|meta)\.com$/i.test(u.hostname)) return true;
  if (/accounts\.google\.com$/i.test(u.hostname)) return true;
  return /(^|\/)(login|signin|sign-in|auth|oauth|checkpoint)(\/|$)/i.test(u.pathname);
}

// Session-expiry badge logic. hasSession: true/false/null(unknown).
// Warning when the session cookie is absent OR the awake view sits on a
// login/auth page. Clears only when a session is present and not on auth.
function sessionWarning({ hasSession, url } = {}) {
  if (isAuthUrl(url)) return true;
  if (hasSession === false) return true;
  return false;
}

// ---- health CSV export -----------------------------------------------------

function csvEscape(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// Audit rows -> CSV. No quota data exists; none is invented here.
function auditToCsv(audit) {
  const net = (audit && audit.network) || {};
  const header = ['account', 'label', 'favorite', 'state', 'session_present',
    'auto_approve', 'auto_approvals_total', 'last_auto_approve',
    'network_mode', 'network_state', 'network_country'];
  const lines = [header.join(',')];
  for (const r of (audit && audit.accounts) || []) {
    lines.push([
      r.name, r.label || '', r.favorite ? 'yes' : 'no',
      r.awake ? 'awake' : 'sleeping',
      r.hasSession ? 'yes' : 'no',
      r.autoApprove ? 'on' : 'off',
      r.autoApprovals || 0,
      r.lastAutoApproveAt || '',
      net.mode || '', net.state || '', net.loc || '',
    ].map(csvEscape).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

module.exports = {
  PRESETS, NETWORK_MODES, WARP_ENDPOINT, VPN_ENDPOINT, DEFAULT_IDLE_MINUTES,
  defaultAccounts, defaultNetwork, defaultSettings,
  validateEndpoint, validateUrl, sanitizeAccount, sanitizeNetwork, sanitizeSettings,
  networkProxyRules, migrateConfig, bulkNames, sleepCandidates,
  safeFolderName, collisionSafeName,
  sortAccounts, filterAccounts, accountColor, isAuthUrl, sessionWarning,
  csvEscape, auditToCsv,
};
