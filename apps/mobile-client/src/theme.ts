import { createContext, useContext } from 'react';
import { StyleSheet } from 'react-native';
import {
  accentText,
  BASE,
  brandOf,
  edgeOf,
  mix,
  readableOn,
  textOn,
  withBrand,
  type BasePalette,
  type ThemeName,
} from './palette';

/** Every colour of the client app, by what it is for. */
const classic = {
  background: '#f4f4f2',
  card: '#ffffff',
  /** Text, icons and thin marks. A button or anything chosen is filled with `accent`. */
  ink: '#111111',
  /** Words and thin frames that never had a colour of their own. */
  plain: '#000000',
  muted: '#666666',
  line: '#e2e2e2',
  /** The frame of an input: at least 3:1 on white and on the page (owner 02.01.2027). */
  field: '#8a8a8a',
  /** Fill of main buttons, of the chosen day, time, chip and of switches. */
  accent: '#111111',
  /** Text and signs on `accent`. */
  onAccent: '#ffffff',
  /** Border of a filled control that has one; darker than the fill when the fill is light. */
  accentEdge: '#111111',
  /** The active tab of a segmented row, and its text. */
  segment: '#ffffff',
  onSegment: '#111111',
  /** The black cards (gift card, current order): a raised surface in the dark themes. */
  hero: '#111111',
  onHero: '#ffffff',
  heroMuted: '#bdbdbd',
  heroQuiet: '#a8a8a8',
  heroLine: '#444444',
  heroNote: '#bcbcbc',
  heroTrack: '#666666',
  placeholder: '#9a9a9a',
  soft: '#ececec',
  danger: '#b3261e',
  success: '#1e6b3a',
  successBorder: '#b9dcc4',
  successSurface: '#eef7f0',
  dangerBorder: '#efc6c2',
  dangerSurface: '#ffebea',
  warning: '#765000',
  warningSurface: '#fff3d4',
  /** The warning before an account is deleted. */
  warm: '#7a3e0a',
  warmSurface: '#fff7e5',
  warmBorder: '#f0cf86',
  open: '#1f7a45',
  mapPin: '#c72d43',
  /** The chosen pin; the map is light in every theme. */
  mapPinOn: '#111111',
  /** "You are here" on the map, which keeps its own light picture in every theme. */
  mapPlace: '#2F55D4',
  tabSurface: 'rgba(255,255,255,1)',
  tabActive: '#2F55D4',
  tabInactive: '#6b6b6b',
  shadow: '#000000',
  /** On a photo or another fill that is dark in every theme. */
  white: '#ffffff',
  /** Silver level badge: a light label in every theme. */
  silver: '#e2e2e2',
  silverBorder: '#bcbcbc',
  silverText: '#222222',
  /** A word on a grey label. */
  chipInk: '#222222',
  silverEdge: '#d6d6d6',
  silverHighlight: '#f8f8f8',
  categorySurface: '#e9e9e6',
  salonPlaceholder: '#e4e3df',
  salonPlaceholderText: '#54534e',
  catalogHeader: '#465866',
  inStock: '#21633e',
  productSurface: '#fff',
  /** Under product photos, which are mostly cut out on white. */
  photoSurface: '#ffffff',
  productSurfaceDark: '#f2f2f1',
  dealSurface: '#e4f3cd',
  /** A quiet row inside a white card. */
  quiet: '#f1f1ef',
  quietLine: '#dddddd',
  /** The main button that waits for a choice. */
  disabledSurface: '#d9d9d6',
  segmentMuted: '#555555',
  tabHighlight: 'rgba(255,255,255,0.85)',
  mapOverlay: 'rgba(255,255,255,0.9)',
  favoriteSurface: 'rgba(255,255,255,0.75)',
  locationSurface: 'rgba(255,255,255,0.28)',
};

export type Palette = typeof classic & { dark: boolean; edge: string | null };

function tokens(base: BasePalette, brand = false): Palette {
  const onAccent = textOn(base.accent);
  const edge = edgeOf(base.accent, base.dark);
  const light: Palette = {
    ...classic,
    dark: base.dark,
    background: base.page,
    card: base.card,
    ink: base.ink,
    plain: base.ink,
    muted: base.muted,
    line: base.line,
    field: base.field,
    soft: base.soft,
    accent: base.accent,
    onAccent,
    edge,
    accentEdge: edge ?? base.accent,
    segment: brand ? base.accent : base.card,
    onSegment: brand ? onAccent : base.ink,
    tabActive: accentText(base),
    categorySurface: base.soft,
    salonPlaceholder: base.soft,
    salonPlaceholderText: base.muted,
    quiet: base.soft,
    quietLine: base.line,
    disabledSurface: base.line,
    segmentMuted: base.muted,
    chipInk: base.ink,
    danger: readableOn(classic.danger, base.soft),
    open: readableOn(classic.open, base.soft),
    tabInactive: base.muted,
  };
  if (!base.dark) return light;
  const tint = (color: string, share: number) => mix(base.card, color, share);
  const danger = '#ff968d';
  const success = '#7fd49b';
  const warning = '#f2c46d';
  const glass = (share: number) =>
    `rgba(${[1, 3, 5].map((at) => parseInt(base.card.slice(at, at + 2), 16)).join(',')},${share})`;
  return {
    ...light,
    segment: brand ? base.accent : mix(base.soft, base.ink, 0.16),
    hero: base.soft,
    onHero: base.ink,
    heroMuted: base.muted,
    heroQuiet: base.muted,
    heroLine: mix(base.soft, base.ink, 0.2),
    heroNote: base.muted,
    heroTrack: mix(base.soft, base.ink, 0.2),
    placeholder: base.muted,
    danger,
    dangerBorder: tint(danger, 0.4),
    dangerSurface: tint(danger, 0.14),
    success,
    successBorder: tint(success, 0.4),
    successSurface: tint(success, 0.14),
    warning,
    warningSurface: tint(warning, 0.14),
    warm: warning,
    warmSurface: tint(warning, 0.14),
    warmBorder: tint(warning, 0.4),
    open: success,
    inStock: success,
    dealSurface: tint(success, 0.2),
    photoSurface: classic.productSurfaceDark,
    tabSurface: base.card,
    tabHighlight: 'rgba(255,255,255,0.12)',
    mapOverlay: glass(0.9),
    favoriteSurface: glass(0.75),
    locationSurface: glass(0.28),
  };
}

const PALETTES: Record<ThemeName, Palette> = {
  // Exactly today's colours, including those that are not derived from the base.
  Classic: { ...classic, dark: false, edge: null },
  Matcha: tokens(BASE.Matcha),
  Lagoon: tokens(BASE.Lagoon),
  Midnight: tokens(BASE.Midnight),
  Graphite: tokens(BASE.Graphite),
};

const branded = new Map<string, Palette>();
/** The client's theme with a salon's colour; the plain theme when the salon has none. */
export function paletteOf(theme: ThemeName, brandColor?: unknown): Palette {
  const brand = brandOf(brandColor);
  const plain = PALETTES[theme];
  if (!brand) return plain;
  const key = theme + brand;
  let palette = branded.get(key);
  if (!palette) {
    const base = withBrand(BASE[theme], brand);
    const full = tokens(base, true);
    // Only what the accent paints changes; everything else stays the client's own theme.
    const { accent, onAccent, edge, accentEdge, segment, onSegment, soft } = full;
    palette = { ...plain, accent, onAccent, edge, accentEdge, segment, onSegment, soft };
    branded.set(key, palette);
  }
  return palette;
}

let currentTheme: ThemeName = 'Classic';
let current: Palette = PALETTES.Classic;

export function getTheme() {
  return currentTheme;
}

/** Call before React renders the new theme (see App). Nothing re-renders by itself. */
export function setTheme(theme: ThemeName) {
  currentTheme = theme;
  current = PALETTES[theme];
}

/**
 * The colours of the current theme. Each read asks again, so read them while rendering or
 * inside `themedStyles`; a constant at the top of a file would keep the first theme for ever.
 */
export const colors = Object.defineProperties(
  {} as Palette,
  Object.fromEntries(
    (Object.keys(PALETTES.Classic) as (keyof Palette)[]).map((key) => [
      key,
      { enumerable: true, get: () => current[key] },
    ]),
  ),
) as Readonly<Palette>;

/** Background of a filled control without a border of its own: a light fill gets one. */
export const accentFill = () => ({
  backgroundColor: colors.accent,
  ...(colors.edge && { borderWidth: 1, borderColor: colors.edge }),
});

/** A switch the system painted until now: Classic leaves it alone. */
export const switchPaint = (palette: Readonly<Palette>, on: boolean): object =>
  palette.accent === classic.accent
    ? {}
    : {
        trackColor: { true: palette.accent, false: palette.placeholder },
        thumbColor: on ? palette.onAccent : palette.card,
        // React Native for Web has its own name for the same thing.
        activeThumbColor: palette.onAccent,
      };

type Sheet = (palette: Palette) => object;
const sheets = new WeakMap<object, Sheet>();

/** StyleSheet.create for colours that change: one sheet for each theme, made on first use. */
export function themedStyles<S extends Parameters<typeof StyleSheet.create>[0]>(
  make: () => S & Parameters<typeof StyleSheet.create>[0],
): Readonly<S> {
  const made = new WeakMap<Palette, Readonly<S>>();
  const sheet = (palette: Palette) => {
    let styles = made.get(palette);
    if (!styles) {
      const before = current;
      current = palette;
      try {
        styles = StyleSheet.create(make()) as Readonly<S>;
      } finally {
        current = before;
      }
      made.set(palette, styles);
    }
    return styles;
  };
  const styles = {} as Readonly<S>;
  for (const key of Object.keys(sheet(current)) as (keyof S & string)[])
    Object.defineProperty(styles, key, { enumerable: true, get: () => sheet(current)[key] });
  sheets.set(styles, sheet);
  return styles;
}

/** Re-renders a memoised component when the theme changes. */
export const ThemeContext = createContext<ThemeName>('Classic');
export const useTheme = () => useContext(ThemeContext);

/**
 * The colour of the salon whose page or booking is open. It reaches only the screens inside
 * its provider: the tabs stay mounted behind them and keep the client's own theme.
 */
export const BrandContext = createContext<string | null>(null);

/** Colours for a piece that can stand on a salon's page: with the salon's accent there. */
export function useColors(): Readonly<Palette> {
  const theme = useTheme();
  const brand = useContext(BrandContext);
  return brand ? paletteOf(theme, brand) : colors;
}

/**
 * The same for a sheet made by `themedStyles`. The screen that holds the provider is above it,
 * so it names the salon's colour itself.
 */
export function useBranded<S extends object>(styles: S, own?: string | null): S {
  const theme = useTheme();
  const around = useContext(BrandContext);
  const brand = own ?? around;
  const sheet = brand ? sheets.get(styles) : undefined;
  return sheet ? (sheet(paletteOf(theme, brand)) as S) : styles;
}
