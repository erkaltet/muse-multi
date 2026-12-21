'use strict';
const { app, BrowserWindow, WebContentsView, session, ipcMain, shell, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const {
  PRESETS, validateEndpoint, validateUrl, sanitizeAccount, sanitizeNetwork,
  sanitizeSettings, networkProxyRules, migrateConfig, bulkNames,
  sleepCandidates, safeFolderName, collisionSafeName,
  accountColor, sessionWarning, auditToCsv,
} = require('./config');
const {
  BROADCAST_STAGGER_MS, BROADCAST_MAX_CONCURRENT, MAX_PROMPT_CHARS,
  substituteName, upsertTemplate, deleteTemplate,
  sanitizeBroadcastLogEntry, appendBroadcastLog, broadcastSendScript,
} = require('./broadcast');
const { hideEmailScript } = require('./hideemail');
const { encryptConfig, decryptConfig } = require('./crypto');
const {
  APPROVE_LABEL_RE, LOG_CAP, isApproveLabel, isMuseOrigin,
  appendLog, sanitizeLogEntry, summarizeLog,
} = require('./autoapprove');
const vpn = require('./vpn');

const SIDEBAR = 300;
const TOPBAR = 52;
const NET_CHECK_MS = 3 * 60 * 1000; // periodic leak-guard check
const SLEEP_TICK_MS = 30 * 1000;
const AUTO_APPROVE_POLL_MS = 3000;
const AUTO_APPROVE_COOLDOWN_MS = 5000; // per account, after a click

let win = null;
let config = migrateConfig(null); // {version, accounts, network, settings}
const views = new Map(); // accountId -> WebContentsView (awake only)
const lastActiveAt = {}; // accountId -> epoch ms
const downloadHooked = new Set(); // partitions with will-download attached
let activeId = null;
// Leak guard state. 'down' = selected VPN/proxy failed its check:
// account views are blocked, never silently direct.
let netHealth = { state: 'unknown', mode: 'vpn', loc: '', colo: '', warp: '', detail: 'Belum dicek.', checkedAt: 0 };
let checkingNet = null;
// Auto-approve local log (app data only; never in config backup/WebDAV,
// never sent via webhook). Capped with rotation at LOG_CAP entries.
let autoApproveLog = [];
let broadcastLog = [];
let broadcast = null; // {running, stopped, total, done, results:{id:{name,status,reason}}}
let visibleIds = []; // renderer-filtered account order, for Ctrl+1..9
const sessionState = {}; // accountId -> {hasSession: bool|null, warning: bool}
const autoApproveLastClickAt = {}; // accountId -> epoch ms
const autoApproveInFlight = new Set(); // accountIds with a poll running

function configPath() {
  return path.join(app.getPath('userData'), 'accounts.json');
}

function loadConfig() {
  try {
    config = migrateConfig(JSON.parse(fs.readFileSync(configPath(), 'utf8')));
  } catch (_) {
    config = migrateConfig(null);
  }
  saveConfig();
}

function saveConfig() {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

function autoApproveLogPath() {
  return path.join(app.getPath('userData'), 'auto-approve-log.json');
}

function loadAutoApproveLog() {
  try {
    const parsed = JSON.parse(fs.readFileSync(autoApproveLogPath(), 'utf8'));
    autoApproveLog = (Array.isArray(parsed) ? parsed : []).map(sanitizeLogEntry).slice(-LOG_CAP);
  } catch (_) {
    autoApproveLog = [];
  }
}

function saveAutoApproveLog() {
  try {
    fs.mkdirSync(path.dirname(autoApproveLogPath()), { recursive: true });
    fs.writeFileSync(autoApproveLogPath(), JSON.stringify(autoApproveLog, null, 2));
  } catch (_) { /* log is best-effort; never crash the app for it */ }
}

function broadcastLogPath() {
  return path.join(app.getPath('userData'), 'broadcast-log.json');
}

function loadBroadcastLog() {
  try {
    const parsed = JSON.parse(fs.readFileSync(broadcastLogPath(), 'utf8'));
    broadcastLog = (Array.isArray(parsed) ? parsed : []).map(sanitizeBroadcastLogEntry).slice(-200);
  } catch (_) {
    broadcastLog = [];
  }
}

function saveBroadcastLog() {
  try {
    fs.mkdirSync(path.dirname(broadcastLogPath()), { recursive: true });
    fs.writeFileSync(broadcastLogPath(), JSON.stringify(broadcastLog, null, 2));
  } catch (_) { /* best-effort */ }
}

function accountById(id) {
  return config.accounts.find((a) => a.id === id);
}

function partitionOf(id) {
  return 'persist:muse-' + id; // unchanged from v1: logins survive migration
}

// ---- shared network (one for ALL accounts) -------------------------------

async function applyNetworkToSession(ses) {
  const rules = networkProxyRules(config.network);
  if (rules) {
    await ses.setProxy({ proxyRules: rules, proxyBypassRules: '<local>' });
  } else if (config.network.mode === 'direct') {
    await ses.setProxy({ mode: 'direct' });
  } else {
    // Proxy mode without endpoint: point at a dead local port so nothing
    // can leak direct while the guard reports the misconfiguration.
    await ses.setProxy({ proxyRules: 'socks5://127.0.0.1:9', proxyBypassRules: '<local>' });
  }
}

async function applyNetworkEverywhere() {
  for (const a of config.accounts) {
    await applyNetworkToSession(session.fromPartition(partitionOf(a.id)));
  }
}

// Check the shared network through its own proxy session (never direct).
// Returns netHealth. Fail-closed: any failure in vpn/warp/proxy mode = down.
async function checkNetwork() {
  if (checkingNet) return checkingNet;
  checkingNet = (async () => {
    const mode = config.network.mode;
    const prev = netHealth.state;
    try {
      if (mode === 'direct') {
        netHealth = { state: 'direct', mode, loc: '', colo: '', warp: 'off', detail: 'Langsung (tanpa VPN/proxy).', checkedAt: Date.now() };
        return netHealth;
      }
      if (mode === 'proxy' && !config.network.proxyEndpoint) {
        throw new Error('Mode proxy bersama dipilih tapi endpoint kosong. Isi host:port atau ganti mode.');
      }
      if (mode === 'vpn') {
        const st = await vpn.start(app.getPath('userData'));
        if (st.state === 'error') throw new Error(st.detail);
      }
      const ses = session.fromPartition('net-check');
      await applyNetworkToSession(ses);
      const res = await ses.fetch('https://www.cloudflare.com/cdn-cgi/trace', { signal: AbortSignal.timeout(20000) });
      const text = await res.text();
      const get = (k) => (text.match(new RegExp('^' + k + '=(.*)$', 'm')) || [])[1] || '?';
      const warp = get('warp');
      if ((mode === 'vpn' || mode === 'warp') && warp === 'off') {
        throw new Error('Tunnel WARP tidak aktif (warp=off).');
      }
      netHealth = {
        state: 'ok', mode, loc: get('loc'), colo: get('colo'), warp,
        detail: 'Negara keluar: ' + get('loc') + ' (' + get('colo') + ')',
        checkedAt: Date.now(),
      };
    } catch (e) {
      // Tunnel claimed 'on' but real traffic failed: kill it so the next
      // check re-runs handshake verification + endpoint rotation instead
      // of trusting a stale 'on'. Leak guard stays fail-closed.
      if (mode === 'vpn') vpn.noteFailure('Tunnel VPN tidak meneruskan trafik: ' + (e.message || String(e)));
      netHealth = {
        state: 'down', mode, loc: '', colo: '', warp: '',
        detail: (mode === 'vpn' ? 'Tunnel VPN bawaan gagal: '
            : mode === 'warp' ? 'WARP lokal gagal: '
            : mode === 'proxy' ? 'Proxy bersama gagal: '
            : 'Jaringan bersama GAGAL: ')
          + (e.message || String(e))
          + ' Akun diblokir (tidak dialihkan ke koneksi langsung). '
          + (mode === 'vpn'
            ? 'Coba Nyalakan ulang VPN / Daftar ulang VPN, lihat log VPN, atau ganti mode ke Langsung untuk tes.'
            : 'Periksa pengaturannya lalu klik Cek lagi.'),
        checkedAt: Date.now(),
      };
      blockAllViews();
      if (prev !== 'down') sendWebhook('network_down', { mode });
    }
    sendState();
    return netHealth;
  })();
  try { return await checkingNet; } finally { checkingNet = null; }
}

function netBlocked() {
  return config.network.mode !== 'direct' && netHealth.state === 'down';
}

function blockAllViews() {
  for (const view of views.values()) {
    try { view.webContents.stop(); } catch (_) { /* already gone */ }
  }
}

// ---- session badge + hide-email -------------------------------------------

// Boolean only: cookie values never enter state/UI/log/export.
async function refreshSessionState(account) {
  const view = views.get(account.id);
  const url = view ? view.webContents.getURL() : '';
  let hasSession = null;
  try {
    const cookies = await session.fromPartition(partitionOf(account.id)).cookies.get({ url: account.startUrl });
    hasSession = cookies.length > 0;
  } catch (_) { hasSession = null; }
  sessionState[account.id] = {
    hasSession,
    warning: sessionWarning({ hasSession, url }),
  };
  return sessionState[account.id];
}

async function applyHideEmail(account) {
  const view = views.get(account.id);
  if (!view || view.webContents.isDestroyed()) return;
  if (!isMuseOrigin(view.webContents.getURL())) return;
  try {
    await view.webContents.executeJavaScript(hideEmailScript(config.settings.hideEmail === true), true);
  } catch (_) { /* DOM changed mid-injection; reapplied on navigation */ }
}

function applyHideEmailEverywhere() {
  for (const a of config.accounts) applyHideEmail(a);
}

// ---- views / DeepSleep ----------------------------------------------------

function layout() {
  if (!win) return;
  const [w, h] = win.getContentSize();
  for (const [id, view] of views) {
    view.setBounds({ x: SIDEBAR, y: TOPBAR, width: Math.max(0, w - SIDEBAR), height: Math.max(0, h - TOPBAR) });
    view.setVisible(id === activeId && !netBlocked());
  }
}

function hookDownloads(accountId) {
  const partition = partitionOf(accountId);
  if (downloadHooked.has(partition)) return;
  downloadHooked.add(partition);
  session.fromPartition(partition).on('will-download', (_event, item) => {
    const account = accountById(accountId);
    const dir = path.join(app.getPath('downloads'), 'MuseMulti', safeFolderName(account ? account.name : accountId));
    fs.mkdirSync(dir, { recursive: true });
    const filename = collisionSafeName(item.getFilename(), (n) => fs.existsSync(path.join(dir, n)));
    item.setSavePath(path.join(dir, filename));
  });
}

async function ensureView(account) {
  if (views.has(account.id)) return views.get(account.id);
  const ses = session.fromPartition(partitionOf(account.id));
  await applyNetworkToSession(ses);
  hookDownloads(account.id);
  const view = new WebContentsView({
    webPreferences: {
      partition: partitionOf(account.id), // isolated cookies/localStorage per account
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  view.webContents.setWindowOpenHandler(({ url }) => {
    // Auth popups stay inside the same account session; other links go to system browser.
    if (/muse\.ai|meta\.com|facebook\.com|instagram\.com|google\.com|openai\.com|chatgpt\.com/.test(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true } };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
  // Fail-closed navigation guard: while the shared network is down,
  // no account page may navigate (and thus leak via another path).
  const guard = (event) => { if (netBlocked()) event.preventDefault(); };
  view.webContents.on('will-navigate', guard);
  view.webContents.on('will-redirect', guard);
  const onNav = () => {
    sendState();
    refreshSessionState(account).then(() => sendState());
    applyHideEmail(account);
  };
  view.webContents.on('did-navigate', onNav);
  view.webContents.on('did-navigate-in-page', onNav);
  view.webContents.on('did-finish-load', () => applyHideEmail(account));
  view.webContents.on('before-input-event', (event, input) => {
    if (handleShortcut(input)) event.preventDefault();
  });
  view.webContents.on('page-title-updated', () => sendState());
  win.contentView.addChildView(view);
  views.set(account.id, view);
  if (!netBlocked()) view.webContents.loadURL(account.startUrl);
  return view;
}

function sleepAccount(id) {
  const view = views.get(id);
  if (!view) return false;
  views.delete(id);
  try { win.contentView.removeChildView(view); } catch (_) { /* noop */ }
  try { view.webContents.close(); } catch (_) { /* noop */ }
  // Persistent partition/session is untouched: login survives sleep.
  return true;
}

function sleepTick() {
  const ids = sleepCandidates({
    accounts: config.accounts,
    awakeIds: [...views.keys()],
    activeId,
    lastActiveAt,
    now: Date.now(),
    idleMinutes: config.settings.idleMinutes,
    autoApproveGlobal: config.settings.autoApproveGlobal,
  });
  let changed = false;
  for (const id of ids) changed = sleepAccount(id) || changed;
  if (changed) { layout(); sendState(); }
}

async function activate(id) {
  const account = accountById(id) || config.accounts[0];
  if (!account) return;
  if (activeId && activeId !== account.id) lastActiveAt[activeId] = Date.now();
  activeId = account.id;
  lastActiveAt[account.id] = Date.now();
  if (netHealth.state === 'unknown') await checkNetwork();
  await ensureView(account); // wakes a sleeping account
  layout();
  sendState();
}

// ---- keyboard shortcuts -----------------------------------------------------
// Ctrl+1..9 = first nine visible/filtered accounts, Ctrl+Tab = next.
// Ctrl combos do not hijack normal typing in page inputs.

function handleShortcut(input) {
  if (!input || input.type !== 'keyDown' || !input.control || input.alt || input.meta) return false;
  const order = visibleIds.length ? visibleIds : config.accounts.map((a) => a.id);
  if (input.key === 'Tab') {
    const idx = order.indexOf(activeId);
    const next = order[(idx + 1) % order.length];
    if (next) activate(next);
    return true;
  }
  const n = Number(input.key);
  if (Number.isInteger(n) && n >= 1 && n <= 9 && order[n - 1]) {
    activate(order[n - 1]);
    return true;
  }
  return false;
}

// ---- auto-approve (ALL approval buttons, default ON) ----------------------
// Fide's explicit informed choice: every approve-style button on muse.ai
// pages is clicked, including payment/access/delete/external-send cards.
// Guardrails that do not change that choice: global + per-account kill
// switches, muse.ai origin only, one click per poll per account, clicked
// elements marked, local log. DOM automation is fragile if muse.ai
// changes its labels/layout.

function autoApproveEnabledFor(account) {
  return config.settings.autoApproveGlobal !== false && account.autoApprove !== false;
}

// Injected via main-process executeJavaScript only: no preload exposure
// to pages, no token/cookie access. Returns {label, snippet} or null.
const AUTO_APPROVE_SCRIPT = `(() => {
  const re = new RegExp(${JSON.stringify(APPROVE_LABEL_RE.source)}, 'i');
  const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim().replace(/[.!\u2026]+$/, '').trim().toLowerCase();
  const els = document.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]');
  for (const el of els) {
    if (el.dataset && el.dataset.museMultiAutoApproved) continue;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    const label = el.getAttribute('aria-label') || el.innerText || el.value || el.title || '';
    if (!re.test(norm(label))) continue;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    if (!rect.width || !rect.height || style.display === 'none'
      || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    let snippet = '';
    let node = el;
    for (let i = 0; i < 6 && node; i += 1) {
      node = node.parentElement;
      const text = node ? String(node.innerText || '').replace(/\\s+/g, ' ').trim() : '';
      if (text.length >= 20) { snippet = text.slice(0, 160); break; }
    }
    if (el.dataset) el.dataset.museMultiAutoApproved = String(Date.now());
    el.click();
    return { label: String(label).replace(/\\s+/g, ' ').trim().slice(0, 80), snippet };
  }
  return null;
})()`;

async function autoApprovePollAccount(account) {
  const view = views.get(account.id);
  if (!view || autoApproveInFlight.has(account.id)) return;
  if (Date.now() - (autoApproveLastClickAt[account.id] || 0) < AUTO_APPROVE_COOLDOWN_MS) return;
  const wc = view.webContents;
  if (wc.isDestroyed() || wc.isLoadingMainFrame()) return;
  if (!isMuseOrigin(wc.getURL())) return;
  autoApproveInFlight.add(account.id);
  try {
    const hit = await wc.executeJavaScript(AUTO_APPROVE_SCRIPT, true);
    if (hit && isApproveLabel(hit.label)) {
      autoApproveLastClickAt[account.id] = Date.now();
      autoApproveLog = appendLog(autoApproveLog, sanitizeLogEntry({
        at: new Date().toISOString(),
        accountId: account.id,
        accountName: account.name,
        label: hit.label,
        snippet: hit.snippet,
      }));
      saveAutoApproveLog();
      sendState();
    }
  } catch (_) {
    // Navigation/reload/DOM change mid-poll: fail silently, retry next cycle.
  } finally {
    autoApproveInFlight.delete(account.id);
  }
}

function autoApproveTick() {
  if (config.settings.autoApproveGlobal === false || netBlocked()) return;
  for (const account of config.accounts) {
    if (autoApproveEnabledFor(account) && views.has(account.id)) {
      autoApprovePollAccount(account);
    }
  }
}

// ---- Broadcast Perintah -----------------------------------------------------
// One prompt to many warga accounts so Fide stops chasing them one by one.
// muse.ai only, staggered starts, max 4 concurrent, one retry max and
// only when the failure happened before Send was clicked. Group-room
// transcript relay is deliberately NOT this.

function waitForLoad(wc, timeoutMs = 30000) {
  return new Promise((resolve) => {
    if (!wc.isLoadingMainFrame()) return resolve(true);
    const timer = setTimeout(() => { cleanup(); resolve(false); }, timeoutMs);
    const done = () => { cleanup(); resolve(true); };
    const cleanup = () => {
      clearTimeout(timer);
      wc.removeListener('did-finish-load', done);
      wc.removeListener('did-fail-load', done);
    };
    wc.once('did-finish-load', done);
    wc.once('did-fail-load', done);
  });
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

async function broadcastSendOne(account, prompt, wakeSleeping) {
  if (account.preset !== 'muse') return { status: 'failed', reason: 'Bukan akun Muse (preset ' + account.preset + ').' };
  if (netBlocked()) return { status: 'failed', reason: 'Jaringan bersama mati (leak guard).' };
  let view = views.get(account.id);
  if (!view) {
    if (!wakeSleeping) return { status: 'failed', reason: 'Akun tidur dan bangun-untuk-broadcast dimatikan.' };
    view = await ensureView(account);
    layout();
  }
  const wc = view.webContents;
  if (!isMuseOrigin(wc.getURL())) {
    wc.loadURL(account.startUrl);
  }
  await waitForLoad(wc);
  await sleepMs(800); // let the composer render
  const st = await refreshSessionState(account);
  if (st.warning) return { status: 'failed', reason: 'Sesi habis / halaman login.' };
  if (!isMuseOrigin(wc.getURL())) return { status: 'failed', reason: 'Halaman bukan muse.ai.' };
  const text = substituteName(prompt, account.name);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let hit = null;
    try {
      hit = await wc.executeJavaScript(broadcastSendScript(text), true);
    } catch (e) {
      hit = { ok: false, stage: 'before-click', reason: 'Injeksi gagal: ' + (e.message || String(e)).slice(0, 100) };
    }
    if (hit && hit.ok) return { status: 'sent', reason: attempt ? 'Terkirim setelah 1x retry.' : '' };
    if (!hit || hit.stage === 'clicked' || attempt === 1) {
      return { status: 'failed', reason: (hit && hit.reason) || 'Gagal tanpa keterangan.' };
    }
    await sleepMs(5000); // one retry max, after a pause
    if (broadcast && broadcast.stopped) return { status: 'stopped', reason: 'Dihentikan sebelum retry.' };
  }
  return { status: 'failed', reason: 'Gagal.' };
}

async function runBroadcast(prompt, recipientIds, wakeSleeping) {
  const recipients = recipientIds.map(accountById).filter(Boolean);
  broadcast = {
    running: true, stopped: false, total: recipients.length, done: 0,
    results: Object.fromEntries(recipients.map((a) => [a.id, { name: a.name, status: 'pending', reason: '' }])),
  };
  sendState();
  let nextIndex = 0;
  let lastStartAt = 0;
  const worker = async () => {
    while (true) {
      const i = nextIndex;
      nextIndex += 1;
      if (i >= recipients.length) return;
      const account = recipients[i];
      // Stagger starts 2.5s apart across all workers.
      const wait = Math.max(0, lastStartAt + BROADCAST_STAGGER_MS - Date.now());
      lastStartAt = Date.now() + wait;
      if (wait) await sleepMs(wait);
      if (broadcast.stopped) {
        broadcast.results[account.id] = { name: account.name, status: 'stopped', reason: 'Dihentikan.' };
      } else {
        broadcast.results[account.id] = { name: account.name, status: 'sending', reason: '' };
        sendState();
        try {
          const res = await broadcastSendOne(account, prompt, wakeSleeping);
          broadcast.results[account.id] = { name: account.name, ...res };
        } catch (e) {
          broadcast.results[account.id] = { name: account.name, status: 'failed', reason: String(e.message || e).slice(0, 160) };
        }
      }
      broadcast.done += 1;
      sendState();
    }
  };
  await Promise.all(Array.from(
    { length: Math.min(BROADCAST_MAX_CONCURRENT, recipients.length) },
    () => worker(),
  ));
  broadcast.running = false;
  broadcastLog = appendBroadcastLog(broadcastLog, {
    at: new Date().toISOString(),
    recipients: recipients.map((a) => a.name),
    promptPreview: prompt,
    results: recipients.map((a) => broadcast.results[a.id]),
  });
  saveBroadcastLog();
  sendState();
  return broadcast;
}

// ---- state to renderer ----------------------------------------------------

function sendState() {
  if (!win || win.isDestroyed()) return;
  const view = views.get(activeId);
  const aaSummary = summarizeLog(autoApproveLog);
  win.webContents.send('state', {
    accounts: config.accounts.map((a) => ({
      ...a,
      awake: views.has(a.id),
      active: a.id === activeId,
      autoApproveEffective: autoApproveEnabledFor(a),
      color: accountColor(a.id),
      sessionWarning: Boolean(sessionState[a.id] && sessionState[a.id].warning),
      hasSession: sessionState[a.id] ? sessionState[a.id].hasSession : null,
      autoApprovals: (aaSummary[a.id] || {}).count || 0,
      lastAutoApproveAt: (aaSummary[a.id] || {}).lastAt || '',
      lastAutoApproveLabel: (aaSummary[a.id] || {}).lastLabel || '',
    })),
    autoApproveLogTail: autoApproveLog.slice(-30).reverse(),
    templates: config.templates || [],
    broadcast: broadcast ? { ...broadcast } : null,
    broadcastLogTail: broadcastLog.slice(-20).reverse(),
    broadcastLogTotal: broadcastLog.length,
    autoApproveTotal: autoApproveLog.length,
    activeId,
    network: config.network,
    settings: config.settings,
    netHealth,
    blocked: netBlocked(),
    url: view ? view.webContents.getURL() : '',
    canBack: view ? view.webContents.navigationHistory.canGoBack() : false,
    canForward: view ? view.webContents.navigationHistory.canGoForward() : false,
    vpn: vpn.getStatus(),
    vpnLogTail: vpn.getLogTail(40),
  });
}

// ---- webhook (outbound only; no inbound server on purpose) ---------------

async function sendWebhook(event, extra = {}) {
  const url = config.settings.webhookUrl;
  if (!url) return { ok: false, error: 'Webhook belum diatur.' };
  try {
    // Minimal payload: event + counts/status only. Never account names,
    // URLs, or cookie/session data.
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app: 'MuseMulti', event, at: new Date().toISOString(), ...extra }),
      signal: AbortSignal.timeout(15000),
    });
    return { ok: res.ok, error: res.ok ? '' : 'Webhook menolak (HTTP ' + res.status + ').' };
  } catch (e) {
    return { ok: false, error: 'Webhook gagal: ' + e.message };
  }
}

// ---- audit ----------------------------------------------------------------

async function auditAll() {
  const aaSummary = summarizeLog(autoApproveLog);
  const rows = [];
  for (const a of config.accounts) {
    const view = views.get(a.id);
    let hasSession = false;
    try {
      // Boolean only: cookie values are never read into the result,
      // shown, exported, or logged.
      const cookies = await session.fromPartition(partitionOf(a.id)).cookies.get({ url: a.startUrl });
      hasSession = cookies.length > 0;
    } catch (_) { hasSession = false; }
    let host = '';
    let title = '';
    if (view) {
      try { host = new URL(view.webContents.getURL()).host; } catch (_) { host = ''; }
      title = view.webContents.getTitle() || '';
    }
    sessionState[a.id] = {
      hasSession,
      warning: sessionWarning({ hasSession, url: view ? view.webContents.getURL() : '' }),
    };
    rows.push({
      name: a.name, label: a.label || '', favorite: Boolean(a.favorite),
      preset: a.preset, awake: Boolean(view),
      hasSession, host, title,
      autoApprove: autoApproveEnabledFor(a),
      autoApproveAccount: a.autoApprove !== false,
      autoApprovals: (aaSummary[a.id] || {}).count || 0,
      lastAutoApproveAt: (aaSummary[a.id] || {}).lastAt || '',
    });
  }
  const result = {
    at: new Date().toISOString(),
    network: { mode: config.network.mode, state: netHealth.state, loc: netHealth.loc, colo: netHealth.colo },
    accounts: rows,
  };
  sendState(); // refresh session badges from audit results
  sendWebhook('audit_done', {
    accounts: rows.length,
    awake: rows.filter((r) => r.awake).length,
    sleeping: rows.filter((r) => !r.awake).length,
    withSession: rows.filter((r) => r.hasSession).length,
    autoApprovals: rows.reduce((sum, r) => sum + r.autoApprovals, 0), // count only, no log content
    networkState: netHealth.state,
  });
  return result;
}

// ---- backup / WebDAV --------------------------------------------------------

// What goes into a backup: accounts + shared network + idle/auto-approve
// toggles. NOT cookies/passwords/sessions, NOT the webhook URL (may carry
// a token), NOT the auto-approve log (local only).
function backupPayload() {
  return {
    version: 2,
    accounts: config.accounts,
    network: config.network,
    templates: config.templates || [],
    settings: {
      idleMinutes: config.settings.idleMinutes,
      autoApproveGlobal: config.settings.autoApproveGlobal !== false,
      hideEmail: config.settings.hideEmail === true,
    },
  };
}

async function applyImported(payload) {
  const next = migrateConfig(payload);
  // Keep the local webhook setting; it is not part of a backup.
  next.settings.webhookUrl = config.settings.webhookUrl;
  for (const id of [...views.keys()]) sleepAccount(id);
  config = next;
  saveConfig();
  await applyNetworkEverywhere();
  netHealth = { ...netHealth, state: 'unknown', detail: 'Konfigurasi diimpor, jaringan belum dicek.' };
  await activate(config.accounts[0].id);
  await checkNetwork();
  layout();
  sendState();
}

function webdavAuth(username, password) {
  // Runtime only: credentials are used for this request and never stored.
  if (!username && !password) return {};
  return { Authorization: 'Basic ' + Buffer.from(String(username || '') + ':' + String(password || '')).toString('base64') };
}

// ---- window -----------------------------------------------------------------

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    autoHideMenuBar: true,
    title: 'MuseMulti v2.2.1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.on('before-input-event', (event, input) => {
    if (handleShortcut(input)) event.preventDefault();
  });
  win.on('resize', layout);
  win.webContents.on('did-finish-load', async () => {
    await checkNetwork();
    await activate(config.accounts[0].id);
  });
}

// ---- IPC ----------------------------------------------------------------------

ipcMain.handle('activate', (_e, id) => activate(id));
ipcMain.handle('nav', (_e, action) => {
  const view = views.get(activeId);
  const account = accountById(activeId);
  if (!view || netBlocked()) return;
  const wc = view.webContents;
  if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  if (action === 'reload') wc.reload();
  if (action === 'home' && account) wc.loadURL(account.startUrl);
});

ipcMain.handle('add-account', async () => {
  const [name] = bulkNames(config.accounts.map((a) => a.name), 1);
  const id = 'akun' + Date.now().toString(36);
  config.accounts.push({ id, name, preset: 'muse', startUrl: PRESETS.muse.url, autoApprove: true, label: '', favorite: false, note: '' });
  saveConfig();
  await activate(id);
  return { ok: true, name };
});

ipcMain.handle('add-accounts-bulk', async (_e, count) => {
  const n = Math.min(50, Math.max(1, Math.round(Number(count) || 0)));
  const names = bulkNames(config.accounts.map((a) => a.name), n);
  names.forEach((name, i) => {
    config.accounts.push({
      id: 'akun' + Date.now().toString(36) + i,
      name, preset: 'muse', startUrl: PRESETS.muse.url, autoApprove: true, label: '', favorite: false, note: '',
    });
  });
  saveConfig();
  sendState();
  return { ok: true, added: names };
});

ipcMain.handle('remove-account', async (_e, id) => {
  if (config.accounts.length <= 1) return { ok: false, error: 'Minimal satu akun.' };
  sleepAccount(id);
  config.accounts = config.accounts.filter((a) => a.id !== id);
  await session.fromPartition(partitionOf(id)).clearStorageData();
  saveConfig();
  if (activeId === id) await activate(config.accounts[0].id); else sendState();
  return { ok: true };
});

ipcMain.handle('update-account', async (_e, raw) => {
  const idx = config.accounts.findIndex((a) => a.id === (raw && raw.id));
  if (idx < 0) return { ok: false, error: 'Akun tidak ditemukan.' };
  if (raw.preset === 'custom') {
    const check = validateUrl(raw.startUrl || '');
    if (!check.ok) return check;
  }
  config.accounts[idx] = sanitizeAccount(
    { ...config.accounts[idx], ...raw, id: config.accounts[idx].id },
    config.accounts[idx].id,
  );
  const pageChanged = config.accounts[idx].preset !== (raw.preset || config.accounts[idx].preset)
    || (raw.preset === 'custom' && raw.startUrl);
  saveConfig();
  const view = views.get(config.accounts[idx].id);
  if (view && pageChanged && !netBlocked()) view.webContents.loadURL(config.accounts[idx].startUrl);
  sendState();
  return { ok: true };
});

ipcMain.handle('sleep-account', (_e, id) => {
  if (id === activeId) return { ok: false, error: 'Akun aktif tidak ditidurkan. Pindah akun dulu.' };
  const slept = sleepAccount(id);
  layout();
  sendState();
  return { ok: slept };
});

ipcMain.handle('update-network', async (_e, raw) => {
  const check = validateEndpoint((raw && raw.proxyEndpoint) || '');
  if (!check.ok) return check;
  config.network = sanitizeNetwork(raw);
  saveConfig();
  await applyNetworkEverywhere();
  netHealth = { ...netHealth, state: 'unknown', detail: 'Pengaturan jaringan berubah, mengecek...' };
  sendState();
  const health = await checkNetwork();
  if (!netBlocked()) {
    for (const [id, view] of views) {
      const a = accountById(id);
      if (a) view.webContents.loadURL(view.webContents.getURL() || a.startUrl);
    }
  }
  layout();
  sendState();
  return { ok: true, health };
});

ipcMain.handle('update-settings', (_e, raw) => {
  const merged = { ...config.settings, ...(raw || {}) };
  const webhook = validateUrl(merged.webhookUrl || '', { allowEmpty: true });
  if (!webhook.ok) return webhook;
  config.settings = sanitizeSettings(merged);
  saveConfig();
  sendState();
  return { ok: true };
});

ipcMain.handle('net-check', async () => {
  const health = await checkNetwork();
  if (!netBlocked()) {
    const view = views.get(activeId);
    const account = accountById(activeId);
    if (view && account && !view.webContents.getURL()) view.webContents.loadURL(account.startUrl);
    else if (view) view.webContents.reload();
  }
  layout();
  sendState();
  return health;
});

ipcMain.handle('vpn-restart', async () => {
  const st = await vpn.restart(app.getPath('userData'));
  const health = await checkNetwork();
  layout();
  sendState();
  return { ...st, health };
});

// Reset only the free cached WARP identity (keys/config), re-register and
// start with endpoint rotation. Accounts/logins are separate data.
ipcMain.handle('vpn-reset', async () => {
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: ['Batal', 'Daftar ulang VPN'],
    defaultId: 0,
    cancelId: 0,
    title: 'Daftar ulang VPN',
    message: 'Hapus identitas WARP gratis yang tersimpan dan daftar ulang?',
    detail: 'Ini hanya mereset identitas VPN bawaan (kunci + konfigurasi tunnel). '
      + 'Akun, sesi login, dan pengaturan lain tidak disentuh. '
      + 'Selama VPN menyala ulang, akun tetap diblokir leak guard sampai tunnel terbukti jalan.',
  });
  if (response !== 1) return { ok: false, error: 'Dibatalkan.' };
  netHealth = { ...netHealth, state: 'unknown', detail: 'Mendaftarkan ulang VPN...' };
  sendState();
  const st = await vpn.resetIdentity(app.getPath('userData'));
  const health = await checkNetwork();
  if (!netBlocked()) {
    const view = views.get(activeId);
    const account = accountById(activeId);
    if (view && account && !view.webContents.getURL()) view.webContents.loadURL(account.startUrl);
    else if (view) view.webContents.reload();
  }
  layout();
  sendState();
  return { ok: st.state === 'on', ...st, health };
});

ipcMain.handle('audit', () => auditAll());

ipcMain.handle('audit-export', async (_e, audit, format) => {
  const isCsv = format === 'csv';
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Simpan hasil audit',
    defaultPath: isCsv ? 'musemulti-audit.csv' : 'musemulti-audit.json',
    filters: isCsv
      ? [{ name: 'CSV', extensions: ['csv'] }]
      : [{ name: 'JSON', extensions: ['json'] }, { name: 'Teks', extensions: ['txt'] }, { name: 'CSV', extensions: ['csv'] }],
  });
  if (canceled || !filePath) return { ok: false, error: 'Dibatalkan.' };
  const body = filePath.endsWith('.csv') ? auditToCsv(audit)
    : filePath.endsWith('.txt')
    ? [
      'Audit MuseMulti ' + audit.at,
      'Jaringan bersama: ' + audit.network.mode + ' / ' + audit.network.state + ' ' + (audit.network.loc || ''),
      ...audit.accounts.map((r) => `- ${r.name} [${r.preset}] ${r.awake ? 'bangun' : 'tidur'} sesi=${r.hasSession ? 'ada' : 'belum'} auto-approve=${r.autoApprove ? 'ON' : 'OFF'} total=${r.autoApprovals || 0} terakhir=${r.lastAutoApproveAt || '-'} ${r.host} ${r.title}`),
    ].join('\n')
    : JSON.stringify(audit, null, 2);
  fs.writeFileSync(filePath, body);
  return { ok: true, filePath };
});

ipcMain.handle('backup-export', async (_e, passphrase) => {
  try {
    const blob = encryptConfig(backupPayload(), passphrase);
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Simpan backup terenkripsi',
      defaultPath: 'musemulti-backup.json',
      filters: [{ name: 'Backup MuseMulti', extensions: ['json'] }],
    });
    if (canceled || !filePath) return { ok: false, error: 'Dibatalkan.' };
    fs.writeFileSync(filePath, blob);
    return { ok: true, filePath };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('backup-import', async (_e, passphrase) => {
  try {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Pilih file backup MuseMulti',
      properties: ['openFile'],
      filters: [{ name: 'Backup MuseMulti', extensions: ['json'] }],
    });
    if (canceled || !filePaths.length) return { ok: false, error: 'Dibatalkan.' };
    const payload = decryptConfig(fs.readFileSync(filePaths[0], 'utf8'), passphrase);
    await applyImported(payload);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('webdav-upload', async (_e, { url, username, password, passphrase } = {}) => {
  const check = validateUrl(url || '');
  if (!check.ok) return check;
  try {
    const blob = encryptConfig(backupPayload(), passphrase);
    const res = await fetch(check.value, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...webdavAuth(username, password) },
      body: blob,
      signal: AbortSignal.timeout(30000),
    });
    return res.ok ? { ok: true } : { ok: false, error: 'WebDAV menolak upload (HTTP ' + res.status + ').' };
  } catch (e) {
    return { ok: false, error: 'Upload WebDAV gagal: ' + e.message };
  }
});

ipcMain.handle('webdav-download', async (_e, { url, username, password, passphrase } = {}) => {
  const check = validateUrl(url || '');
  if (!check.ok) return check;
  try {
    const res = await fetch(check.value, {
      method: 'GET',
      headers: webdavAuth(username, password),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) return { ok: false, error: 'WebDAV menolak download (HTTP ' + res.status + ').' };
    const payload = decryptConfig(await res.text(), passphrase);
    await applyImported(payload);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: 'Download WebDAV gagal: ' + e.message };
  }
});

ipcMain.handle('webhook-test', async () => {
  if (!config.settings.webhookUrl) return { ok: false, error: 'Isi dan simpan URL webhook dulu.' };
  return sendWebhook('test', { networkMode: config.network.mode, networkState: netHealth.state, accounts: config.accounts.length });
});

ipcMain.handle('set-auto-approve-global', (_e, enabled) => {
  config.settings = sanitizeSettings({ ...config.settings, autoApproveGlobal: enabled !== false });
  saveConfig();
  sendState(); // tick checks the flag every cycle: off = stops immediately
  return { ok: true, autoApproveGlobal: config.settings.autoApproveGlobal };
});

ipcMain.handle('set-account-auto-approve', (_e, id, enabled) => {
  const account = accountById(id);
  if (!account) return { ok: false, error: 'Akun tidak ditemukan.' };
  account.autoApprove = enabled !== false;
  saveConfig();
  sendState();
  return { ok: true, autoApprove: account.autoApprove };
});

ipcMain.handle('clear-auto-approve-log', () => {
  autoApproveLog = [];
  saveAutoApproveLog();
  sendState();
  return { ok: true };
});

ipcMain.handle('set-visible-accounts', (_e, ids) => {
  visibleIds = (Array.isArray(ids) ? ids : []).filter((id) => accountById(id));
  return { ok: true };
});

ipcMain.handle('bulk-action', async (_e, action) => {
  if (action === 'wake-all') {
    for (const a of config.accounts) await ensureView(a);
  } else if (action === 'sleep-all') {
    // Manual sleep-all may sleep auto-approve accounts too (renderer
    // warns first): their auto-approve pauses until woken. Active stays.
    for (const a of config.accounts) if (a.id !== activeId) sleepAccount(a.id);
  } else if (action === 'reload-all') {
    if (!netBlocked()) for (const view of views.values()) view.webContents.reload();
  } else {
    return { ok: false, error: 'Aksi tidak dikenal.' };
  }
  layout();
  sendState();
  return { ok: true, awake: views.size };
});

ipcMain.handle('set-hide-email', (_e, enabled) => {
  config.settings = sanitizeSettings({ ...config.settings, hideEmail: enabled === true });
  saveConfig();
  applyHideEmailEverywhere();
  sendState();
  return { ok: true, hideEmail: config.settings.hideEmail };
});

ipcMain.handle('save-template', (_e, raw) => {
  const res = upsertTemplate(config.templates || [], raw || {});
  if (!res.ok) return res;
  config.templates = res.templates;
  saveConfig();
  sendState();
  return { ok: true, template: res.template };
});

ipcMain.handle('delete-template', (_e, id) => {
  config.templates = deleteTemplate(config.templates || [], id);
  saveConfig();
  sendState();
  return { ok: true };
});

ipcMain.handle('broadcast-start', async (_e, { prompt, recipientIds, wakeSleeping } = {}) => {
  if (broadcast && broadcast.running) return { ok: false, error: 'Broadcast lain masih jalan.' };
  const text = String(prompt || '').slice(0, MAX_PROMPT_CHARS);
  if (!text.trim()) return { ok: false, error: 'Prompt broadcast kosong.' };
  const ids = [...new Set(Array.isArray(recipientIds) ? recipientIds : [])].filter((id) => accountById(id));
  if (!ids.length) return { ok: false, error: 'Pilih minimal satu penerima.' };
  const result = await runBroadcast(text, ids, wakeSleeping !== false);
  const sent = Object.values(result.results).filter((r) => r.status === 'sent').length;
  return { ok: true, sent, total: result.total, results: result.results };
});

ipcMain.handle('broadcast-stop', () => {
  if (broadcast) broadcast.stopped = true;
  sendState();
  return { ok: true };
});

ipcMain.handle('clear-broadcast-log', () => {
  broadcastLog = [];
  saveBroadcastLog();
  sendState();
  return { ok: true };
});

// ---- lifecycle ------------------------------------------------------------------

app.whenReady().then(() => {
  loadConfig();
  loadAutoApproveLog();
  loadBroadcastLog();
  createWindow();
  setInterval(sleepTick, SLEEP_TICK_MS);
  setInterval(autoApproveTick, AUTO_APPROVE_POLL_MS);
  setInterval(() => { if (config.network.mode !== 'direct') checkNetwork().then(() => layout()); }, NET_CHECK_MS);
});
app.on('window-all-closed', () => { vpn.stop(); app.quit(); });
app.on('before-quit', () => vpn.stop());
