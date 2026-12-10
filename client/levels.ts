import type { PluginTheme } from "@getpaseo/plugin";
import type { Level } from "../shared/contracts";

export const LEVEL_NAMES: Record<Level, string> = {
  V: "Verbose",
  D: "Debug",
  I: "Info",
  W: "Warning",
  E: "Error",
  F: "Fatal",
};

/**
 * A level's color, following Android Studio's Logcat scheme: verbose plain, debug blue (the theme
 * accent), info green, warning yellow, error and fatal red. Badge and message share it.
 */
export function levelColor(theme: PluginTheme, level: Level) {
  switch (level) {
    case "F":
    case "E":
      return theme.colors.statusDanger;
    case "W":
      return theme.colors.statusWarning;
    case "I":
      return theme.colors.statusSuccess;
    case "D":
      return theme.colors.accent;
    default:
      return theme.colors.foreground;
  }
}

export function messageColor(theme: PluginTheme, level: Level) {
  return levelColor(theme, level);
}

/** A solid block in the level's color with the letter in the background color, as Android Studio draws it. */
export function levelBadge(theme: PluginTheme, level: Level) {
  return {
    color: theme.colors.surface0,
    backgroundColor: levelColor(theme, level),
  };
}

/** Relative luminance (0–1) of a hex or rgb() color, or null when it cannot be read. */
function luminance(color: string): number | null {
  const rgba = withAlpha(color, 1);
  const m = rgba && /rgba\((\d+), (\d+), (\d+)/.exec(rgba);
  if (!m) return null;
  const [r, g, b] = [m[1], m[2], m[3]].map((v) => {
    const c = Number(v) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function isDark(theme: PluginTheme) {
  return (luminance(theme.colors.surface0) ?? 0) < 0.4;
}

const tagColorCache = new Map<string, string>();

/**
 * A stable color per tag, like Android Studio's tag colors. The theme has no palette this large,
 * so the hue comes from a hash of the tag and the lightness from the theme's brightness.
 */
export function tagColor(theme: PluginTheme, tag: string) {
  const dark = isDark(theme);
  const key = `${dark ? "d" : "l"}${tag}`;
  let color = tagColorCache.get(key);
  if (!color) {
    let hash = 2166136261;
    for (let i = 0; i < tag.length; i++)
      hash = Math.imul(hash ^ tag.charCodeAt(i), 16777619);
    const hue = (hash >>> 0) % 360;
    color = dark ? `hsl(${hue}, 60%, 72%)` : `hsl(${hue}, 65%, 34%)`;
    if (tagColorCache.size > 2000) tagColorCache.clear();
    tagColorCache.set(key, color);
  }
  return color;
}

/**
 * `color` at the given opacity, for hex (#rgb, #rrggbb) and rgb()/rgba() strings. Returns null for
 * anything else (a named color, hsl()), so callers can fall back.
 */
export function withAlpha(color: string, alpha: number): string | null {
  const value = color.trim();
  let r: number, g: number, b: number;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value);
  if (hex) {
    let digits = hex[1]!;
    if (digits.length === 3) digits = digits.replace(/./g, (d) => d + d);
    r = parseInt(digits.slice(0, 2), 16);
    g = parseInt(digits.slice(2, 4), 16);
    b = parseInt(digits.slice(4, 6), 16);
  } else {
    const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(value);
    if (!rgb) return null;
    r = Number(rgb[1]);
    g = Number(rgb[2]);
    b = Number(rgb[3]);
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
