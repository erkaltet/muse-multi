// Embedded VPN: Cloudflare WARP over WireGuard, userspace via bundled
// wireproxy.exe exposing a local SOCKS5. No separate install, no admin,
// no system-wide routing: only MuseMulti account sessions pointed at the
// local SOCKS5 use the tunnel. Exit location is Cloudflare's nearest edge
// (from SE Asia usually Singapore, sometimes Japan) and cannot be chosen.
//
// v2.2.1 diagnostics/robustness (Fide's Windows run failed with
// ERR_PROXY_CONNECTION_FAILED behind the leak guard):
// - wireproxy stdout/stderr are captured to a capped vpn.log in userData
//   (previously stdio:'ignore' AND the -s/--silent flag suppressed the
//   WireGuard device log, so failures were completely invisible).
// - "VPN on" now means traffic was verified through the SOCKS5 tunnel
//   (Cloudflare trace fetched via a minimal SOCKS5+TLS client), not just
//   that the local SOCKS port listens. A listening port with a dead
//   WireGuard handshake is exactly what produced ERR_PROXY_CONNECTION_FAILED.
// - If the handshake fails, alternate WARP endpoints/ports are tried in
//   a bounded rotation; the last working endpoint is remembered.
// - The cached free WARP identity can be reset (Daftar ulang VPN).
// Private keys / config contents are never written to the log.
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { spawn, type ChildProcess } from "node:child_process";

// MuseMulti v3 port of v2.2.1 src/vpn.js (same behaviour; TypeScript types added).
export interface VpnStatus { state: "off"|"starting"|"on"|"error"; phase: string; detail: string; endpoint: string; loc: string; colo: string }
type Identity = { privateKey: string; config: any; lastEndpoint?: string };

export const VPN_PORT = 40001;
export const LOG_CAP_BYTES = 256 * 1024; // vpn.log rotation cap
const LOG_KEEP_BYTES = 128 * 1024; // tail kept after rotation
const LOG_TAIL_LINES = 200; // in-memory tail for the UI
const API = [
  { version: 'v0a5641', ua: '1.1.1.1/6.38.9-5641 (Android 16.0.0)', cfv: 'a-6.38.9-5641' },
  { version: 'v0a2158', ua: 'okhttp/3.12.1', cfv: 'a-6.33-3596' },
];

// Alternate Cloudflare WARP WireGuard endpoints. Only the endpoint
// changes; peer public key, reserved bytes and interface addresses stay
// from the registration. Order: same host on other UDP ports first
// (helps when 2408 is filtered), then alternate anycast IPs.
export const FALLBACK_ENDPOINTS = [
  'engage.cloudflareclient.com:500',
  'engage.cloudflareclient.com:1701',
  'engage.cloudflareclient.com:4500',
  'engage.cloudflareclient.com:4443',
  'engage.cloudflareclient.com:8443',
  '162.159.192.1:2408',
  '162.159.193.1:2408',
  '188.114.96.1:2408',
  '188.114.97.1:2408',
  '162.159.192.1:4500',
  '162.159.193.1:4500',
  '188.114.96.1:4443',
  '188.114.97.1:8443',
];
export const DEFAULT_ENDPOINT = 'engage.cloudflareclient.com:2408';
const ENDPOINT_RE = /^[A-Za-z0-9.-]+:\d{1,5}$/;

export function validEndpoint(ep: unknown): string | null {
  if (typeof ep !== 'string' || !ENDPOINT_RE.test(ep)) return null;
  const port = Number(ep.slice(ep.lastIndexOf(':') + 1));
  return port >= 1 && port <= 65535 ? ep : null;
}

// Bounded, deduped rotation: last working endpoint first (fast path on
// the next start), then the registered endpoint, then the fallbacks.
export function endpointCandidates(registeredEndpoint: unknown, lastWorkingEndpoint: unknown): string[] {
  const out: string[] = [];
  for (const ep of [lastWorkingEndpoint, registeredEndpoint, DEFAULT_ENDPOINT, ...FALLBACK_ENDPOINTS]) {
    const valid = validEndpoint(ep);
    if (valid && !out.includes(valid)) out.push(valid);
  }
  return out;
}

// ---- log (capped file + in-memory tail; never secrets) -------------------

let logFile: string | null = null;
let logTail: string[] = [];

export function redactLogLine(line: unknown): string {
  return String(line)
    .replace(/(PrivateKey|PresharedKey)\s*=\s*\S+/gi, '$1 = [redacted]')
    .replace(/"privateKey"\s*:\s*"[^"]*"/g, '"privateKey":"[redacted]"')
    // WireGuard keys are 44-char base64 ending in '='; redact that shape.
    .replace(/\b[A-Za-z0-9+/]{43}=/g, '[redacted-key]');
}

// Keep only the tail of `text`, at most maxBytes, cut at a line boundary.
export function capLogText(text: unknown, maxBytes: number): string {
  const buf = Buffer.from(String(text), 'utf8');
  if (buf.length <= maxBytes) return String(text);
  let tail = buf.subarray(buf.length - maxBytes).toString('utf8');
  const nl = tail.indexOf('\n');
  if (nl >= 0) tail = tail.slice(nl + 1);
  return tail;
}

function appendLog(userData: string, line: string): void {
  const clean = redactLogLine(line).replace(/\s+$/, '');
  if (!clean) return;
  const stamped = new Date().toISOString() + ' ' + clean;
  logTail.push(stamped);
  if (logTail.length > LOG_TAIL_LINES) logTail = logTail.slice(-LOG_TAIL_LINES);
  try {
    if (!logFile) logFile = path.join(userData, 'vpn.log');
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.appendFileSync(logFile, stamped + '\n');
    const size = fs.statSync(logFile).size;
    if (size > LOG_CAP_BYTES) {
      const kept = capLogText(fs.readFileSync(logFile, 'utf8'), LOG_KEEP_BYTES);
      fs.writeFileSync(logFile, kept);
    }
  } catch (_) { /* logging is best-effort; never crash the VPN for it */ }
}

export function getLogTail(count = 40): string[] {
  return logTail.slice(-count);
}

function lastLogLine() {
  // Last wireproxy-originated line, for surfacing in the status detail.
  for (let i = logTail.length - 1; i >= 0; i--) {
    if (logTail[i].includes('[wireproxy]')) return logTail[i].replace(/^\S+ /, '');
  }
  return '';
}

// ---- status ----------------------------------------------------------------

let proc: ChildProcess | null = null;
let status: VpnStatus = { state: 'off', phase: 'off', detail: 'VPN belum dinyalakan.', endpoint: '', loc: '', colo: '' };
let starting: Promise<VpnStatus> | null = null;
let generation = 0; // bumped by stop()/reset to abort an in-flight start

export function getStatus(): VpnStatus { return status; }
function setStatus(state: VpnStatus["state"], phase: string, detail: string, extra: Partial<VpnStatus> = {}): void {
  status = { state, phase, detail, endpoint: status.endpoint || '', loc: '', colo: '', ...extra };
}

function identityPath(userData: string): string { return path.join(userData, 'warp-identity.json'); }
function confPath(userData: string): string { return path.join(userData, 'wireproxy.conf'); }

export function generateKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const pub = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const priv = Buffer.from(privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32));
  priv[0] &= 248; priv[31] &= 127; priv[31] |= 64; // WireGuard clamp
  return { privateKey: priv.toString('base64'), publicKey: pub.toString('base64') };
}

async function register(): Promise<Identity> {
  const keys = generateKeys();
  const body = {
    key: keys.publicKey, install_id: '', fcm_token: '',
    tos: new Date().toISOString(), model: 'PC', serial_number: '',
    locale: 'en_US', os_version: '', key_type: 'curve25519', tunnel_type: 'wireguard',
  };
  let lastError: Error | null = null;
  for (const api of API) {
    try {
      const res = await fetch(`https://api.cloudflareclient.com/${api.version}/reg`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': api.ua, 'CF-Client-Version': api.cfv },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) { lastError = new Error('Registrasi WARP ditolak (HTTP ' + res.status + ').'); continue; }
      const data = await res.json();
      if (!data.config || !data.config.peers || !data.config.peers[0]) throw new Error('Respons registrasi WARP tidak lengkap.');
      return { privateKey: keys.privateKey, config: data.config };
    } catch (e) { lastError = e as Error; }
  }
  throw lastError || new Error('Registrasi WARP gagal.');
}

function saveIdentity(userData: string, identity: Identity): void {
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(identityPath(userData), JSON.stringify(identity), { mode: 0o600 });
}

async function loadOrRegister(userData: string): Promise<Identity> {
  try {
    const saved = JSON.parse(fs.readFileSync(identityPath(userData), 'utf8'));
    if (saved.privateKey && saved.config && saved.config.peers) return saved;
  } catch (_) { /* first run */ }
  setStatus('starting', 'registering', 'Mendaftarkan VPN bawaan (sekali saja)...');
  appendLog(userData, '[musemulti] registering new WARP identity');
  const identity = await register();
  saveIdentity(userData, identity);
  appendLog(userData, '[musemulti] WARP identity registered');
  return identity;
}

export function buildConf(identity: Identity, endpoint: string): string {
  const c = identity.config;
  const reserved = [...Buffer.from(c.client_id || '', 'base64')].slice(0, 3).join(',');
  const ep = validEndpoint(endpoint)
    || validEndpoint(c.peers[0].endpoint && c.peers[0].endpoint.host)
    || DEFAULT_ENDPOINT;
  return [
    '[Interface]',
    'PrivateKey = ' + identity.privateKey,
    `Address = ${c.interface.addresses.v4}/32, ${c.interface.addresses.v6}/128`,
    'DNS = 1.1.1.1',
    'MTU = 1280',
    '',
    '[Peer]',
    'PublicKey = ' + c.peers[0].public_key,
    'AllowedIPs = 0.0.0.0/0, ::/0',
    'Endpoint = ' + ep,
    'PersistentKeepalive = 25',
    ...(reserved ? ['Reserved = ' + reserved] : []),
    '',
    '[Socks5]',
    'BindAddress = 127.0.0.1:' + VPN_PORT,
    '',
  ].join('\n');
}

// ---- tunnel verification (real traffic, not just a listening port) --------

export function parseTrace(text: string): { loc: string; colo: string; warp: string; ip: string } {
  const get = (k: string) => (String(text).match(new RegExp('^' + k + '=(.*)$', 'm')) || [])[1] || '';
  return { loc: get('loc'), colo: get('colo'), warp: get('warp'), ip: get('ip') };
}

// Minimal SOCKS5 CONNECT client. Resolves with the connected socket.
export function socks5Connect({ proxyHost = '127.0.0.1', proxyPort = VPN_PORT, targetHost, targetPort, timeoutMs = 6000 }: { proxyHost?: string; proxyPort?: number; targetHost: string; targetPort: number; timeoutMs?: number }): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(proxyPort, proxyHost);
    let stage = 'greeting';
    let buf = Buffer.alloc(0);
    const fail = (msg: string) => { try { sock.destroy(); } catch (_) { /* gone */ } reject(new Error(msg)); };
    sock.setTimeout(timeoutMs, () => fail('SOCKS5 timeout (' + stage + ')'));
    sock.once('error', (e) => fail('SOCKS5 error (' + stage + '): ' + e.message));
    sock.once('connect', () => {
      sock.write(Buffer.from([0x05, 0x01, 0x00])); // VER, 1 method, NO-AUTH
    });
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk as Buffer]);
      if (stage === 'greeting') {
        if (buf.length < 2) return;
        if (buf[0] !== 0x05 || buf[1] !== 0x00) return fail('SOCKS5 greeting ditolak');
        buf = buf.subarray(2);
        stage = 'connect';
        const host = Buffer.from(targetHost, 'utf8');
        const req = Buffer.concat([
          Buffer.from([0x05, 0x01, 0x00, 0x03, host.length]),
          host,
          Buffer.from([(targetPort >> 8) & 0xff, targetPort & 0xff]),
        ]);
        sock.write(req);
      }
      if (stage === 'connect') {
        if (buf.length < 4) return;
        if (buf[0] !== 0x05) return fail('SOCKS5 respons tidak valid');
        if (buf[1] !== 0x00) return fail('SOCKS5 CONNECT gagal (kode ' + buf[1] + ') — tunnel tidak meneruskan trafik');
        const atyp = buf[3];
        const addrLen = atyp === 0x01 ? 4 : atyp === 0x04 ? 16 : atyp === 0x03 ? (buf.length > 4 ? buf[4] + 1 : -1) : -1;
        if (addrLen < 0 || buf.length < 4 + addrLen + 2) return; // wait for full reply
        sock.removeAllListeners('data');
        sock.setTimeout(0);
        resolve(sock);
      }
    });
  });
}

// Fetch Cloudflare trace THROUGH the tunnel; require warp=on/plus.
// Options exist for unit tests (local fake SOCKS + plain HTTP target).
export async function verifyTunnel(opts: { proxyPort?: number; targetHost?: string; targetPort?: number; useTls?: boolean; path?: string; timeoutMs?: number } = {}): Promise<{ loc: string; colo: string; warp: string; ip: string }> {
  const {
    proxyPort = VPN_PORT,
    targetHost = 'www.cloudflare.com',
    targetPort = 443,
    useTls = true,
    path: reqPath = '/cdn-cgi/trace',
    timeoutMs = 6000,
  } = opts;
  const raw = await socks5Connect({ proxyPort, targetHost, targetPort, timeoutMs });
  const sock = useTls
    ? tls.connect({ socket: raw, servername: targetHost })
    : raw;
  return new Promise((resolve, reject) => {
    let data = '';
    const timer = setTimeout(() => {
      try { sock.destroy(); } catch (_) { /* gone */ }
      reject(new Error('Verifikasi tunnel timeout'));
    }, timeoutMs);
    const done = (fn: (v: any) => void, val: any) => { clearTimeout(timer); try { sock.destroy(); } catch (_) { /* gone */ } fn(val); };
    sock.once('error', (e) => done(reject, new Error('Verifikasi tunnel gagal: ' + e.message)));
    const send = () => sock.write(
      'GET ' + reqPath + ' HTTP/1.1\r\nHost: ' + targetHost + '\r\nUser-Agent: MuseMulti\r\nConnection: close\r\n\r\n',
    );
    if (useTls) sock.once('secureConnect', send); else send();
    sock.on('data', (chunk) => { data += chunk.toString('utf8'); });
    sock.once('end', () => {
      const body = data.split('\r\n\r\n').slice(1).join('\r\n\r\n');
      const trace = parseTrace(body);
      if (trace.warp === 'on' || trace.warp === 'plus') done(resolve, trace);
      else done(reject, new Error('Tunnel terhubung tapi WARP tidak aktif (warp=' + (trace.warp || '?') + ')'));
    });
  });
}

// Retries with backoff inside one endpoint attempt's budget.
async function verifyWithRetries(userData: string, budgetMs: number, gen: number) {
  const deadline = Date.now() + budgetMs;
  let lastError: Error | null = null;
  let delay = 500;
  while (Date.now() < deadline) {
    if (gen !== generation) throw new Error('Dibatalkan');
    try {
      return await verifyTunnel({ timeoutMs: Math.max(1500, Math.min(6000, deadline - Date.now())) });
    } catch (e) {
      lastError = e as Error;
      appendLog(userData, '[musemulti] verify failed: ' + (e as Error).message);
      if (Date.now() + delay >= deadline) break;
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 2000);
    }
  }
  throw lastError || new Error('Verifikasi tunnel gagal');
}

// ---- wireproxy process ------------------------------------------------------

function binaryPath(): string {
  // Packaged: extraResources/bin. Dev: project bin/.
  const candidates = [
    process.resourcesPath && path.join(process.resourcesPath, 'bin', 'wireproxy.exe'),
    path.join(process.cwd(), 'bin', 'wireproxy.exe'),
    path.join(process.cwd(), '..', 'bin', 'wireproxy.exe'),
  ].filter(Boolean) as string[];
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

function waitPort(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const attempt = () => {
      const sock = net.connect(VPN_PORT, '127.0.0.1');
      sock.once('connect', () => { sock.destroy(); resolve(true); });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() > deadline) resolve(false); else setTimeout(attempt, 200);
      });
    };
    attempt();
  });
}

function spawnWireproxy(userData: string, bin: string): ChildProcess {
  // No -s/--silent: the WireGuard device log (handshake attempts/errors)
  // is exactly the diagnostic we need, captured to vpn.log.
  const child = spawn(bin, ['-c', confPath(userData)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let partial = '';
  const onChunk = (chunk: Buffer) => {
    partial += chunk.toString('utf8');
    const lines = partial.split(/\r?\n/);
    partial = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) appendLog(userData, '[wireproxy] ' + line.trim());
  };
  if (child.stdout) child.stdout.on('data', onChunk);
  if (child.stderr) child.stderr.on('data', onChunk);
  child.on('exit', (code, signal) => {
    appendLog(userData, '[musemulti] wireproxy exited code=' + code + ' signal=' + (signal || '-'));
    if (proc === child) {
      proc = null;
      if (status.state === 'on') {
        setStatus('error', 'error',
          'VPN berhenti (kode ' + code + '). Klik Nyalakan ulang VPN. ' + (lastLogLine() || ''));
      }
    }
  });
  child.on('error', (e) => {
    appendLog(userData, '[musemulti] wireproxy spawn error: ' + e.message);
  });
  return child;
}

async function killProc(): Promise<void> {
  const child = proc;
  proc = null;
  if (!child || child.killed) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 3000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    try { child.kill(); } catch (_) { clearTimeout(timer); resolve(); }
  });
}

async function tryEndpoint(userData: string, bin: string, identity: Identity, endpoint: string, gen: number) {
  fs.writeFileSync(confPath(userData), buildConf(identity, endpoint), { mode: 0o600 });
  appendLog(userData, '[musemulti] trying endpoint ' + endpoint);
  proc = spawnWireproxy(userData, bin);
  const up = await waitPort(5000);
  if (gen !== generation) throw new Error('Dibatalkan');
  if (!up) throw new Error('wireproxy tidak membuka port lokal ' + VPN_PORT + ' (endpoint ' + endpoint + ')');
  // Port listening only proves wireproxy started. Prove the handshake by
  // passing real traffic; ~7s budget per endpoint keeps rotation bounded.
  const trace = await verifyWithRetries(userData, 7000, gen);
  return trace;
}

export async function start(userData: string): Promise<VpnStatus> {
  if (proc && !proc.killed && status.state === 'on') return status;
  if (starting) return starting;
  const gen = generation;
  starting = (async () => {
    try {
      await killProc();
      const identity = await loadOrRegister(userData);
      if (gen !== generation) throw new Error('Dibatalkan');
      const bin = binaryPath();
      if (!fs.existsSync(bin)) throw new Error('Komponen VPN (wireproxy.exe) tidak ditemukan di paket aplikasi.');
      const registered = identity.config.peers[0].endpoint && identity.config.peers[0].endpoint.host;
      const candidates = endpointCandidates(registered, identity.lastEndpoint);
      let lastError: Error | null = null;
      for (let i = 0; i < candidates.length; i++) {
        if (gen !== generation) throw new Error('Dibatalkan');
        const endpoint = candidates[i];
        setStatus('starting', 'starting',
          'Menyalakan tunnel VPN (endpoint ' + endpoint + ', percobaan ' + (i + 1) + '/' + candidates.length + ')...',
          { endpoint });
        try {
          const trace = await tryEndpoint(userData, bin, identity, endpoint, gen);
          if (identity.lastEndpoint !== endpoint) {
            identity.lastEndpoint = endpoint;
            try { saveIdentity(userData, identity); } catch (_) { /* best-effort */ }
          }
          appendLog(userData, '[musemulti] handshake OK via ' + endpoint
            + ' loc=' + trace.loc + ' colo=' + trace.colo + ' warp=' + trace.warp);
          setStatus('on', 'on',
            'VPN bawaan nyala via ' + endpoint + ' — negara keluar ' + trace.loc + ' (' + trace.colo + ').',
            { endpoint, loc: trace.loc, colo: trace.colo });
          return status;
        } catch (e) {
          if (gen !== generation) throw e;
          lastError = e as Error;
          appendLog(userData, '[musemulti] endpoint ' + endpoint + ' failed: ' + (e as Error).message);
          await killProc();
        }
      }
      const hint = lastLogLine();
      throw new Error(
        'Handshake VPN gagal di semua endpoint (' + candidates.length + ' dicoba). '
        + 'Kemungkinan UDP keluar diblokir ISP/router/firewall, atau identitas WARP ditolak. '
        + 'Coba: izinkan MuseMulti/wireproxy di Windows Firewall, klik "Daftar ulang VPN", '
        + 'Detail di log VPN (Settings > VPN).'
        + (hint ? ' Log terakhir: ' + hint : '')
        + (lastError ? ' (' + lastError.message + ')' : ''),
      );
    } catch (e) {
      if (gen === generation) {
        setStatus('error', 'error', (e as Error).message || String(e));
        appendLog(userData, '[musemulti] VPN start failed: ' + ((e as Error).message || String(e)));
      }
    } finally { starting = null; }
    return status;
  })();
  return starting;
}

export function stop(): void {
  generation++;
  setStatus('off', 'off', 'VPN dimatikan.');
  const child = proc;
  proc = null;
  if (child && !child.killed) { try { child.kill(); } catch (_) { /* gone */ } }
}

export async function restart(userData: string): Promise<VpnStatus> {
  generation++;
  await killProc();
  return start(userData);
}

// Main-process trace check failed despite status 'on': mark down and kill
// the tunnel so the next start re-runs verification/rotation instead of
// trusting a stale 'on'.
export function noteFailure(detail?: string): void {
  generation++;
  const child = proc;
  proc = null;
  if (child && !child.killed) { try { child.kill(); } catch (_) { /* gone */ } }
  setStatus('error', 'error', detail || 'Tunnel VPN tidak meneruskan trafik lagi.');
}

// Delete the cached free WARP identity and re-register fresh, then start
// with endpoint rotation. Accounts/logins are untouched (separate data).
export async function resetIdentity(userData: string): Promise<VpnStatus> {
  generation++;
  await killProc();
  for (const p of [identityPath(userData), confPath(userData)]) {
    try { fs.unlinkSync(p); } catch (_) { /* already gone */ }
  }
  appendLog(userData, '[musemulti] WARP identity reset by user; re-registering');
  setStatus('starting', 'registering', 'Mendaftarkan ulang identitas VPN...');
  return start(userData);
}

