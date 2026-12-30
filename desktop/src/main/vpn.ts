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
import { evaluateExit, normalizeVpnCountry, type VpnCountry } from "../shared/vpnGate";

// MuseMulti v3 port of v2.2.1 src/vpn.js (same behaviour; TypeScript types added).
export interface VpnStatus { state: "off"|"starting"|"on"|"error"; phase: string; detail: string; endpoint: string; loc: string; colo: string;
  /** v3.2 exit-country gate: "open" only while the verified exit is JP or SG; otherwise accounts stay held. */
  gate: "open"|"held"; preferredCountry: VpnCountry }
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
let status: VpnStatus = { state: 'off', phase: 'off', detail: 'VPN belum dinyalakan.', endpoint: '', loc: '', colo: '', gate: 'held', preferredCountry: 'JP' };
let preferredCountry: VpnCountry = 'JP';
let monitor: ReturnType<typeof setInterval> | null = null;
let monitorFails = 0;
let starting: Promise<VpnStatus> | null = null;
let generation = 0; // bumped by stop()/reset to abort an in-flight start

export function getStatus(): VpnStatus { return status; }
function setStatus(state: VpnStatus["state"], phase: string, detail: string, extra: Partial<VpnStatus> = {}): void {
  status = { state, phase, detail, endpoint: status.endpoint || '', loc: '', colo: '', gate: 'held', preferredCountry, ...extra };
  if (status.state !== 'on') status.gate = 'held';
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
export async function verifyTunnel(opts: { proxyPort?: number; targetHost?: string; targetPort?: number; useTls?: boolean; path?: string; timeoutMs?: number; requireWarp?: boolean } = {}): Promise<{ loc: string; colo: string; warp: string; ip: string }> {
  const {
    proxyPort = VPN_PORT,
    targetHost = 'www.cloudflare.com',
    targetPort = 443,
    useTls = true,
    path: reqPath = '/cdn-cgi/trace',
    timeoutMs = 6000,
    requireWarp = true,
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
      if (!requireWarp) {
        // Proton WireGuard: warp=off is expected; the exit country is the proof.
        if (trace.loc) done(resolve, trace);
        else done(reject, new Error('Tunnel terhubung tapi negara keluar tidak terbaca'));
      } else if (trace.warp === 'on' || trace.warp === 'plus') done(resolve, trace);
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
      return await verifyTunnel({ timeoutMs: Math.max(1500, Math.min(6000, deadline - Date.now())), requireWarp: false });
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


// ---- Proton WireGuard import (v3.2) -----------------------------------------
// The user downloads a WireGuard config once from their Proton account and imports
// it here; MuseMulti itself connects it at startup via the bundled wireproxy, so
// the Proton app never needs to open. Only whitelisted keys survive (no PostUp /
// scripts), the config text lives in the encrypted vault (main passes it in), and
// the private key is never logged.
export interface ProtonConfig { endpoint: string; wireproxyConf: string }

const WG_KEY_RE = /^[A-Za-z0-9+/]{43}=$/;
export function parseProtonWireGuard(text: unknown): ProtonConfig {
  if (typeof text !== 'string' || text.length > 16384) throw new Error('Berkas konfigurasi WireGuard tidak terbaca.');
  const sections: Record<string, Record<string, string>> = {};
  let current = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/[#;].*$/, '').trim();
    if (!line) continue;
    const sec = /^\[([A-Za-z]+)\]$/.exec(line);
    if (sec) { current = sec[1].toLowerCase(); sections[current] ??= {}; continue; }
    const kv = /^([A-Za-z]+)\s*=\s*(.+)$/.exec(line);
    if (kv && current) sections[current][kv[1].toLowerCase()] = kv[2].trim();
  }
  const iface = sections['interface'] ?? {};
  const peer = sections['peer'] ?? {};
  if (!WG_KEY_RE.test(iface['privatekey'] ?? '')) throw new Error('Konfigurasi tidak punya PrivateKey WireGuard yang valid.');
  if (!iface['address']) throw new Error('Konfigurasi tidak punya Address.');
  if (!WG_KEY_RE.test(peer['publickey'] ?? '')) throw new Error('Konfigurasi tidak punya PublicKey peer yang valid.');
  const endpoint = validEndpoint(peer['endpoint'] ?? '');
  if (!endpoint) throw new Error('Konfigurasi tidak punya Endpoint yang valid.');
  const allowed = peer['allowedips'] ?? '0.0.0.0/0, ::/0';
  if (!allowed.includes('0.0.0.0/0')) throw new Error('AllowedIPs konfigurasi harus mencakup 0.0.0.0/0 agar semua trafik akun lewat VPN.');
  const lines = [
    '[Interface]',
    'PrivateKey = ' + iface['privatekey'],
    'Address = ' + iface['address'],
    'DNS = ' + (iface['dns'] || '10.2.0.1'),
    'MTU = ' + (/^\d{3,4}$/.test(iface['mtu'] ?? '') ? iface['mtu'] : '1280'),
    '',
    '[Peer]',
    'PublicKey = ' + peer['publickey'],
  ];
  if (WG_KEY_RE.test(peer['presharedkey'] ?? '')) lines.push('PresharedKey = ' + peer['presharedkey']);
  lines.push(
    'AllowedIPs = ' + allowed,
    'Endpoint = ' + endpoint,
    'PersistentKeepalive = 25',
    '',
    '[Socks5]',
    'BindAddress = 127.0.0.1:' + VPN_PORT,
    '',
  );
  return { endpoint, wireproxyConf: lines.join('\n') };
}

async function tryProton(userData: string, bin: string, cfg: ProtonConfig, gen: number) {
  fs.writeFileSync(confPath(userData), cfg.wireproxyConf, { mode: 0o600 });
  appendLog(userData, '[musemulti] connecting Proton WireGuard endpoint ' + cfg.endpoint + ' (country ' + preferredCountry + ')');
  proc = spawnWireproxy(userData, bin);
  const up = await waitPort(5000);
  if (gen !== generation) throw new Error('Dibatalkan');
  if (!up) throw new Error('wireproxy tidak membuka port lokal ' + VPN_PORT);
  return verifyWithRetries(userData, 20000, gen);
}

export async function start(userData: string, opts: { preferredCountry?: unknown; protonConfig?: string | null } = {}): Promise<VpnStatus> {
  preferredCountry = normalizeVpnCountry(opts.preferredCountry ?? preferredCountry);
  if (proc && !proc.killed && status.state === 'on') return status;
  if (starting) return starting;
  const gen = generation;
  starting = (async () => {
    try {
      await killProc();
      if (!opts.protonConfig) {
        throw new Error(
          'Akun ditahan: konfigurasi WireGuard Proton negara ' + preferredCountry + ' belum diimpor. '
          + 'Impor sekali di Pengaturan › VPN (unduh berkas WireGuard dari akun Proton), sesudah itu MuseMulti menyambungkan VPN sendiri saat startup — aplikasi Proton tidak perlu dibuka.',
        );
      }
      const cfg = parseProtonWireGuard(opts.protonConfig);
      const bin = binaryPath();
      if (!fs.existsSync(bin)) throw new Error('Komponen VPN (wireproxy.exe) tidak ditemukan di paket aplikasi.');
      setStatus('starting', 'starting',
        'Menyambungkan VPN Proton ' + preferredCountry + ' di dalam MuseMulti (endpoint ' + cfg.endpoint + ')...',
        { endpoint: cfg.endpoint });
      let trace;
      try {
        trace = await tryProton(userData, bin, cfg, gen);
      } catch (e) {
        await killProc();
        const hint = lastLogLine();
        throw new Error(
          'VPN Proton ' + preferredCountry + ' gagal tersambung, akun ditahan. Kemungkinan UDP keluar diblokir ISP/router/firewall, '
          + 'atau konfigurasi kedaluwarsa/dicabut di akun Proton. Coba impor ulang konfigurasi WireGuard negara ' + preferredCountry + '.'
          + (hint ? ' Log terakhir: ' + hint : '') + ' (' + (e as Error).message + ')',
        );
      }
      // Gate: only the chosen country's verified exit opens accounts. Killing the
      // tunnel fails every account session closed (dead SOCKS5): no login/generation
      // can slip out through ID or anywhere else.
      const verdict = evaluateExit(trace.loc);
      if (!verdict.open || verdict.loc !== preferredCountry) {
        appendLog(userData, '[musemulti] exit gate held: loc=' + (trace.loc || '?') + ' colo=' + trace.colo + ' wanted=' + preferredCountry);
        await killProc();
        throw new Error(
          'Gerbang VPN menahan akun: negara keluar terverifikasi ' + (trace.loc || '?') + ', bukan ' + preferredCountry + '. '
          + 'Akun warga tidak disambungkan dan tidak bisa login/generate. Impor konfigurasi WireGuard Proton negara ' + preferredCountry + ' yang benar di Pengaturan › VPN.',
        );
      }
      appendLog(userData, '[musemulti] Proton handshake OK via ' + cfg.endpoint + ' loc=' + trace.loc + ' colo=' + trace.colo);
      setStatus('on', 'on',
        'VPN Proton ' + trace.loc + ' tersambung di dalam MuseMulti — negara keluar terverifikasi ' + trace.loc + ' (' + trace.colo + '), gerbang akun terbuka.',
        { endpoint: cfg.endpoint, loc: trace.loc, colo: trace.colo, gate: 'open' });
      startMonitor(userData);
      return status;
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

function stopMonitor(): void { if (monitor) { clearInterval(monitor); monitor = null; } monitorFails = 0; }

// While the gate is open, re-verify the exit every minute: if Proton drops underneath
// and the exit slides to ID (or anywhere but JP/SG), kill the tunnel at once so account
// sessions fail closed instead of continuing on the wrong country.
function startMonitor(userData: string): void {
  stopMonitor();
  monitor = setInterval(() => {
    if (status.state !== 'on') return;
    void verifyTunnel({ timeoutMs: 6000, requireWarp: false }).then((trace) => {
      const verdict = evaluateExit(trace.loc);
      const exact = verdict.open && verdict.loc === preferredCountry;
      if (!exact) {
        appendLog(userData, '[musemulti] exit gate closed by monitor: loc=' + (trace.loc || '?'));
        noteFailure('Gerbang VPN menahan akun: negara keluar berubah jadi ' + (trace.loc || '?') + ', bukan ' + preferredCountry + '. Akun ditahan — sambungkan ulang VPN Proton di dalam MuseMulti.');
        return;
      }
      monitorFails = 0;
      if (status.loc !== trace.loc || status.colo !== trace.colo) {
        setStatus('on', 'on', status.detail, { endpoint: status.endpoint, loc: trace.loc, colo: trace.colo, gate: 'open' });
      }
    }).catch((e) => {
      monitorFails++;
      appendLog(userData, '[musemulti] monitor verify failed (' + monitorFails + '): ' + (e as Error).message);
      if (monitorFails >= 2) noteFailure('Tunnel VPN tidak meneruskan trafik lagi. Akun ditahan — nyalakan ulang VPN.');
    });
  }, 60_000);
  if (typeof monitor === 'object' && 'unref' in monitor) monitor.unref();
}

export function stop(): void {
  stopMonitor();
  generation++;
  setStatus('off', 'off', 'VPN dimatikan.');
  const child = proc;
  proc = null;
  if (child && !child.killed) { try { child.kill(); } catch (_) { /* gone */ } }
}

export async function restart(userData: string, opts: { preferredCountry?: unknown; protonConfig?: string | null } = {}): Promise<VpnStatus> {
  stopMonitor();
  generation++;
  await killProc();
  return start(userData, opts);
}

// Main-process trace check failed despite status 'on': mark down and kill
// the tunnel so the next start re-runs verification/rotation instead of
// trusting a stale 'on'.
export function noteFailure(detail?: string): void {
  stopMonitor();
  generation++;
  const child = proc;
  proc = null;
  if (child && !child.killed) { try { child.kill(); } catch (_) { /* gone */ } }
  setStatus('error', 'error', detail || 'Tunnel VPN tidak meneruskan trafik lagi.');
}

// Delete the cached free WARP identity and re-register fresh, then start
// with endpoint rotation. Accounts/logins are untouched (separate data).
export async function resetIdentity(userData: string, opts: { preferredCountry?: unknown; protonConfig?: string | null } = {}): Promise<VpnStatus> {
  stopMonitor();
  generation++;
  await killProc();
  for (const p of [identityPath(userData), confPath(userData)]) {
    try { fs.unlinkSync(p); } catch (_) { /* already gone */ }
  }
  appendLog(userData, '[musemulti] WARP identity reset by user; re-registering');
  setStatus('starting', 'registering', 'Mendaftarkan ulang identitas VPN...');
  return start(userData, opts);
}

