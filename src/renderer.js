'use strict';
let state = { accounts: [], activeId: null, network: {}, settings: {}, netHealth: {} };
let lastAudit = null;
let aaLogVisible = false;
let bcLogVisible = false;
let vpnLogVisible = false;
const bcSelected = new Set(); // broadcast recipient account ids
let searchQuery = '';

// Display order: favorites first, then manual order; search filters.
function visibleAccounts() {
  const sorted = state.accounts
    .map((a, i) => ({ a, i }))
    .sort((x, y) => (Number(Boolean(y.a.favorite)) - Number(Boolean(x.a.favorite))) || (x.i - y.i))
    .map(({ a }) => a);
  const q = searchQuery.trim().toLowerCase();
  if (!q) return sorted;
  return sorted.filter((a) => [a.name, a.label, a.note, a.preset]
    .some((v) => String(v || '').toLowerCase().includes(q)));
}
const $ = (id) => document.getElementById(id);
const presetLabel = { muse: 'Muse', gemini: 'Gemini', chatgpt: 'ChatGPT', custom: 'Custom' };
const modeLabel = { vpn: 'VPN bawaan', direct: 'Langsung', warp: 'WARP lokal', proxy: 'Proxy bersama' };

function activeAccount() {
  return state.accounts.find((a) => a.id === state.activeId);
}

function editing() {
  const tag = document.activeElement && document.activeElement.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
}

function render() {
  const health = state.netHealth || {};
  const capsule = $('capsule');
  capsule.className = health.state === 'ok' ? 'ok' : health.state === 'down' ? 'down' : health.state === 'direct' ? 'direct' : '';
  capsule.id = 'capsule';
  capsule.textContent = 'Jaringan bersama: ' + (modeLabel[health.mode] || health.mode || '?')
    + (health.state === 'ok' ? ' · ' + health.loc + ' (' + health.colo + ')'
      : health.state === 'down' ? ' · MATI — akun diblokir'
        : health.state === 'direct' ? ' · tanpa VPN'
          : ' · mengecek...');
  $('banner').className = state.blocked ? 'show' : '';
  $('banner').textContent = state.blocked ? (health.detail || '') : '';
  $('blocked-view').className = state.blocked ? 'show' : '';
  $('blocked-detail').textContent = health.detail || '';
  $('net-status').textContent = health.detail || '';

  // Anti-swap identity: big colored active-account name in the topbar.
  const active = activeAccount();
  $('active-name').textContent = active ? active.name : '—';
  $('active-dot').style.background = active ? active.color : '#3a2d5e';
  $('active-identity').style.borderColor = active ? active.color : '#3a2d5e';

  const visible = visibleAccounts();
  window.museMulti.setVisibleAccounts(visible.map((a) => a.id));
  const cards = $('cards');
  cards.innerHTML = '';
  for (const account of visible) {
    const card = document.createElement('div');
    card.className = 'card' + (account.id === state.activeId ? ' active' : '');
    card.style.borderLeftColor = account.color;
    const bcCheck = document.createElement('input');
    bcCheck.type = 'checkbox';
    bcCheck.title = 'Penerima broadcast';
    bcCheck.checked = bcSelected.has(account.id);
    bcCheck.onclick = (e) => e.stopPropagation();
    bcCheck.onchange = () => {
      if (bcCheck.checked) bcSelected.add(account.id); else bcSelected.delete(account.id);
      renderBroadcastCount();
    };
    const favBtn = document.createElement('button');
    favBtn.className = 'favbtn';
    favBtn.textContent = account.favorite ? '\u2605' : '\u2606';
    favBtn.title = account.favorite ? 'Hapus dari favorit' : 'Jadikan favorit';
    favBtn.onclick = (e) => {
      e.stopPropagation();
      window.museMulti.updateAccount({
        id: account.id, name: account.name, preset: account.preset,
        startUrl: account.startUrl, autoApprove: account.autoApprove !== false,
        label: account.label || '', note: account.note || '',
        favorite: !account.favorite,
      });
    };
    const grow = document.createElement('div');
    grow.className = 'grow';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = account.name;
    if (account.label) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = account.label;
      name.appendChild(tag);
    }
    if (account.sessionWarning) {
      const badge = document.createElement('span');
      badge.className = 'badge-warn';
      badge.textContent = 'sesi habis/belum login';
      name.appendChild(badge);
    }
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = (presetLabel[account.preset] || account.preset)
      + ' · ' + (account.awake ? 'bangun' : 'tidur')
      + ' · auto-approve ' + (account.autoApproveEffective ? 'ON' : 'OFF')
      + (account.autoApprovals ? ' (' + account.autoApprovals + 'x)' : '');
    grow.append(name, meta);
    if (account.note) {
      const note = document.createElement('div');
      note.className = 'note-text';
      note.textContent = account.note;
      note.title = account.note;
      grow.appendChild(note);
    }
    grow.onclick = () => window.museMulti.activate(account.id);
    const sleepBtn = document.createElement('button');
    sleepBtn.className = 'sleepbtn';
    sleepBtn.textContent = account.awake ? 'Tidurkan' : 'Bangunkan';
    sleepBtn.disabled = account.awake && account.id === state.activeId;
    sleepBtn.title = sleepBtn.disabled ? 'Akun aktif tidak ditidurkan' : '';
    sleepBtn.onclick = (e) => {
      e.stopPropagation();
      if (account.awake) window.museMulti.sleepAccount(account.id);
      else window.museMulti.activate(account.id);
    };
    card.append(bcCheck, favBtn, grow, sleepBtn);
    cards.appendChild(card);
  }

  const aaAccount = activeAccount();
  $('aa-global').checked = !state.settings || state.settings.autoApproveGlobal !== false;
  $('aa-account').checked = Boolean(aaAccount) && aaAccount.autoApprove !== false;
  $('aa-account').disabled = !aaAccount;
  $('aa-status').textContent = aaAccount
    ? aaAccount.name + ': auto-approve ' + (aaAccount.autoApproveEffective ? 'ON' : 'OFF')
      + ', total ' + (aaAccount.autoApprovals || 0) + 'x'
      + (aaAccount.lastAutoApproveAt
        ? ', terakhir ' + new Date(aaAccount.lastAutoApproveAt).toLocaleString()
          + (aaAccount.lastAutoApproveLabel ? ' ("' + aaAccount.lastAutoApproveLabel + '")' : '')
        : ', belum pernah')
      + '. Total log: ' + (state.autoApproveTotal || 0) + ' entri.'
    : '';
  $('aa-log').style.display = aaLogVisible ? 'block' : 'none';
  if (aaLogVisible) {
    const tail = state.autoApproveLogTail || [];
    $('aa-log').textContent = tail.length
      ? tail.map((e) => new Date(e.at).toLocaleString() + ' · ' + e.accountName
        + ' · "' + e.label + '"' + (e.snippet ? '\n  ' + e.snippet : '')).join('\n')
      : '(log kosong)';
  }

  const vpnSt = state.vpn || {};
  $('vpn-status').textContent = 'VPN: ' + (vpnSt.detail || 'belum dinyalakan.');
  $('vpn-log').style.display = vpnLogVisible ? 'block' : 'none';
  if (vpnLogVisible) {
    const tail = state.vpnLogTail || [];
    $('vpn-log').textContent = tail.length ? tail.join('\n') : '(log VPN kosong)';
  }

  $('s-hide-email').checked = Boolean(state.settings && state.settings.hideEmail);
  renderBroadcastCount();
  renderBroadcastStatus();
  renderTemplates();

  if (!editing()) {
    const account = activeAccount();
    if (account) {
      $('f-name').value = account.name;
      $('f-label').value = account.label || '';
      $('f-note').value = account.note || '';
      $('f-favorite').checked = Boolean(account.favorite);
      $('f-preset').value = account.preset;
      $('f-url').value = account.preset === 'custom' ? account.startUrl : '';
    }
    if (state.network) {
      $('n-mode').value = state.network.mode || 'vpn';
      syncProxyFields();
      $('n-type').value = state.network.proxyType || 'socks5';
      $('n-endpoint').value = state.network.proxyEndpoint || '';
    }
    if (state.settings) {
      $('s-idle').value = state.settings.idleMinutes;
      $('s-webhook').value = state.settings.webhookUrl || '';
    }
  }
  $('url').textContent = state.blocked ? '(diblokir leak guard)' : (state.url || '');
  $('back').disabled = !state.canBack || state.blocked;
  $('forward').disabled = !state.canForward || state.blocked;
  $('reload').disabled = state.blocked;
  $('home').disabled = state.blocked;
}

function renderBroadcastCount() {
  const names = state.accounts.filter((a) => bcSelected.has(a.id)).map((a) => a.name);
  $('bc-count').textContent = 'Penerima: ' + names.length + ' akun'
    + (names.length ? ' (' + names.join(', ') + ')' : '');
}

function renderBroadcastStatus() {
  const b = state.broadcast;
  $('bc-stop').disabled = !(b && b.running);
  $('bc-send').disabled = Boolean(b && b.running);
  const box = $('broadcast-status');
  if (b && (b.running || b.done)) {
    box.style.display = 'block';
    const lines = ['Broadcast ' + b.done + '/' + b.total + (b.running ? ' (jalan...)' : ' (selesai)')];
    for (const r of Object.values(b.results || {})) {
      lines.push('- ' + r.name + ': ' + r.status + (r.reason ? ' — ' + r.reason : ''));
    }
    box.textContent = lines.join('\n');
  } else {
    box.style.display = 'none';
  }
  const logBox = $('broadcast-log');
  logBox.style.display = bcLogVisible ? 'block' : 'none';
  if (bcLogVisible) {
    const tail = state.broadcastLogTail || [];
    logBox.textContent = tail.length
      ? tail.map((e) => new Date(e.at).toLocaleString() + ' · ke ' + e.recipients.join(', ')
        + '\n  "' + e.promptPreview + '"\n'
        + e.results.map((r) => '  - ' + r.name + ': ' + r.status + (r.reason ? ' — ' + r.reason : '')).join('\n')).join('\n')
      : '(log broadcast kosong)';
  }
}

function renderTemplates() {
  const select = $('bc-template');
  const current = select.value;
  select.innerHTML = '';
  const templates = state.templates || [];
  if (!templates.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '(belum ada template)';
    select.appendChild(opt);
    return;
  }
  for (const t of templates) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = t.name;
    select.appendChild(opt);
  }
  if (templates.some((t) => t.id === current)) select.value = current;
}

window.museMulti.onState((next) => { state = next; render(); });
$('back').onclick = () => window.museMulti.nav('back');
$('forward').onclick = () => window.museMulti.nav('forward');
$('reload').onclick = () => window.museMulti.nav('reload');
$('home').onclick = () => window.museMulti.nav('home');

$('add').onclick = () => window.museMulti.addAccount();
$('bulk-add').onclick = async () => {
  const res = await window.museMulti.addAccountsBulk(Number($('bulk-count').value));
  $('msg-account').textContent = res && res.ok ? 'Ditambah: ' + res.added.join(', ') : 'Gagal menambah.';
};
$('remove').onclick = async () => {
  const account = activeAccount();
  if (!account) return;
  if (!confirm('Hapus ' + account.name + ' beserta sesi loginnya di aplikasi ini?')) return;
  const res = await window.museMulti.removeAccount(account.id);
  $('msg-account').textContent = res && res.ok ? '' : (res && res.error) || '';
};
$('save-account').onclick = async () => {
  const account = activeAccount();
  if (!account) return;
  const res = await window.museMulti.updateAccount({
    id: account.id,
    name: $('f-name').value,
    preset: $('f-preset').value,
    startUrl: $('f-url').value,
    autoApprove: account.autoApprove !== false,
    label: $('f-label').value,
    note: $('f-note').value,
    favorite: $('f-favorite').checked,
  });
  $('msg-account').textContent = res && res.ok ? 'Tersimpan.' : (res && res.error) || 'Gagal menyimpan.';
};

function syncProxyFields() {
  // Proxy fields only exist for Proxy bersama mode; hiding (not clearing)
  // keeps the saved endpoint when switching modes back and forth.
  $('proxy-fields').style.display = $('n-mode').value === 'proxy' ? 'block' : 'none';
}
$('n-mode').onchange = syncProxyFields;

$('save-network').onclick = async () => {
  $('msg-network').textContent = 'Menyimpan & mengecek jaringan bersama...';
  const res = await window.museMulti.updateNetwork({
    mode: $('n-mode').value,
    proxyType: $('n-type').value,
    proxyEndpoint: $('n-endpoint').value,
  });
  $('msg-network').textContent = res && res.ok
    ? (res.health ? res.health.detail : 'Tersimpan.')
    : (res && res.error) || 'Gagal menyimpan.';
};
$('net-check').onclick = async () => {
  $('msg-network').textContent = 'Mengecek...';
  const health = await window.museMulti.netCheck();
  $('msg-network').textContent = health ? health.detail : 'Cek gagal.';
};
$('vpn-restart').onclick = async () => {
  $('msg-network').textContent = 'Menyalakan ulang VPN (mencoba endpoint bergiliran, bisa sampai ~1 menit)...';
  const st = await window.museMulti.vpnRestart();
  $('msg-network').textContent = st && st.detail ? st.detail : 'Selesai, lihat kapsul jaringan di atas.';
};
$('vpn-reset').onclick = async () => {
  $('msg-network').textContent = 'Menunggu konfirmasi daftar ulang VPN...';
  const res = await window.museMulti.vpnReset();
  $('msg-network').textContent = res && res.detail ? res.detail
    : (res && res.error) || 'Selesai, lihat kapsul jaringan di atas.';
};
$('vpn-log-toggle').onclick = () => { vpnLogVisible = !vpnLogVisible; render(); };
$('vpn-log-copy').onclick = async () => {
  const text = (state.vpnLogTail || []).join('\n');
  try {
    await navigator.clipboard.writeText(text);
    $('msg-network').textContent = 'Log VPN tersalin (' + (state.vpnLogTail || []).length + ' baris terakhir).';
  } catch (_) {
    vpnLogVisible = true;
    render();
    $('msg-network').textContent = 'Gagal menyalin otomatis — log ditampilkan, salin manual ya.';
  }
};

$('save-idle').onclick = async () => {
  const res = await window.museMulti.updateSettings({
    idleMinutes: Number($('s-idle').value),
    webhookUrl: state.settings ? state.settings.webhookUrl : '',
  });
  $('msg-account').textContent = res && res.ok ? 'DeepSleep tersimpan.' : (res && res.error) || '';
};

$('audit').onclick = async () => {
  $('audit-result').style.display = 'block';
  $('audit-result').textContent = 'Mengaudit...';
  lastAudit = await window.museMulti.audit();
  $('audit-export').disabled = false;
  $('audit-export-csv').disabled = false;
  const lines = [
    'Jaringan: ' + lastAudit.network.mode + ' / ' + lastAudit.network.state
      + (lastAudit.network.loc ? ' / ' + lastAudit.network.loc : ''),
    ...lastAudit.accounts.map((r) => '- ' + r.name + (r.favorite ? ' \u2605' : '')
      + (r.label ? ' (' + r.label + ')' : '') + ' [' + r.preset + '] '
      + (r.awake ? 'bangun' : 'tidur') + ', sesi ' + (r.hasSession ? 'ada' : 'belum ada')
      + ', auto-approve ' + (r.autoApprove ? 'ON' : 'OFF') + ' total ' + (r.autoApprovals || 0) + 'x'
      + (r.lastAutoApproveAt ? ' terakhir ' + new Date(r.lastAutoApproveAt).toLocaleString() : '')
      + (r.host ? ', ' + r.host : '') + (r.title ? ' — ' + r.title : '')),
  ];
  $('audit-result').textContent = lines.join('\n');
};
$('audit-export').onclick = async () => {
  if (!lastAudit) return;
  const res = await window.museMulti.auditExport(lastAudit);
  $('msg-account').textContent = res && res.ok ? 'Audit disimpan ke ' + res.filePath : (res && res.error) || '';
};
$('audit-export-csv').onclick = async () => {
  if (!lastAudit) return;
  const res = await window.museMulti.auditExport(lastAudit, 'csv');
  $('msg-account').textContent = res && res.ok ? 'CSV audit disimpan ke ' + res.filePath : (res && res.error) || '';
};

function clearSecrets() {
  $('b-pass').value = '';
  $('b-webdav-pass').value = '';
}
$('backup-export').onclick = async () => {
  const res = await window.museMulti.backupExport($('b-pass').value);
  clearSecrets();
  $('msg-backup').textContent = res && res.ok ? 'Backup terenkripsi disimpan ke ' + res.filePath : (res && res.error) || '';
};
$('backup-import').onclick = async () => {
  const res = await window.museMulti.backupImport($('b-pass').value);
  clearSecrets();
  $('msg-backup').textContent = res && res.ok ? 'Backup diimpor.' : (res && res.error) || '';
};
function webdavArgs() {
  return {
    url: $('b-webdav-url').value,
    username: $('b-webdav-user').value,
    password: $('b-webdav-pass').value,
    passphrase: $('b-pass').value,
  };
}
$('webdav-upload').onclick = async () => {
  const res = await window.museMulti.webdavUpload(webdavArgs());
  clearSecrets();
  $('msg-backup').textContent = res && res.ok ? 'Backup terenkripsi ter-upload ke WebDAV.' : (res && res.error) || '';
};
$('webdav-download').onclick = async () => {
  const res = await window.museMulti.webdavDownload(webdavArgs());
  clearSecrets();
  $('msg-backup').textContent = res && res.ok ? 'Backup dari WebDAV diimpor.' : (res && res.error) || '';
};

$('save-webhook').onclick = async () => {
  const res = await window.museMulti.updateSettings({
    idleMinutes: state.settings ? state.settings.idleMinutes : 15,
    webhookUrl: $('s-webhook').value,
  });
  $('msg-webhook').textContent = res && res.ok ? 'Webhook tersimpan.' : (res && res.error) || '';
};
$('aa-global').onchange = () => window.museMulti.setAutoApproveGlobal($('aa-global').checked);
$('aa-account').onchange = () => {
  const account = activeAccount();
  if (account) window.museMulti.setAccountAutoApprove(account.id, $('aa-account').checked);
};
$('aa-log-toggle').onclick = () => { aaLogVisible = !aaLogVisible; render(); };
$('aa-log-clear').onclick = () => window.museMulti.clearAutoApproveLog();

$('webhook-test').onclick = async () => {
  const res = await window.museMulti.webhookTest();
  $('msg-webhook').textContent = res && res.ok ? 'Webhook tes terkirim.' : (res && res.error) || '';
};

// ---- v2.2: search, bulk actions, hide-email, broadcast -------------------
$('search').oninput = () => { searchQuery = $('search').value; render(); };

$('bulk-wake').onclick = () => window.museMulti.bulkAction('wake-all');
$('bulk-reload').onclick = () => window.museMulti.bulkAction('reload-all');
$('bulk-sleep').onclick = () => {
  const aaAwake = state.accounts.filter((a) => a.awake && a.id !== state.activeId && a.autoApproveEffective);
  const warn = aaAwake.length
    ? 'Tidurkan semua akun selain yang aktif? ' + aaAwake.length
      + ' akun auto-approve ikut tidur dan auto-approve-nya berhenti sampai dibangunkan.'
    : 'Tidurkan semua akun selain yang aktif?';
  if (confirm(warn)) window.museMulti.bulkAction('sleep-all');
};

$('s-hide-email').onchange = () => window.museMulti.setHideEmail($('s-hide-email').checked);

function bcSelect(ids) {
  bcSelected.clear();
  ids.forEach((id) => bcSelected.add(id));
  render();
}
$('bc-sel-fav').onclick = () => bcSelect(state.accounts.filter((a) => a.favorite).map((a) => a.id));
$('bc-sel-awake').onclick = () => bcSelect(state.accounts.filter((a) => a.awake).map((a) => a.id));
$('bc-sel-all').onclick = () => bcSelect(state.accounts.map((a) => a.id));
$('bc-sel-none').onclick = () => bcSelect([]);

$('bc-template-use').onclick = () => {
  const t = (state.templates || []).find((x) => x.id === $('bc-template').value);
  if (t) { $('bc-prompt').value = t.text; $('bc-template-name').value = t.name; }
};
$('bc-template-save').onclick = async () => {
  const res = await window.museMulti.saveTemplate({
    name: $('bc-template-name').value,
    text: $('bc-prompt').value,
  });
  $('msg-broadcast').textContent = res && res.ok
    ? 'Template "' + res.template.name + '" tersimpan.'
    : (res && res.error) || 'Gagal menyimpan template.';
};
$('bc-template-delete').onclick = async () => {
  const id = $('bc-template').value;
  if (!id) return;
  await window.museMulti.deleteTemplate(id);
  $('msg-broadcast').textContent = 'Template dihapus.';
};

$('bc-send').onclick = async () => {
  const prompt = $('bc-prompt').value;
  const recipients = state.accounts.filter((a) => bcSelected.has(a.id));
  if (!prompt.trim()) { $('msg-broadcast').textContent = 'Prompt broadcast masih kosong.'; return; }
  if (!recipients.length) { $('msg-broadcast').textContent = 'Centang minimal satu penerima dulu.'; return; }
  const preview = prompt.replace(/\{nama\}/gi, recipients[0].name);
  const ok = confirm('Kirim broadcast ke ' + recipients.length + ' akun:\n'
    + recipients.map((a) => '- ' + a.name + (a.awake ? '' : ' (tidur' + ($('bc-wake').checked ? ', akan dibangunkan' : '') + ')')).join('\n')
    + '\n\nIsi prompt (contoh untuk ' + recipients[0].name + '):\n' + preview.slice(0, 600)
    + '\n\nSetelah ini jalan sendiri tanpa ditungguin. Kuota terbakar per penerima.');
  if (!ok) return;
  $('msg-broadcast').textContent = 'Broadcast jalan...';
  const res = await window.museMulti.broadcastStart({
    prompt,
    recipientIds: recipients.map((a) => a.id),
    wakeSleeping: $('bc-wake').checked,
  });
  $('msg-broadcast').textContent = res && res.ok
    ? 'Broadcast selesai: ' + res.sent + '/' + res.total + ' terkirim.'
    : (res && res.error) || 'Broadcast gagal.';
};
$('bc-stop').onclick = () => window.museMulti.broadcastStop();
$('bc-log-toggle').onclick = () => { bcLogVisible = !bcLogVisible; render(); };
$('bc-log-clear').onclick = () => window.museMulti.clearBroadcastLog();

// Sidebar-focus shortcuts (page focus is handled in the main process).
document.addEventListener('keydown', (e) => {
  if (!e.ctrlKey || e.altKey || e.metaKey) return;
  const order = visibleAccounts().map((a) => a.id);
  if (e.key === 'Tab') {
    e.preventDefault();
    const idx = order.indexOf(state.activeId);
    const next = order[(idx + 1) % order.length];
    if (next) window.museMulti.activate(next);
    return;
  }
  const n = Number(e.key);
  if (Number.isInteger(n) && n >= 1 && n <= 9 && order[n - 1]) {
    e.preventDefault();
    window.museMulti.activate(order[n - 1]);
  }
});
