'use strict';
const assert = require('assert');
const {
  defaultAccounts, validateEndpoint, validateUrl, sanitizeAccount,
  networkProxyRules, migrateConfig, bulkNames, sleepCandidates,
  safeFolderName, collisionSafeName,
} = require('../src/config');
const { encryptConfig, decryptConfig } = require('../src/crypto');
const {
  isApproveLabel, isMuseOrigin, appendLog, sanitizeLogEntry, summarizeLog, LOG_CAP,
} = require('../src/autoapprove');

// defaults: shared VPN, Muse preset, no per-account proxy fields
assert.strictEqual(defaultAccounts().length, 5);
assert.strictEqual(defaultAccounts()[0].preset, 'muse');
assert.ok(!('region' in defaultAccounts()[0]) && !('proxyEndpoint' in defaultAccounts()[0]));

// endpoint validation (credentials refused)
assert.strictEqual(validateEndpoint('proxy.example.com:8080').ok, true);
assert.strictEqual(validateEndpoint('user:pass@proxy.example.com:8080').ok, false);
assert.strictEqual(validateEndpoint('bukan-endpoint').ok, false);
assert.strictEqual(validateEndpoint('host:99999').ok, false);

// URL validation: https only, localhost http ok, credentials refused
assert.strictEqual(validateUrl('https://muse.ai').ok, true);
assert.strictEqual(validateUrl('http://muse.ai').ok, false);
assert.strictEqual(validateUrl('http://localhost:3000/room').ok, true);
assert.strictEqual(validateUrl('https://user:token@example.com/x').ok, false);
assert.strictEqual(validateUrl('', { allowEmpty: true }).ok, true);

// shared network proxy rules
assert.strictEqual(networkProxyRules({ mode: 'direct' }), null);
assert.strictEqual(networkProxyRules({ mode: 'vpn' }), 'socks5://127.0.0.1:40001');
assert.strictEqual(networkProxyRules({ mode: 'warp' }), 'socks5://127.0.0.1:40000');
assert.strictEqual(networkProxyRules({ mode: 'proxy', proxyType: 'http', proxyEndpoint: 'p.example.com:8080' }), 'http://p.example.com:8080');
assert.strictEqual(networkProxyRules({ mode: 'proxy', proxyEndpoint: '' }), null);

// migration: legacy v1 array -> v2, ids preserved, per-account proxy dropped
const legacy = [
  { id: 'akun1', name: 'Ein', region: 'vpn', proxyType: 'socks5', proxyEndpoint: '' },
  { id: 'akun2', name: 'Muse1', region: 'singapore', proxyType: 'http', proxyEndpoint: 'sg.example.com:8080' },
];
const migrated = migrateConfig(legacy);
assert.strictEqual(migrated.version, 2);
assert.deepStrictEqual(migrated.accounts.map((a) => a.id), ['akun1', 'akun2']);
assert.ok(migrated.accounts.every((a) => !('region' in a) && !('proxyEndpoint' in a) && !('proxyType' in a)));
assert.strictEqual(migrated.network.mode, 'vpn'); // VPN wins as shared network
assert.strictEqual(migrated.settings.idleMinutes, 15);

// migration: legacy proxy-only setup becomes the shared proxy
const proxyOnly = migrateConfig([
  { id: 'a', name: 'A', region: 'japan', proxyType: 'socks5', proxyEndpoint: 'jp.example.com:1080' },
]);
assert.deepStrictEqual(proxyOnly.network, { mode: 'proxy', proxyType: 'socks5', proxyEndpoint: 'jp.example.com:1080' });

// migration: legacy all-direct stays direct; garbage falls back to defaults
assert.strictEqual(migrateConfig([{ id: 'a', name: 'A', region: 'direct' }]).network.mode, 'direct');
assert.strictEqual(migrateConfig(null).network.mode, 'vpn');
assert.strictEqual(migrateConfig('junk').accounts.length, 5);

// v2 roundtrip keeps custom preset URL, drops credential URLs
const v2 = migrateConfig({
  version: 2,
  accounts: [
    { id: 'x', name: 'Bridge', preset: 'custom', startUrl: 'https://bridge.example.com/room' },
    { id: 'y', name: 'Bad', preset: 'custom', startUrl: 'https://u:p@example.com/' },
  ],
  network: { mode: 'proxy', proxyType: 'http', proxyEndpoint: 'p.example.com:3128' },
  settings: { idleMinutes: 30, webhookUrl: 'https://hooks.example.com/x' },
});
assert.strictEqual(v2.accounts[0].startUrl, 'https://bridge.example.com/room');
assert.strictEqual(v2.accounts[1].startUrl, 'https://muse.ai');
assert.strictEqual(v2.settings.idleMinutes, 30);
assert.strictEqual(sanitizeAccount({ id: 'z', name: 'Z', preset: 'gemini' }, 'f').startUrl, 'https://gemini.google.com');

// bulk naming skips existing names, sequential
assert.deepStrictEqual(bulkNames(['Ein', 'Muse1', 'Muse2', 'Muse3', 'Muse4'], 3), ['Muse5', 'Muse6', 'Muse7']);
assert.deepStrictEqual(bulkNames(['Muse1', 'Muse3'], 3), ['Muse2', 'Muse4', 'Muse5']);
assert.deepStrictEqual(bulkNames([], 2), ['Muse1', 'Muse2']);

// DeepSleep selection: active never sleeps, idle threshold, 0 = never.
// autoApprove:false here because auto-approve accounts are exempt (below).
const now = 100 * 60 * 1000;
const sleepArgs = {
  accounts: [
    { id: 'a', autoApprove: false }, { id: 'b', autoApprove: false },
    { id: 'c', autoApprove: false }, { id: 'd', autoApprove: false },
  ],
  awakeIds: ['a', 'b', 'c'],
  activeId: 'a',
  lastActiveAt: { a: 0, b: now - 16 * 60 * 1000, c: now - 5 * 60 * 1000, d: 0 },
  now,
  idleMinutes: 15,
};
assert.deepStrictEqual(sleepCandidates(sleepArgs), ['b']);
assert.deepStrictEqual(sleepCandidates({ ...sleepArgs, idleMinutes: 0 }), []);

// auto-approve accounts exempt from AUTO DeepSleep; global off lifts it
const aaSleepArgs = {
  ...sleepArgs,
  accounts: sleepArgs.accounts.map((a) => (a.id === 'b' ? { id: 'b', autoApprove: true } : a)),
};
assert.deepStrictEqual(sleepCandidates(aaSleepArgs), []);
assert.deepStrictEqual(sleepCandidates({ ...aaSleepArgs, autoApproveGlobal: false }), ['b']);
// missing autoApprove field = default ON = exempt
assert.deepStrictEqual(
  sleepCandidates({ ...sleepArgs, accounts: sleepArgs.accounts.map((a) => ({ id: a.id })) }),
  [],
);

// auto-approve defaults: new accounts + settings ON, explicit false kept,
// v2.0 config without the fields migrates to ON
assert.ok(defaultAccounts().every((a) => a.autoApprove === true));
const v20 = migrateConfig({
  version: 2,
  accounts: [{ id: 'm1', name: 'Muse1', preset: 'muse' }, { id: 'm2', name: 'Muse2', preset: 'muse', autoApprove: false }],
  network: { mode: 'vpn' },
  settings: { idleMinutes: 15, webhookUrl: '' },
});
assert.strictEqual(v20.accounts[0].autoApprove, true);
assert.strictEqual(v20.accounts[1].autoApprove, false);
assert.strictEqual(v20.settings.autoApproveGlobal, true);
assert.strictEqual(migrateConfig({
  accounts: [{ id: 'm1', name: 'Muse1' }],
  settings: { autoApproveGlobal: false },
}).settings.autoApproveGlobal, false);
assert.strictEqual(migrated.accounts[0].autoApprove, true); // legacy v1 too

// approve-label matching: variants accepted, unrelated/negative rejected
for (const ok of ['Approve', 'Allow', 'Setujui', 'Izinkan', 'Approve all', 'Allow all',
  'Setujui semua', 'Izinkan semua', 'Yes, approve', 'Ya, setujui', 'Always allow',
  'Selalu izinkan', 'Approve once', 'Allow access', ' approve. ']) {
  assert.strictEqual(isApproveLabel(ok), true, ok);
}
for (const no of ['Send', 'Delete', 'Pay', 'Continue', 'Login', 'Cancel', 'Deny',
  "Don't allow", 'Disapprove', 'Approve later', 'Not now', '', 'Kirim', 'Hapus']) {
  assert.strictEqual(isApproveLabel(no), false, no);
}

// origin guard: muse.ai only
assert.strictEqual(isMuseOrigin('https://muse.ai/chat/x'), true);
assert.strictEqual(isMuseOrigin('https://www.muse.ai/'), true);
assert.strictEqual(isMuseOrigin('https://www.facebook.com/login'), false);
assert.strictEqual(isMuseOrigin('https://muse.ai.evil.example/'), false);
assert.strictEqual(isMuseOrigin('http://muse.ai/'), false);
assert.strictEqual(isMuseOrigin('bukan url'), false);

// log rotation/cap + summary; appendLog does not mutate input
let log = [];
for (let i = 0; i < LOG_CAP + 5; i += 1) {
  log = appendLog(log, sanitizeLogEntry({
    at: new Date(i * 1000).toISOString(), accountId: 'm1', accountName: 'Muse1',
    label: 'Approve', snippet: 'kartu ' + i,
  }));
}
assert.strictEqual(log.length, LOG_CAP);
assert.strictEqual(log[0].snippet, 'kartu 5'); // oldest rotated out
const before = log.length;
appendLog(log, sanitizeLogEntry({ accountId: 'm2', label: 'Allow' }));
assert.strictEqual(log.length, before);
const summary = summarizeLog([
  ...log,
  sanitizeLogEntry({ at: '2026-12-21T00:00:00.000Z', accountId: 'm2', label: 'Izinkan' }),
]);
assert.strictEqual(summary.m1.count, LOG_CAP);
assert.strictEqual(summary.m2.count, 1);
assert.strictEqual(summary.m2.lastLabel, 'Izinkan');
assert.strictEqual(sanitizeLogEntry({ snippet: 'x'.repeat(500) }).snippet.length, 160);
console.log('auto-approve tests passed');

// download folder / filename safety
assert.strictEqual(safeFolderName('Muse:1/2'), 'Muse_1_2');
assert.strictEqual(collisionSafeName('video.mp4', () => false), 'video.mp4');
const taken = new Set(['video.mp4', 'video (1).mp4']);
assert.strictEqual(collisionSafeName('video.mp4', (n) => taken.has(n)), 'video (2).mp4');

// crypto backup roundtrip + wrong passphrase + short passphrase
const payload = { version: 2, accounts: defaultAccounts(), network: { mode: 'vpn' } };
const blob = encryptConfig(payload, 'passphrase-rahasia');
assert.ok(!blob.includes('Muse1')); // actually encrypted, not plaintext
assert.deepStrictEqual(decryptConfig(blob, 'passphrase-rahasia'), payload);
assert.throws(() => decryptConfig(blob, 'passphrase-salah'), /passphrase salah/);
assert.throws(() => encryptConfig(payload, 'pendek'), /minimal 8/);
assert.throws(() => decryptConfig('{"format":"lain"}', 'passphrase-rahasia'), /bukan backup/);
console.log('config + crypto tests passed');

// vpn helpers still intact
const { buildConf, generateKeys } = require('../src/vpn');
const conf = buildConf({ privateKey: 'PRIV', config: { client_id: Buffer.from([1, 2, 3]).toString('base64'), interface: { addresses: { v4: '172.16.0.2', v6: '2606::1' } }, peers: [{ public_key: 'PUB', endpoint: { host: 'engage.cloudflareclient.com:2408' } }] } });
assert.ok(conf.includes('Reserved = 1,2,3') && conf.includes('BindAddress = 127.0.0.1:40001'));
assert.strictEqual(Buffer.from(generateKeys().publicKey, 'base64').length, 32);
console.log('vpn tests passed');

// ---- v2.2 organization -----------------------------------------------------
const {
  sortAccounts, filterAccounts, accountColor, isAuthUrl, sessionWarning,
  csvEscape, auditToCsv,
} = require('../src/config');

const org = migrateConfig({
  version: 2,
  accounts: [
    { id: 'm1', name: 'Muse1', preset: 'muse' }, // v2.1 shape: no org fields
    { id: 'm2', name: 'Muse2', preset: 'muse', label: 'video', favorite: true, note: 'clip ep4', autoApprove: false },
    { id: 'm3', name: 'Muse3', preset: 'muse', label: 'x'.repeat(80), note: 'n'.repeat(900), favorite: 'yes' },
  ],
  network: { mode: 'vpn' },
  settings: { idleMinutes: 15 },
  templates: [
    { id: 't1', name: 'episode', text: 'Halo {nama}, kerjakan tugasmu.' },
    { name: '', text: 'tanpa nama' },
    { name: 'kosong', text: '   ' },
    'junk',
  ],
});
assert.deepStrictEqual(
  org.accounts.map((a) => [a.label, a.favorite, a.note.length]),
  [['', false, 0], ['video', true, 8], ['x'.repeat(40), false, 500]],
);
assert.strictEqual(org.accounts[0].autoApprove, true); // v2.1 behavior preserved
assert.strictEqual(org.accounts[1].autoApprove, false);
assert.strictEqual(org.settings.hideEmail, false); // default OFF
assert.strictEqual(migrateConfig({ accounts: [{ id: 'a', name: 'A' }], settings: { hideEmail: true } }).settings.hideEmail, true);
assert.deepStrictEqual(org.templates.map((t) => t.name), ['episode']);
assert.deepStrictEqual(migrateConfig(null).templates, []);
assert.deepStrictEqual(migrated.templates, []); // legacy v1

// sort: favorites first, manual order otherwise
assert.deepStrictEqual(
  sortAccounts([
    { id: 'a' }, { id: 'b', favorite: true }, { id: 'c' }, { id: 'd', favorite: true },
  ]).map((a) => a.id),
  ['b', 'd', 'a', 'c'],
);
// filter over name/label/note/preset, case-insensitive
assert.deepStrictEqual(filterAccounts(org.accounts, 'VIDEO').map((a) => a.id), ['m2']);
assert.deepStrictEqual(filterAccounts(org.accounts, 'ep4').map((a) => a.id), ['m2']);
assert.strictEqual(filterAccounts(org.accounts, '').length, 3);
assert.strictEqual(filterAccounts(org.accounts, 'tidak-ada').length, 0);

// deterministic color per account id
assert.strictEqual(accountColor('akun1'), accountColor('akun1'));
assert.ok(/^hsl\(\d+, 75%, 62%\)$/.test(accountColor('akun2')));
assert.notStrictEqual(accountColor('akun1'), accountColor('akun2'));

// session badge logic
assert.strictEqual(isAuthUrl('https://www.facebook.com/login'), true);
assert.strictEqual(isAuthUrl('https://muse.ai/login'), true);
assert.strictEqual(isAuthUrl('https://accounts.google.com/signin'), true);
assert.strictEqual(isAuthUrl('https://muse.ai/chat/abc'), false);
assert.strictEqual(isAuthUrl('bukan url'), false);
assert.strictEqual(sessionWarning({ hasSession: false, url: 'https://muse.ai/' }), true);
assert.strictEqual(sessionWarning({ hasSession: true, url: 'https://muse.ai/login' }), true);
assert.strictEqual(sessionWarning({ hasSession: true, url: 'https://muse.ai/chat/x' }), false);
assert.strictEqual(sessionWarning({ hasSession: null, url: 'https://muse.ai/chat/x' }), false);

// CSV export: header, quoting/escaping, no quota column
assert.strictEqual(csvEscape('biasa'), 'biasa');
assert.strictEqual(csvEscape('a,"b"'), '"a,""b"""');
const csv = auditToCsv({
  network: { mode: 'vpn', state: 'ok', loc: 'SG' },
  accounts: [{
    name: 'Muse,1', label: 'video "ep4"', favorite: true, awake: true,
    hasSession: true, autoApprove: true, autoApprovals: 7,
    lastAutoApproveAt: '2026-12-21T00:00:00.000Z',
  }, {
    name: 'Muse2', label: '', favorite: false, awake: false,
    hasSession: false, autoApprove: false, autoApprovals: 0, lastAutoApproveAt: '',
  }],
});
const csvLines = csv.trim().split('\r\n');
assert.strictEqual(csvLines[0], 'account,label,favorite,state,session_present,auto_approve,auto_approvals_total,last_auto_approve,network_mode,network_state,network_country');
assert.strictEqual(csvLines[1], '"Muse,1","video ""ep4""",yes,awake,yes,on,7,2026-12-21T00:00:00.000Z,vpn,ok,SG');
assert.strictEqual(csvLines[2], 'Muse2,,no,sleeping,no,off,0,,vpn,ok,SG');
assert.ok(!/quota|kuota/i.test(csv));
console.log('organization + csv tests passed');

// ---- v2.2 broadcast ----------------------------------------------------------
const {
  substituteName, selectRecipients, broadcastQueuePlan,
  sanitizeTemplates, upsertTemplate, deleteTemplate,
  appendBroadcastLog, sanitizeBroadcastLogEntry, broadcastSendScript,
  BROADCAST_LOG_CAP,
} = require('../src/broadcast');

assert.strictEqual(substituteName('Halo {nama}, {NAMA} kerjakan.', 'Muse3'), 'Halo Muse3, Muse3 kerjakan.');
assert.strictEqual(substituteName('tanpa placeholder', 'Muse3'), 'tanpa placeholder');

const bcAccounts = [
  { id: 'a', favorite: true }, { id: 'b' }, { id: 'c', favorite: true }, { id: 'd' },
];
assert.deepStrictEqual(selectRecipients(bcAccounts, 'favorites'), ['a', 'c']);
assert.deepStrictEqual(selectRecipients(bcAccounts, 'awake', ['b', 'd']), ['b', 'd']);
assert.deepStrictEqual(selectRecipients(bcAccounts, 'all'), ['a', 'b', 'c', 'd']);
assert.deepStrictEqual(selectRecipients(bcAccounts, 'ngawur'), []);

const plan = broadcastQueuePlan(['a', 'b', 'c', 'd', 'e', 'f'], { staggerMs: 2500, maxConcurrent: 4 });
assert.deepStrictEqual(plan.map((x) => x.startOffsetMs), [0, 2500, 5000, 7500, 10000, 12500]);
assert.deepStrictEqual(plan.map((x) => x.wave), [0, 0, 0, 0, 1, 1]);

// template CRUD + migration sanitation
let tpl = sanitizeTemplates([{ id: 't1', name: 'satu', text: 'isi {nama}' }, { id: 't1', name: 'dupe', text: 'x' }]);
assert.strictEqual(tpl.length, 2);
assert.notStrictEqual(tpl[0].id, tpl[1].id);
let res = upsertTemplate(tpl, { name: 'dua', text: 'prompt dua' });
assert.strictEqual(res.ok, true);
tpl = res.templates;
assert.strictEqual(tpl.length, 3);
res = upsertTemplate(tpl, { name: 'DUA', text: 'prompt dua revisi' }); // upsert by name
assert.strictEqual(res.templates.length, 3);
assert.strictEqual(res.templates.find((t) => t.name === 'DUA').text, 'prompt dua revisi');
assert.strictEqual(upsertTemplate(tpl, { name: '', text: 'x' }).ok, false);
assert.strictEqual(upsertTemplate(tpl, { name: 'x', text: '  ' }).ok, false);
assert.strictEqual(deleteTemplate(tpl, tpl[0].id).length, 2);

// broadcast log cap/rotation + truncation
let bcLog = [];
for (let i = 0; i < BROADCAST_LOG_CAP + 3; i += 1) {
  bcLog = appendBroadcastLog(bcLog, {
    recipients: ['Muse1'], promptPreview: 'prompt ' + i,
    results: [{ name: 'Muse1', status: 'sent', reason: '' }],
  });
}
assert.strictEqual(bcLog.length, BROADCAST_LOG_CAP);
assert.strictEqual(bcLog[0].promptPreview, 'prompt 3');
assert.strictEqual(sanitizeBroadcastLogEntry({ promptPreview: 'x'.repeat(400) }).promptPreview.length, 160);
assert.strictEqual(sanitizeBroadcastLogEntry({ results: [{ name: 'A', status: 'ngawur' }] }).results[0].status, 'failed');

// injected script: carries the text, composer+send logic, no page-text return
const script = broadcastSendScript('Halo "Muse1"\nbaris dua');
assert.ok(script.includes('Halo \\"Muse1\\"'));
assert.ok(script.includes('contenteditable') && script.includes('execCommand'));
assert.ok(script.includes("stage: 'before-click'") && script.includes("stage: 'clicked'"));
assert.ok(!script.includes('document.body.innerText'));
console.log('broadcast tests passed');

// hide-email script: blur class + observer, removal path, count-only return
const { hideEmailScript } = require('../src/hideemail');
const hideOn = hideEmailScript(true);
assert.ok(hideOn.includes('muse-multi-hide-email') && hideOn.includes('MutationObserver'));
assert.ok(hideOn.includes('blur(6px)'));
assert.ok(hideEmailScript(false).includes('disconnect'));
console.log('hide-email tests passed');

// ---- VPN v2.2.1: endpoint rotation, conf, log cap/redact, trace, SOCKS ----
const {
  endpointCandidates, validEndpoint, parseTrace,
  redactLogLine, capLogText, verifyTunnel, FALLBACK_ENDPOINTS,
} = require('../src/vpn');

// rotation: last working first, then registered, deduped, bounded
const cands = endpointCandidates('engage.cloudflareclient.com:2408', '162.159.192.1:4500');
assert.strictEqual(cands[0], '162.159.192.1:4500');
assert.strictEqual(cands[1], 'engage.cloudflareclient.com:2408');
assert.strictEqual(new Set(cands).size, cands.length);
assert.ok(cands.length <= FALLBACK_ENDPOINTS.length + 2);
for (const ep of ['engage.cloudflareclient.com:500', 'engage.cloudflareclient.com:8443',
  '162.159.193.1:2408', '188.114.96.1:2408', '188.114.97.1:8443']) {
  assert.ok(cands.includes(ep), 'missing fallback ' + ep);
}
// no last-working / no registered: default endpoint leads
assert.strictEqual(endpointCandidates(null, null)[0], 'engage.cloudflareclient.com:2408');
// garbage/injection endpoints are dropped, never reach the conf file
assert.strictEqual(validEndpoint('evil.com:2408\nPrivateKey = x'), null);
assert.strictEqual(validEndpoint('host:99999'), null);
assert.ok(!endpointCandidates('bad endpoint!', 'also bad').some((e) => e.includes('bad')));

// conf generation with alternate endpoint; peer/reserved/addresses preserved
const fakeIdentity = {
  privateKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  config: {
    client_id: Buffer.from([1, 2, 3]).toString('base64'),
    interface: { addresses: { v4: '172.16.0.2', v6: '2606:4700:110::2' } },
    peers: [{
      public_key: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
      endpoint: { host: 'engage.cloudflareclient.com:2408' },
    }],
  },
};
const confAlt = buildConf(fakeIdentity, '188.114.97.1:8443');
assert.ok(confAlt.includes('Endpoint = 188.114.97.1:8443'));
assert.ok(confAlt.includes('PublicKey = BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB='));
assert.ok(confAlt.includes('Reserved = 1,2,3'));
assert.ok(confAlt.includes('Address = 172.16.0.2/32, 2606:4700:110::2/128'));
assert.ok(confAlt.includes('BindAddress = 127.0.0.1:40001'));
// invalid endpoint falls back to registered, not into the file raw
assert.ok(buildConf(fakeIdentity, 'x:1\n[Peer]').includes('Endpoint = engage.cloudflareclient.com:2408'));

// log redaction: keys and PrivateKey lines never survive
assert.ok(!redactLogLine('PrivateKey = AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=').includes('AAAA'));
assert.ok(!redactLogLine('key BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB= seen').includes('BBBB'));
assert.strictEqual(redactLogLine('handshake did not complete after 5 seconds'),
  'handshake did not complete after 5 seconds');

// log cap: tail kept, size bounded, cut at line boundary
const bigLog = Array.from({ length: 5000 }, (_, i) => 'line-' + i + ' ' + 'x'.repeat(40)).join('\n') + '\n';
const capped = capLogText(bigLog, 4096);
assert.ok(Buffer.byteLength(capped) <= 4096);
assert.ok(capped.includes('line-4999'));
assert.ok(!capped.includes('line-0 '));
assert.strictEqual(capLogText('short\n', 4096), 'short\n');

// trace parsing
assert.deepStrictEqual(
  parseTrace('fl=1\nloc=SG\ncolo=SIN\nwarp=on\nip=1.2.3.4\n'),
  { loc: 'SG', colo: 'SIN', warp: 'on', ip: '1.2.3.4' },
);
assert.strictEqual(parseTrace('warp=off\n').warp, 'off');
console.log('vpn unit tests passed');

// SOCKS5 tunnel verification against a local fake: SOCKS server that
// forwards to a local HTTP trace server. Proves greeting/CONNECT/parse
// and warp=on acceptance; warp=off must reject.
const net = require('net');
const http = require('http');
async function fakeSocksTest() {
  const traceServer = http.createServer((req, res) => {
    res.end('loc=JP\ncolo=NRT\nwarp=' + (req.url.includes('off') ? 'off' : 'on') + '\n');
  });
  await new Promise((r) => traceServer.listen(0, '127.0.0.1', r));
  const tracePort = traceServer.address().port;
  const socks = net.createServer((client) => {
    let stage = 0;
    client.on('data', (chunk) => {
      if (stage === 0) { stage = 1; client.write(Buffer.from([0x05, 0x00])); return; }
      if (stage === 1) {
        stage = 2;
        // reply success, bound addr 127.0.0.1:0
        client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
        const upstream = net.connect(tracePort, '127.0.0.1');
        client.pipe(upstream);
        upstream.pipe(client);
      }
    });
    client.on('error', () => {});
  });
  await new Promise((r) => socks.listen(0, '127.0.0.1', r));
  const socksPort = socks.address().port;
  try {
    const ok = await verifyTunnel({
      proxyPort: socksPort, targetHost: 'trace.test', targetPort: 80,
      useTls: false, path: '/cdn-cgi/trace', timeoutMs: 4000,
    });
    assert.strictEqual(ok.warp, 'on');
    assert.strictEqual(ok.loc, 'JP');
    await assert.rejects(
      verifyTunnel({
        proxyPort: socksPort, targetHost: 'trace.test', targetPort: 80,
        useTls: false, path: '/off', timeoutMs: 4000,
      }),
      /WARP tidak aktif/,
    );
    console.log('vpn socks verify tests passed');
  } finally {
    socks.close();
    traceServer.close();
  }
}
fakeSocksTest().catch((e) => { console.error(e); process.exit(1); });
