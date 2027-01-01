// MuseMulti v3.2.3 — automatic update decision rules (pure TypeScript, no Electron/DOM, unit-tested in
// plain Node). The main process owns the timers, download and installer; this module only decides what a
// check result means, so “never interrupt running work” and “toggle off does nothing” hold in one place.

/** First automatic check shortly after the app opens; then every 12 hours. */
export const AUTO_UPDATE_FIRST_DELAY_MS = 30_000;
export const AUTO_UPDATE_CHECK_INTERVAL_MS = 12 * 60 * 60_000;
/** While a verified update waits for running jobs to finish, re-check idleness this often. */
export const AUTO_UPDATE_IDLE_RETRY_MS = 5 * 60_000;

export type AutoUpdateDecision =
  /** Toggle off: no check, no download, no install — fully manual, as before v3.2.3. */
  | "off"
  /** Nothing newer (or the check could not tell): keep this version, retry at the next check. */
  | "none"
  /** A newer version exists: download + verify it in the background now, even while jobs run. */
  | "download"
  /** Downloaded and verified, but jobs/generation are running: wait, never interrupt. */
  | "wait_idle"
  /** Downloaded, verified and idle: notify, install via install.ps1 and relaunch. */
  | "install";

export function autoUpdateDecision(input: {
  enabled: boolean;
  /** null = check failed / unknown; false = already latest; true = a newer release exists. */
  updateAvailable: boolean | null;
  /** The newer release is already downloaded, checksum-verified and staged. */
  staged: boolean;
  /** Jobs/generation running right now. */
  inFlight: number;
}): AutoUpdateDecision {
  if (!input.enabled) return "off";
  if (!input.updateAvailable) return "none";
  if (!input.staged) return "download";
  return input.inFlight > 0 ? "wait_idle" : "install";
}
