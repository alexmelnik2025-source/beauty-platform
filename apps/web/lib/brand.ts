import type { CSSProperties } from 'react';

/**
 * The salon's brand colour (owner 02.01.2027): only on the salon's page and in its booking. It
 * paints main buttons, what is selected and a light tint; text, prices, errors and the rest of the
 * site stay as they are. The roles are the variables of app/globals.css.
 */
export const BRAND_COLORS = [
  '#111111',
  '#A72B61',
  '#761F35',
  '#52674A',
  '#086965',
  '#7352A3',
  '#BBDFF9',
  '#F8E492',
  '#DFD2BA',
] as const;
export type BrandColor = (typeof BRAND_COLORS)[number];

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** `share` of `b` in `a`. */
export function mix(a: string, b: string, share: number): string {
  const other = channels(b);
  const mixed = channels(a).map((x, i) => Math.round(x * (1 - share) + other[i]! * share));
  return `#${mixed.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((x) => {
    const v = x / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG contrast of two colours, 1–21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The roles of a brand colour; null (black, or a value this version does not know) = none. */
export function brandRoles(color: string | null | undefined) {
  if (!color || color === '#111111' || !/^#[0-9a-f]{6}$/i.test(color)) return null;
  return {
    accent: color,
    onAccent: contrast(color, '#ffffff') >= 4.5 ? '#ffffff' : '#111111',
    // A light colour is lost on white: its buttons get a darker edge.
    edge: luminance(color) > 0.5 ? mix(color, '#000000', 0.22) : color,
    tint: mix('#f4f4f4', color, 0.07),
  };
}

/** The variables for the element around the salon's page; undefined without a brand colour. */
export function brandStyle(color: string | null | undefined): CSSProperties | undefined {
  const roles = brandRoles(color);
  if (!roles) return undefined;
  return {
    '--accent': roles.accent,
    '--on-accent': roles.onAccent,
    '--accent-edge': roles.edge,
    '--accent-deal': roles.onAccent,
    '--fog': roles.tint,
  } as CSSProperties;
}
