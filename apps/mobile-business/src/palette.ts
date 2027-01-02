/**
 * The colours of the personal themes and the maths that keeps every pair readable.
 * Plain numbers only, no react-native: unit tests and browser tests read this file too.
 */
export const THEMES = ['Classic', 'Midnight', 'Graphite', 'Matcha', 'Lagoon'] as const;
export type ThemeName = (typeof THEMES)[number];

/** What a salon owner can pick. The first one means "no colour": the app stays as it is. */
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

export interface BasePalette {
  /** Fill of the main buttons and of everything chosen; never the colour of text. */
  accent: string;
  page: string;
  card: string;
  ink: string;
  muted: string;
  line: string;
  /** Quiet surfaces: tracks of tabs, category tiles, placeholders. */
  soft: string;
  /** Frame of an input. */
  field: string;
  dark: boolean;
}

export const DARK_TEXT = '#111111';
const WHITE = '#ffffff';
/** Normal text, WCAG AA. */
const READABLE = 4.5;

function channels(hex: string) {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
}

/** `share` of `b` over `a`: 0 is `a`, 1 is `b`. */
export function mix(a: string, b: string, share: number) {
  const over = channels(b);
  const mixed = channels(a).map((value, i) => Math.round(value * (1 - share) + over[i]! * share));
  return '#' + mixed.map((value) => value.toString(16).padStart(2, '0')).join('');
}

export function luminance(hex: string) {
  const [r, g, b] = channels(hex).map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Text on a fill: white where it can be read, black otherwise. */
export function textOn(fill: string) {
  return contrast(fill, WHITE) >= READABLE ? WHITE : DARK_TEXT;
}

/** The same hue, moved towards white or black until it can be read on `surface`. */
export function readableOn(color: string, surface: string) {
  const target = luminance(surface) > 0.4 ? '#000000' : WHITE;
  let result = color;
  for (let share = 0.04; contrast(result, surface) < READABLE && share < 1; share += 0.04)
    result = mix(color, target, share);
  return result;
}

const isLight = (color: string) => luminance(color) > 0.5;

/** A light fill disappears on white, so it gets a one pixel darker frame. */
export function edgeOf(fill: string, dark: boolean) {
  return !dark && isLight(fill) ? mix(fill, '#000000', 0.22) : null;
}

/** The accent where it has to be a line, an icon or a word. */
export function accentText(palette: BasePalette) {
  return !palette.dark && isLight(palette.accent)
    ? palette.ink
    : readableOn(readableOn(palette.accent, palette.card), palette.soft);
}

const light = (accent: string): BasePalette => ({
  accent,
  page: mix('#f6f6f4', accent, 0.09),
  card: WHITE,
  ink: DARK_TEXT,
  muted: '#575757',
  line: mix('#e2e2e2', accent, 0.12),
  soft: mix('#f0f0ee', accent, 0.14),
  field: '#8a8a8a',
  dark: false,
});

export const BASE: Record<ThemeName, BasePalette> = {
  Classic: {
    accent: DARK_TEXT,
    page: '#f4f4f2',
    card: WHITE,
    ink: DARK_TEXT,
    muted: '#666666',
    line: '#e2e2e2',
    soft: '#ececec',
    field: '#8a8a8a',
    dark: false,
  },
  Matcha: light('#52674A'),
  Lagoon: light('#086965'),
  Midnight: {
    accent: '#f4f4f2',
    page: '#121212',
    card: '#1e1e1e',
    ink: '#f4f4f2',
    muted: '#a8a8a6',
    line: '#343434',
    soft: '#2c2c2c',
    field: '#7d7d7d',
    dark: true,
  },
  Graphite: {
    accent: '#D1F892',
    page: '#252629',
    card: '#313237',
    ink: '#f4f4f2',
    muted: '#b4b5b9',
    line: '#44464c',
    soft: '#3d3f45',
    field: '#8c8e95',
    dark: true,
  },
};

export function isTheme(value: unknown): value is ThemeName {
  return THEMES.includes(value as ThemeName);
}

/** A colour the salon really chose, or null: none, black and anything unreadable. */
export function brandOf(color: unknown): string | null {
  if (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color)) return null;
  const brand = color.toUpperCase();
  return brand === BRAND_COLORS[0] ? null : brand;
}

/** The client's own theme with the salon's colour on the buttons and a hint of it around. */
export function withBrand(base: BasePalette, brand: string): BasePalette {
  const accent = base.dark ? readableOn(brand, base.card) : brand;
  let share = base.dark ? 0.12 : 0.07;
  let soft = mix(base.soft, accent, share);
  // The grey words of the other tabs lie on this tint, so it stops before they fade.
  while (contrast(base.muted, soft) < READABLE && share > 0)
    soft = mix(base.soft, accent, (share = Math.max(0, share - 0.01)));
  return { ...base, accent, soft };
}
