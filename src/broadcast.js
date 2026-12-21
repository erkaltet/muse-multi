'use strict';
// Broadcast Perintah: pure helpers + the injected composer script.
// DOM automation (composer injection + Send click) is fragile if muse.ai
// changes its layout; failures are reported per account, never fatal.
const BROADCAST_LOG_CAP = 200;
const BROADCAST_STAGGER_MS = 2500; // recipients start 2.5s apart
const BROADCAST_MAX_CONCURRENT = 4;
const MAX_PROMPT_CHARS = 8000;
const MAX_TEMPLATES = 50;

function substituteName(prompt, accountName) {
  return String(prompt || '').replace(/\{nama\}/gi, String(accountName || ''));
}

// Recipient selection modes: 'favorites' | 'awake' | 'all' | explicit ids.
function selectRecipients(accounts, mode, awakeIds) {
  const list = accounts || [];
  if (mode === 'favorites') return list.filter((a) => a.favorite).map((a) => a.id);
  if (mode === 'awake') {
    const awake = new Set(awakeIds || []);
    return list.filter((a) => awake.has(a.id)).map((a) => a.id);
  }
  if (mode === 'all') return list.map((a) => a.id);
  return [];
}

// Queue plan: start offsets staggered, waves capped at maxConcurrent.
// Pure so the scheduler shape is unit-testable.
function broadcastQueuePlan(ids, { staggerMs = BROADCAST_STAGGER_MS, maxConcurrent = BROADCAST_MAX_CONCURRENT } = {}) {
  return (ids || []).map((id, i) => ({
    id,
    index: i,
    wave: Math.floor(i / Math.max(1, maxConcurrent)),
    startOffsetMs: i * staggerMs,
  }));
}

function sanitizeTemplate(raw, fallbackId) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const name = String(t.name || '').trim().slice(0, 60);
  const text = String(t.text || '').slice(0, MAX_PROMPT_CHARS);
  if (!name || !text.trim()) return null;
  return {
    id: /^[A-Za-z0-9_-]+$/.test(t.id || '') ? t.id : fallbackId,
    name,
    text,
  };
}

function sanitizeTemplates(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  raw.forEach((t, i) => {
    const clean = sanitizeTemplate(t, 'tpl' + (i + 1));
    if (!clean) return;
    let id = clean.id;
    if (seen.has(id)) id = id + '-' + (i + 1);
    seen.add(id);
    out.push({ ...clean, id });
  });
  return out.slice(0, MAX_TEMPLATES);
}

// Upsert by id (or by name when no id match): returns a new array.
function upsertTemplate(templates, raw) {
  const list = sanitizeTemplates(templates);
  const clean = sanitizeTemplate(raw, 'tpl' + Date.now().toString(36));
  if (!clean) return { ok: false, error: 'Template butuh nama dan isi prompt.', templates: list };
  const idx = list.findIndex((t) => t.id === clean.id || t.name.toLowerCase() === clean.name.toLowerCase());
  if (idx >= 0) {
    clean.id = list[idx].id;
    list[idx] = clean;
  } else {
    if (list.length >= MAX_TEMPLATES) return { ok: false, error: 'Template penuh (maks ' + MAX_TEMPLATES + ').', templates: list };
    list.push(clean);
  }
  return { ok: true, template: clean, templates: list };
}

function deleteTemplate(templates, id) {
  return sanitizeTemplates(templates).filter((t) => t.id !== id);
}

function sanitizeBroadcastLogEntry(raw) {
  const e = raw && typeof raw === 'object' ? raw : {};
  return {
    at: String(e.at || new Date().toISOString()).slice(0, 40),
    recipients: (Array.isArray(e.recipients) ? e.recipients : []).map((n) => String(n).slice(0, 40)).slice(0, 100),
    promptPreview: String(e.promptPreview || '').replace(/\s+/g, ' ').trim().slice(0, 160),
    results: (Array.isArray(e.results) ? e.results : []).map((r) => ({
      name: String((r && r.name) || '').slice(0, 40),
      status: ['sent', 'failed', 'stopped'].includes(r && r.status) ? r.status : 'failed',
      reason: String((r && r.reason) || '').slice(0, 160),
    })).slice(0, 100),
  };
}

function appendBroadcastLog(log, entry, cap = BROADCAST_LOG_CAP) {
  const next = [...(Array.isArray(log) ? log : []), sanitizeBroadcastLogEntry(entry)];
  return next.slice(-cap);
}

// Injected via main-process executeJavaScript on a muse.ai page only.
// Finds the chat composer, inserts text the React way, clicks Send.
// Returns {ok, stage, reason}; stage 'before-click' failures may be
// retried once, 'clicked' failures must NOT be retried (duplicate risk).
// Never returns page text.
function broadcastSendScript(text) {
  return `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const TEXT = ${JSON.stringify(String(text || ''))};
  const visible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const composerSelectors = [
    '[data-testid="chat-input"]', '[data-testid*="composer" i] textarea',
    '[data-testid*="composer" i] [contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    'textarea[placeholder]', 'div[contenteditable="true"]', 'textarea',
  ];
  const findComposer = () => {
    for (const sel of composerSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true') return el;
      }
    }
    return null;
  };
  const composerText = (el) => (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')
    ? String(el.value || '') : String(el.innerText || el.textContent || '');
  let composer = null;
  for (let i = 0; i < 40 && !composer; i += 1) { composer = findComposer(); if (!composer) await sleep(250); }
  if (!composer) return { ok: false, stage: 'before-click', reason: 'Composer chat tidak ditemukan (DOM berubah atau belum login).' };
  if (composerText(composer).trim()) {
    return { ok: false, stage: 'before-click', reason: 'Composer tidak kosong (ada draft), tidak ditimpa.' };
  }
  composer.focus();
  if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
    const proto = composer.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(composer, TEXT);
    composer.dispatchEvent(new Event('input', { bubbles: true }));
    composer.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    const sel = window.getSelection();
    sel.selectAllChildren(composer);
    sel.collapseToEnd();
    const inserted = document.execCommand && document.execCommand('insertText', false, TEXT);
    if (!inserted || !composerText(composer).trim()) {
      composer.textContent = TEXT;
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: TEXT }));
    }
  }
  await sleep(300);
  if (!composerText(composer).trim()) {
    return { ok: false, stage: 'before-click', reason: 'Teks tidak masuk ke composer.' };
  }
  const sendLabels = /^(send|kirim|send message|kirim pesan)$/i;
  const findSend = () => {
    const candidates = document.querySelectorAll('button, [role="button"]');
    for (const el of candidates) {
      if (!visible(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      const label = String(el.getAttribute('aria-label') || el.title || el.innerText || '').trim();
      const testid = String(el.getAttribute('data-testid') || '');
      if (sendLabels.test(label) || /send/i.test(testid)) return el;
    }
    return null;
  };
  let sendBtn = null;
  for (let i = 0; i < 20 && !sendBtn; i += 1) { sendBtn = findSend(); if (!sendBtn) await sleep(250); }
  if (!sendBtn) return { ok: false, stage: 'before-click', reason: 'Tombol Send tidak ditemukan / tidak aktif.' };
  sendBtn.click();
  for (let i = 0; i < 20; i += 1) {
    await sleep(250);
    if (!composerText(composer).trim()) return { ok: true, stage: 'clicked', reason: '' };
  }
  return { ok: false, stage: 'clicked', reason: 'Send diklik tapi composer tidak kosong; tidak di-retry agar tidak dobel.' };
})()`;
}

module.exports = {
  BROADCAST_LOG_CAP, BROADCAST_STAGGER_MS, BROADCAST_MAX_CONCURRENT,
  MAX_PROMPT_CHARS, MAX_TEMPLATES,
  substituteName, selectRecipients, broadcastQueuePlan,
  sanitizeTemplate, sanitizeTemplates, upsertTemplate, deleteTemplate,
  sanitizeBroadcastLogEntry, appendBroadcastLog, broadcastSendScript,
};
