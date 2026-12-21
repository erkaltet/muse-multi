'use strict';
// Pure auto-approve helpers, testable without Electron.
//
// Fide's explicit choice (2026-12-21): auto-approve ALL approval-style
// buttons, default ON, in our own app. There is deliberately no
// card-category denylist here. The only label guard is that the button's
// own label must be an approve-style label below — unrelated buttons
// (Send, Delete, Pay, Continue, Login, ...) are never clicked.
const APPROVE_LABEL_RE = /^(?:(?:yes|ya)[,\s]+)?(?:approve|allow|setujui|izinkan)(?:\s+(?:all|semua|once|always|sekarang|access|akses|this\s+time|kali\s+ini))?$|^(?:always|selalu)\s+(?:approve|allow|setujui|izinkan)$/;

function normalizeLabel(label) {
  return String(label || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!\u2026]+$/, '')
    .trim()
    .toLowerCase();
}

function isApproveLabel(label) {
  return APPROVE_LABEL_RE.test(normalizeLabel(label));
}

// Only muse.ai pages are auto-approved. Meta/Facebook login pages and
// custom/provider URLs are never touched.
function isMuseOrigin(url) {
  try {
    const u = new URL(String(url || ''));
    return u.protocol === 'https:' && (u.hostname === 'muse.ai' || u.hostname === 'www.muse.ai');
  } catch (_) {
    return false;
  }
}

const LOG_CAP = 500;

// Append one entry, rotating oldest out past the cap. Pure: returns a
// new array, never mutates the input.
function appendLog(entries, entry, cap = LOG_CAP) {
  const next = [...(Array.isArray(entries) ? entries : []), entry];
  const limit = Math.max(1, Math.round(cap) || LOG_CAP);
  return next.length > limit ? next.slice(next.length - limit) : next;
}

function sanitizeLogEntry(raw) {
  const e = raw && typeof raw === 'object' ? raw : {};
  return {
    at: typeof e.at === 'string' && e.at ? e.at : new Date(0).toISOString(),
    accountId: String(e.accountId || '').slice(0, 80),
    accountName: String(e.accountName || '').slice(0, 40),
    label: String(e.label || '').slice(0, 80),
    snippet: String(e.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 160),
  };
}

// Per-account totals from the log: {accountId: {count, lastAt, lastLabel}}
function summarizeLog(entries) {
  const summary = {};
  for (const raw of Array.isArray(entries) ? entries : []) {
    const e = sanitizeLogEntry(raw);
    if (!e.accountId) continue;
    const s = summary[e.accountId] || { count: 0, lastAt: '', lastLabel: '' };
    s.count += 1;
    if (e.at >= s.lastAt) { s.lastAt = e.at; s.lastLabel = e.label; }
    summary[e.accountId] = s;
  }
  return summary;
}

module.exports = {
  APPROVE_LABEL_RE, LOG_CAP,
  normalizeLabel, isApproveLabel, isMuseOrigin,
  appendLog, sanitizeLogEntry, summarizeLog,
};
