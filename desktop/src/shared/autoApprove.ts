// MuseMulti v3 auto-approve helpers (ported from v2.2.1 src/autoapprove.js).
// Fide's explicit choice: auto-approve ALL approval-style buttons, default ON for warga accounts, in our own
// app. Deliberately no card-category denylist. The only label guard is that the button's own label must be an
// approve-style label below — unrelated buttons (Send, Delete, Pay, Continue, Login, ...) are never clicked.
export const APPROVE_LABEL_RE =
  /^(?:(?:yes|ya)[,\s]+)?(?:approve|allow|setujui|izinkan)(?:\s+(?:all|semua|once|always|sekarang|access|akses|this\s+time|kali\s+ini))?$|^(?:always|selalu)\s+(?:approve|allow|setujui|izinkan)$/;

export function normalizeLabel(label: unknown): string {
  return String(label ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!\u2026]+$/, "")
    .trim()
    .toLowerCase();
}

export function isApproveLabel(label: unknown): boolean {
  return APPROVE_LABEL_RE.test(normalizeLabel(label));
}

/** Only muse.ai pages are auto-approved. Meta/Facebook login pages are never touched. */
export function isMuseOrigin(url: unknown): boolean {
  try {
    const u = new URL(String(url ?? ""));
    return u.protocol === "https:" && (u.hostname === "muse.ai" || u.hostname === "www.muse.ai");
  } catch {
    return false;
  }
}

export const AUTO_APPROVE_LOG_CAP = 500;

export interface AutoApproveEntry {
  at: string;
  accountId: string;
  accountName: string;
  label: string;
  snippet: string;
}

export function sanitizeAutoApproveEntry(raw: Partial<AutoApproveEntry> | null | undefined): AutoApproveEntry {
  const e = raw ?? {};
  return {
    at: typeof e.at === "string" && e.at ? e.at : new Date(0).toISOString(),
    accountId: String(e.accountId ?? "").slice(0, 80),
    accountName: String(e.accountName ?? "").slice(0, 40),
    label: String(e.label ?? "").slice(0, 80),
    snippet: String(e.snippet ?? "").replace(/\s+/g, " ").trim().slice(0, 160),
  };
}

export function appendAutoApproveLog(entries: AutoApproveEntry[], entry: AutoApproveEntry, cap = AUTO_APPROVE_LOG_CAP): AutoApproveEntry[] {
  const next = [...(Array.isArray(entries) ? entries : []), sanitizeAutoApproveEntry(entry)];
  const limit = Math.max(1, Math.round(cap) || AUTO_APPROVE_LOG_CAP);
  return next.length > limit ? next.slice(next.length - limit) : next;
}

/** Per-account gate: global switch AND per-account switch; both default ON, only explicit off disables. */
export function autoApproveEnabled(globalOn: boolean | undefined, accountOff: boolean | undefined): boolean {
  return globalOn !== false && accountOff !== true;
}
