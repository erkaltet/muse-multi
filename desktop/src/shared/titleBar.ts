// MuseMulti v3.2 — Windows title-bar overlay colours per theme. The overlay (minimise /
// maximise / close strip) must follow the app theme, including maximised/fullscreen,
// instead of staying hardcoded light. Pure TypeScript so it is unit-tested in Node.

export type ThemeName = "succubus" | "light" | "black" | "system";

export interface TitleBarColors {
  backgroundColor: string;
  overlay: { color: string; symbolColor: string; height: number };
}

const HEIGHT = 44;

export function titleBarColors(theme: unknown, systemDark = true): TitleBarColors {
  const resolved = theme === "system" ? (systemDark ? "succubus" : "light") : theme;
  switch (resolved) {
    case "black":
      return { backgroundColor: "#000000", overlay: { color: "#000000", symbolColor: "#F5F5F5", height: HEIGHT } };
    case "light":
      return { backgroundColor: "#F6F3EC", overlay: { color: "#F6F3EC", symbolColor: "#1C1A17", height: HEIGHT } };
    case "succubus":
    default:
      return { backgroundColor: "#150A13", overlay: { color: "#150A13", symbolColor: "#F7EAF2", height: HEIGHT } };
  }
}
