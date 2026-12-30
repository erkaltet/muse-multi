// MuseMulti v3.2 — startup VPN exit-country gate. Warga accounts may only connect when the
// shared tunnel's verified exit country is Japan or Singapore — never Indonesia, never
// anywhere else. The setting picks the preferred country (default JP, e.g. the Proton
// server underneath); either JP or SG opens the gate, anything else holds every account.
// Pure TypeScript, shared by main (enforcement) and renderer (labels).

export type VpnCountry = "JP" | "SG";

export const VPN_ALLOWED_COUNTRIES: readonly VpnCountry[] = ["JP", "SG"];
export const VPN_DEFAULT_COUNTRY: VpnCountry = "JP";

export function normalizeVpnCountry(value: unknown): VpnCountry {
  return value === "SG" ? "SG" : "JP";
}

/** True only for a verified JP/SG exit. Empty/unknown/ID all stay held. */
export function isAllowedExitCountry(loc: unknown): boolean {
  return typeof loc === "string" && (VPN_ALLOWED_COUNTRIES as readonly string[]).includes(loc.trim().toUpperCase());
}

export type ExitGateVerdict =
  | { open: true; loc: string }
  | { open: false; loc: string; reason: "wrong_country" | "unverified" };

export function evaluateExit(loc: unknown): ExitGateVerdict {
  const clean = typeof loc === "string" ? loc.trim().toUpperCase() : "";
  if (!clean) return { open: false, loc: "", reason: "unverified" };
  if (isAllowedExitCountry(clean)) return { open: true, loc: clean };
  return { open: false, loc: clean, reason: "wrong_country" };
}
