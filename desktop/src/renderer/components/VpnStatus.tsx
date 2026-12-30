import { useEffect, useState } from "react";
import { t } from "@shared/i18n";
import { call } from "../lib/api";
import { cx } from "../lib/ui";

// MuseMulti v3.1 — the one shared-VPN (WARP) status every screen reads: Settings › VPN, the onboarding VPN step and
// the account cards all show this same `vpn.status` answer, so they can never disagree about whether the VPN is on.
// One module-level poller feeds every subscriber (many account cards share a single 3 s poll).

export interface VpnStatus {
  state: string;
  detail: string;
  endpoint: string;
  loc: string;
  colo: string;
  gate?: string;
  preferredCountry?: string;
  importedCountries?: string[];
}

export const vpnOn = (vpn: VpnStatus | null): boolean => vpn?.state === "on" && vpn?.gate !== "held";

/** Exit place as Settings shows it: "JP (NRT)", or just the country when the colo is unknown. */
export const vpnExit = (vpn: VpnStatus | null): string => (vpn?.loc ? (vpn.colo ? `${vpn.loc} (${vpn.colo})` : vpn.loc) : "");

let current: VpnStatus | null = null;
const subscribers = new Set<(vpn: VpnStatus) => void>();
let timer: ReturnType<typeof setInterval> | null = null;

export async function refreshVpnStatus(): Promise<void> {
  const st = await call<VpnStatus>("vpn.status", {}, { quiet: true }).catch(() => null);
  if (!st) return;
  current = st;
  for (const notify of subscribers) notify(st);
}

export function useVpnStatus(): VpnStatus | null {
  const [vpn, setVpn] = useState<VpnStatus | null>(current);
  useEffect(() => {
    subscribers.add(setVpn);
    if (subscribers.size === 1) {
      void refreshVpnStatus();
      timer = setInterval(() => void refreshVpnStatus(), 3000);
    } else if (current) {
      setVpn(current);
    }
    return () => {
      subscribers.delete(setVpn);
      if (subscribers.size === 0 && timer) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, []);
  return vpn;
}

/** Dot + label (+ exit country) for compact places such as an account card. */
export function VpnIndicator({ vpn, className }: { vpn: VpnStatus | null; className?: string }) {
  const on = vpnOn(vpn);
  const starting = vpn?.state === "starting";
  const exit = vpnExit(vpn);
  return (
    <span className={cx("inline-flex min-w-0 items-center gap-1.5", className)}>
      <span className={cx("size-2 shrink-0 rounded-full", on ? "bg-ok" : starting ? "bg-attention" : vpn ? "bg-danger" : "bg-neutral")} aria-hidden />
      <span className="truncate">
        {on ? t("VPN đang bật") : starting ? t("Đang kết nối VPN…") : t("VPN chưa sẵn sàng")}
        {exit ? ` · ${exit}` : ""}
      </span>
    </span>
  );
}
