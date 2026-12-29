import { BRAND } from "@shared/brand";
import { navigate } from "../lib/router";
import { cx } from "../lib/ui";
import { t } from "@shared/i18n";

/** MuseMulti v3.1 — the product's own credit line (no maker signature). */
export const MAKER_NAME = BRAND.name;
export const makerSignature = (): string => `${BRAND.name} — ${BRAND.tagline}`;

/**
 * Quiet credit at the foot of the sidebar: a magenta mark plus the product name.
 * Collapsed, only the mark stays. Opens Settings › About.
 */
export function SidebarCredit({ collapsed }: { collapsed: boolean }) {
  return (
    <button
      type="button"
      data-maker-credit
      onClick={() => navigate("/settings/about")}
      title={collapsed ? makerSignature() : undefined}
      aria-label={`${makerSignature()} · ${t("Giới thiệu")}`}
      className={cx(
        "group no-drag flex items-center rounded-[12px] text-ink-3 opacity-80 transition-[opacity,background-color] duration-200 hover:bg-surface/60 hover:opacity-100",
        collapsed ? "mx-auto mb-3 size-10 justify-center" : "mx-4 mb-4 gap-2.5 px-2 py-1.5",
      )}
    >
      <span aria-hidden className="grid size-5 shrink-0 select-none place-items-center rounded-[6px] bg-accent text-[11px] font-bold leading-none text-white">
        M
      </span>
      {!collapsed && (
        <span className="truncate text-xs leading-none tracking-[0.01em]">
          <span className="font-medium text-ink-2 transition-colors group-hover:text-brand">{BRAND.name}</span>
        </span>
      )}
    </button>
  );
}

/** Settings › About: the MuseMulti name and tagline on a plum panel, with the small MIT notice. */
export function MakerCard() {
  return (
    <section data-maker-card className="glass-card mb-4 overflow-hidden rounded-lg">
      {/* Inner layer: the glass-card background (incl. the light-glass override) stays on the frame. */}
      <div className="brand-panel flex flex-col items-center px-6 pb-7 pt-8 text-center">
        <span aria-hidden className="grid size-14 select-none place-items-center rounded-[16px] bg-accent text-2xl font-bold leading-none text-white">
          M
        </span>
        <p className="mt-4 text-xl font-semibold tracking-tight text-ink">{BRAND.name}</p>
        <p className="mt-1 text-sm text-ink-3">{BRAND.tagline}</p>
        <p className="mt-5 text-xs text-ink-3">Berbasis Muse4AI (MIT) © 2026 Andrew Babo — lisensi lengkap di LICENSE.</p>
      </div>
    </section>
  );
}
