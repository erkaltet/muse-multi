// MuseMulti v3.1 — automatic retry of an employee task when Muse reports the model/service is overloaded
// (model_overloaded). Pure rules, shared by main and tests: what counts as an overload outcome, and how the
// retry chain is bounded. A retry is a brand-new task with the same prompt (never a rerun/reply of the old
// one), created after a pause, at most `overloadRetryMax` times; any other outcome stops the chain.

export interface OverloadOutcome {
  /** Job state of the task turn: completed / failed / needs_review / cancelled / … */
  state: string;
  errorClass?: string | null;
  errorMessage?: string | null;
  resultText?: string | null;
  /** Files the answer carried. A result with files is a real result, never retried. */
  fileCount: number;
  /** Option choices Muse offered with the answer: a normal answer, never retried. */
  choiceCount?: number;
}

/** Explicit overload codes/phrases Muse (or a gateway in front of it) reports. */
const EXPLICIT =
  /\bmodel[_\s-]?overloaded\b|\boverloaded[_\s-]?error\b|\bservice[_\s-]?overloaded\b|\bcapacity[_\s-]?exceeded\b/i;
/** Softer wordings: the model/service/server is overloaded or busy. */
const BUSY =
  /\b(?:model|service|server|system)\s+(?:is\s+|was\s+)?(?:currently\s+|temporarily\s+)?(?:overloaded|busy|at capacity)\b|\boverloaded\b[^.!?\n]{0,80}\b(?:try again|retry|later)\b|\b(?:try again|retry)\b[^.!?\n]{0,80}\boverloaded\b|\blayanan\s+(?:sedang\s+)?sibuk\b|\bmodel\s+(?:sedang\s+)?sibuk\b|\bserver\s+(?:sedang\s+)?sibuk\b|máy chủ (?:đang )?(?:quá tải|bận)/i;
/** Words that mark a text as an error notice rather than a normal answer that merely mentions overload. */
const ERRORISH =
  /\b(?:sorry|unable|couldn'?t|cannot|can'?t|failed|error|try again|please retry|retry later|maaf|tidak bisa|gagal|coba lagi|xin lỗi|thử lại|không thể)\b/i;

/**
 * True when a finished task turn shows model_overloaded / service-busy and produced no file.
 * - A failed turn: the overload wording in its error message (or result text) is enough.
 * - A completed turn: the answer itself must be the overload notice — short, and either carrying the
 *   explicit code or reading like an error notice. A normal long answer that discusses overload, an
 *   answer with files, and an answer offering choices are never retried.
 * - Cancelled / still-running turns and other errors (quota, refusal, session…) never count.
 */
export function isOverloadOutcome(o: OverloadOutcome): boolean {
  if (o.fileCount > 0) return false;
  if ((o.choiceCount ?? 0) > 0) return false;
  const err = `${o.errorMessage ?? ""}`.trim();
  const text = `${o.resultText ?? ""}`.trim();
  if (o.state === "failed" || o.state === "needs_review") {
    return EXPLICIT.test(err) || BUSY.test(err) || EXPLICIT.test(text) || (BUSY.test(text) && text.length <= 2000);
  }
  if (o.state !== "completed") return false;
  if (!text || text.length > 2000) return false;
  if (EXPLICIT.test(text)) return true;
  return BUSY.test(text) && (ERRORISH.test(text) || text.length <= 300);
}

export interface OverloadRetrySettings {
  max: number;
  delaySec: number;
}

/** Settings as stored may be absent (older store) or out of range: clamp to what the chain may do. */
export function clampOverloadRetry(s: Partial<OverloadRetrySettings> | null | undefined): OverloadRetrySettings {
  const max = typeof s?.max === "number" && Number.isFinite(s.max) ? Math.floor(s.max) : 10;
  const delaySec = typeof s?.delaySec === "number" && Number.isFinite(s.delaySec) ? Math.floor(s.delaySec) : 120;
  return { max: Math.min(50, Math.max(0, max)), delaySec: Math.min(3600, Math.max(0, delaySec)) };
}

/**
 * The next attempt number of a chain, or null when the chain stops: `attempt` is how many automatic
 * retries the task that just ended already was (0 = the original task), `max` the setting.
 */
export function nextOverloadAttempt(attempt: number, max: number): number | null {
  const a = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  return a < max ? a + 1 : null;
}
