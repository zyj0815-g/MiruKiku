export const DEFAULT_ACCENT_COLOR = '#0071e3';

export interface AccentPreset {
  name: string;
  hex: string;
}

export const ACCENT_PRESETS: AccentPreset[] = [
  { name: 'Apple 蓝', hex: '#0071e3' },
  { name: 'Apple Music 红', hex: '#c83226' },
  { name: '靛蓝', hex: '#4f46e5' },
  { name: '紫罗兰', hex: '#7c3aed' },
  { name: '玫红', hex: '#c81e64' },
  { name: '翡翠绿', hex: '#0f7b3f' },
  { name: '琥珀金', hex: '#e59300' },
];

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface HSL {
  h: number;
  s: number;
  l: number;
}

export function normalizeHex(raw?: string | null): string {
  if (!raw) return DEFAULT_ACCENT_COLOR;
  const trimmed = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return DEFAULT_ACCENT_COLOR;
}

function hexToRgb(hex: string): RGB {
  const n = normalizeHex(hex).slice(1);
  return {
    r: parseInt(n.slice(0, 2), 16),
    g: parseInt(n.slice(2, 4), 16),
    b: parseInt(n.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }: RGB): string {
  const toHex = (v: number) =>
    Math.min(255, Math.max(0, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsl({ r, g, b }: RGB): HSL {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }

  return { h: h * 360, s, l };
}

function hslToRgb({ h, s, l }: HSL): RGB {
  const hn = (((h % 360) + 360) % 360) / 360;
  if (s === 0) {
    const v = l * 255;
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: hue2rgb(p, q, hn + 1 / 3) * 255,
    g: hue2rgb(p, q, hn) * 255,
    b: hue2rgb(p, q, hn - 1 / 3) * 255,
  };
}

function relativeLuminance({ r, g, b }: RGB): number {
  const chan = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexToRgb(hexA));
  const l2 = relativeLuminance(hexToRgb(hexB));
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

export function getOnAccentColor(fillHex: string): '#ffffff' | '#111113' {
  const whiteContrast = contrastRatio('#ffffff', fillHex);
  const darkContrast = contrastRatio('#111113', fillHex);
  return whiteContrast >= darkContrast ? '#ffffff' : '#111113';
}

function computeAccessibleTextAccent(
  baseHex: string,
  resolvedTheme: 'light' | 'dark',
): string {
  const surfaces =
    resolvedTheme === 'light' ? ['#ffffff', '#fafafc', '#f0f0f4', '#dbe9fc'] : ['#101013', '#1c1c21', '#203450'];
  const minRatio = 4.5;

  const passesAll = (hex: string) =>
    surfaces.every((bg) => contrastRatio(hex, bg) >= minRatio);

  if (passesAll(baseHex)) return baseHex;

  const hsl = rgbToHsl(hexToRgb(baseHex));
  const step = resolvedTheme === 'light' ? -0.02 : 0.02;
  let l = hsl.l;
  for (let i = 0; i < 45; i++) {
    l = Math.min(0.96, Math.max(0.08, l + step));
    const candidate = rgbToHex(hslToRgb({ h: hsl.h, s: hsl.s, l }));
    if (passesAll(candidate)) {
      return candidate;
    }
  }
  return resolvedTheme === 'light' ? '#1d1d1f' : '#f5f5f7';
}

function computeHoverFill(fillHex: string, resolvedTheme: 'light' | 'dark'): string {
  const hsl = rgbToHsl(hexToRgb(fillHex));
  const delta = resolvedTheme === 'light' ? -0.06 : 0.07;
  const nextL = Math.min(0.92, Math.max(0.1, hsl.l + delta));
  return rgbToHex(hslToRgb({ h: hsl.h, s: hsl.s, l: nextL }));
}

export function applyAccentTheme(
  hex: string | null | undefined,
  resolvedTheme: 'light' | 'dark',
): void {
  const fill = normalizeHex(hex);
  const onFill = getOnAccentColor(fill);
  const hover = computeHoverFill(fill, resolvedTheme);
  const textAccent = computeAccessibleTextAccent(fill, resolvedTheme);
  const { r, g, b } = hexToRgb(textAccent);
  const softAlpha = resolvedTheme === 'light' ? 0.12 : 0.18;
  const mutedAlpha = resolvedTheme === 'light' ? 0.24 : 0.34;

  const style = document.documentElement.style;
  style.setProperty('--accent-fill', fill);
  style.setProperty('--accent-on-fill', onFill);
  style.setProperty('--accent-hover', hover);
  style.setProperty('--accent', textAccent);
  style.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, ${softAlpha})`);
  style.setProperty('--accent-muted', `rgba(${r}, ${g}, ${b}, ${mutedAlpha})`);
}
