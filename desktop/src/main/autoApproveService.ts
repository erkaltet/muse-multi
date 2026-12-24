import fs from "node:fs";
import path from "node:path";
import type { WebContents } from "electron";
import {
  appendAutoApproveLog,
  autoApproveEnabled,
  isApproveLabel,
  isMuseOrigin,
  type AutoApproveEntry,
} from "../shared/autoApprove";

// MuseMulti v3: polls every account page on muse.ai every 3 s and clicks the first visible approval-style
// button (label re-validated in main). Global + per-account kill switches, both default ON for warga accounts;
// switch a main/non-warga account off in Accounts. Log is local only, capped at 500 entries.
// Also applies the optional hide-email blur on the same pages.

const AUTO_APPROVE_SCRIPT = `(() => {
  const norm = (s) => String(s || "").replace(/\\s+/g, " ").trim().replace(/[.!\u2026]+$/, "").trim().toLowerCase();
  const re = /^(?:(?:yes|ya)[,\\s]+)?(?:approve|allow|setujui|izinkan)(?:\\s+(?:all|semua|once|always|sekarang|access|akses|this\\s+time|kali\\s+ini))?$|^(?:always|selalu)\\s+(?:approve|allow|setujui|izinkan)$/;
  const els = document.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]');
  for (const el of els) {
    if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
    if (el.dataset && el.dataset.museMultiAutoApproved) continue;
    const label = el.getAttribute("aria-label") || el.innerText || el.value || el.title || "";
    if (!re.test(norm(label))) continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (!r.width || !r.height || cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") continue;
    let snippet = "";
    let node = el;
    for (let i = 0; i < 6 && node; i++) {
      const text = String(node.innerText || "").replace(/\\s+/g, " ").trim();
      if (text.length >= 20) { snippet = text.slice(0, 160); break; }
      node = node.parentElement;
    }
    if (el.dataset) el.dataset.museMultiAutoApproved = "1";
    el.click();
    return { label: String(label).slice(0, 80), snippet };
  }
  return null;
})()`;

const HIDE_EMAIL_SCRIPT = `(() => {
  if (window.__museMultiHideEmail) return window.__museMultiHideEmail();
  const style = document.createElement("style");
  style.id = "muse-multi-hide-email-style";
  style.textContent = ".muse-multi-hide-email{filter:blur(6px)}";
  document.head.appendChild(style);
  const re = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/;
  const scan = () => {
    let count = 0;
    for (const el of document.querySelectorAll("span,div,p,a,li,td,button")) {
      if (el.children.length > 2) continue;
      const text = el.textContent || "";
      if (text.length > 200 || !re.test(text)) continue;
      el.classList.add("muse-multi-hide-email");
      count++;
    }
    return count;
  };
  let timer = null;
  const obs = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(scan, 500); });
  obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  window.__museMultiHideEmail = scan;
  return scan();
})()`;

export interface AutoApproveHost {
  pages(): { accountId: string; wc: WebContents }[];
  alias(accountId: string): string;
  settings(): { autoApproveGlobal?: boolean; autoApproveOff?: string; hideEmail?: boolean };
  vpnOn(): boolean;
  log(level: "info" | "warn" | "error", msg: string, data?: Record<string, unknown>): void;
}

export class AutoApproveService {
  private timer: NodeJS.Timeout | null = null;
  private inFlight = new Set<string>();
  private cooldownUntil = new Map<string, number>();
  private entries: AutoApproveEntry[] = [];

  constructor(
    private host: AutoApproveHost,
    private userData: string,
  ) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(userData, "auto-approve-log.json"), "utf8")) as unknown;
      if (Array.isArray(raw)) this.entries = raw as AutoApproveEntry[];
    } catch {
      /* first run */
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 3000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  logTail(count = 30): AutoApproveEntry[] {
    return this.entries.slice(-count);
  }

  private record(entry: AutoApproveEntry): void {
    this.entries = appendAutoApproveLog(this.entries, entry);
    try {
      fs.writeFileSync(path.join(this.userData, "auto-approve-log.json"), JSON.stringify(this.entries));
    } catch {
      /* best effort */
    }
  }

  async tick(): Promise<void> {
    const s = this.host.settings();
    const off = new Set(String(s.autoApproveOff ?? "").split(",").map((x) => x.trim()).filter(Boolean));
    for (const { accountId, wc } of this.host.pages()) {
      if (wc.isDestroyed() || wc.isLoading()) continue;
      const url = wc.getURL();
      if (!isMuseOrigin(url)) continue;
      const key = `${accountId}:${wc.id}`;
      if (s.hideEmail) {
        void wc.executeJavaScript(HIDE_EMAIL_SCRIPT, true).catch(() => undefined);
      }
      if (!autoApproveEnabled(s.autoApproveGlobal, off.has(accountId))) continue;
      if (!this.host.vpnOn()) continue; // leak guard: nothing runs while the shared VPN is unverified
      if (this.inFlight.has(key)) continue;
      if ((this.cooldownUntil.get(key) ?? 0) > Date.now()) continue;
      this.inFlight.add(key);
      try {
        const hit = (await wc.executeJavaScript(AUTO_APPROVE_SCRIPT, true)) as { label?: string; snippet?: string } | null;
        if (hit && isApproveLabel(hit.label)) {
          this.cooldownUntil.set(key, Date.now() + 5000);
          const entry: AutoApproveEntry = {
            at: new Date().toISOString(),
            accountId,
            accountName: this.host.alias(accountId),
            label: String(hit.label ?? ""),
            snippet: String(hit.snippet ?? ""),
          };
          this.record(entry);
          this.host.log("info", "auto-approve clicked", { accountId, label: entry.label });
        }
      } catch {
        /* page navigating; next tick retries */
      } finally {
        this.inFlight.delete(key);
      }
    }
  }
}
