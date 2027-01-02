import {
  accentText,
  BASE,
  contrast,
  DARK_TEXT,
  mix,
  readableOn,
  textOn,
  type BasePalette,
  type ThemeName,
} from './palette';

/** Every colour of the business app, by what it is for. */
const classic = {
  background: '#f4f4f2',
  card: '#ffffff',
  /** Text, icons and thin marks. A button or anything chosen is filled with `accent`. */
  ink: '#111111',
  /** Text that never had a colour of its own: the phone's black. */
  text: '#000000',
  muted: '#666666',
  line: '#e2e2e2',
  /** Fill of main buttons, of the chosen day, time, chip and of switches. */
  accent: '#111111',
  /** Text and signs on `accent`, on `summary` and on `addVisit`. */
  onAccent: '#ffffff',
  /** Two more fills of the calendar that follow the accent: the day's totals and the + button. */
  summary: '#191919',
  addVisit: '#000000',
  /** The knob of a switch that is off. */
  knob: '#ffffff',
  placeholder: '#696969',
  soft: '#ececec',
  danger: '#b3261e',
  /** The line of the current time. */
  now: '#cf3f32',
  tabInactive: '#6b6b6b',
  tabActive: '#2F55D4',
  tabSurface: 'rgba(255,255,255,1)',
  tabLens: 'rgba(120,120,120,0.14)',
  tabHighlight: 'rgba(255,255,255,0.85)',
  /** Bars of the reports, the dot of an unread notice. */
  chart: '#2F55D4',
  onChart: '#ffffff',
  black: '#000000',
  /** A code is scanned: always dark on white. */
  qrInk: '#000000',
  qrPaper: '#ffffff',
  overlay: 'rgba(0,0,0,0.35)',
  /** The state of a visit. It has the same meaning in every theme and never takes the accent. */
  visitCard: '#ffffff',
  visitInk: '#191919',
  onVisitInk: '#ffffff',
  visitPaid: '#ecebe7',
  paidBorder: '#88867e',
  paidText: '#47463f',
  visitWaiting: '#fff0df',
  waitingBorder: '#c47630',
  waitingText: '#743c0c',
  visitCancelled: '#f6dcd9',
  cancelledText: '#762e28',
  cancelledBorder: '#ac6e69',
  /** Blocked time and the lines of the calendar. */
  blocked: '#ecebe7',
  blockedBorder: '#d9d8d2',
  gridHour: '#d5d4ce',
  gridQuarter: '#eeede9',
  success: '#2e7d32',
  successSoft: '#edf7ee',
  successBorder: '#bcdcc7',
  successSurface: '#e7f3e8',
  successText: '#1f5e24',
  noticeSurface: '#fff8e6',
  noticeBorder: '#efcf86',
  /** The salon's own details inside a ready text. */
  marked: '#e6ecfb',
  loyaltyPanel: '#f6f5f3',
  loyaltyBorder: '#bfbcb7',
  tierBronze: '#eeeae6',
  tierSilver: '#e4e6ea',
  tierGold: '#f5e3b1',
  /** The handle of a sheet, the ring of an empty choice, the lid of the drawn parcel. */
  grip: '#cccccc',
  ring: '#bbbbbb',
  parcel: '#b9b9b6',
};

export type Palette = typeof classic & { dark: boolean };

function tokens(base: BasePalette): Palette {
  const onAccent = textOn(base.accent);
  const mark = accentText(base);
  const light: Palette = {
    ...classic,
    dark: base.dark,
    background: base.page,
    card: base.card,
    ink: base.ink,
    text: base.ink,
    muted: base.muted,
    line: base.line,
    accent: base.accent,
    onAccent,
    summary: base.accent,
    addVisit: base.accent,
    placeholder: base.muted,
    soft: base.soft,
    tabActive: mark,
    tabInactive: base.muted,
    chart: mark,
    onChart: textOn(mark),
    visitCard: base.card,
    blocked: base.soft,
    blockedBorder: base.line,
    gridHour: mix(base.line, base.ink, 0.08),
    gridQuarter: mix(base.card, base.line, 0.6),
    success: readableOn(classic.success, base.page),
    loyaltyPanel: base.page,
    grip: base.line,
  };
  if (!base.dark) return light;
  const tint = (color: string, share: number) => mix(base.card, color, share);
  const success = '#7fd49b';
  const danger = '#ff8a80';
  /** The surface of a state: as much of its colour as the quietest text on it allows. */
  const state = (color: string, share: number, quiet = base.muted) => {
    let part = share;
    while (contrast(quiet, tint(color, part)) < 4.5) part -= 0.01;
    return tint(color, part);
  };
  return {
    ...light,
    knob: base.muted,
    danger,
    now: danger,
    tabSurface: base.card,
    tabLens: 'rgba(255,255,255,0.1)',
    tabHighlight: 'rgba(255,255,255,0.12)',
    overlay: 'rgba(0,0,0,0.6)',
    visitInk: base.ink,
    onVisitInk: DARK_TEXT,
    visitPaid: state('#a9a69a', 0.2),
    paidBorder: '#a9a69a',
    paidText: '#dad8d0',
    visitWaiting: state('#e0924a', 0.22),
    waitingBorder: '#e0924a',
    waitingText: '#f5c594',
    visitCancelled: state('#e07a72', 0.22, danger),
    cancelledText: '#f5b9b4',
    cancelledBorder: '#c98680',
    gridHour: mix(base.line, base.ink, 0.1),
    gridQuarter: mix(base.card, base.line, 0.5),
    success,
    successSoft: tint(success, 0.14),
    successBorder: tint(success, 0.4),
    successSurface: tint(success, 0.14),
    successText: success,
    noticeSurface: tint('#f2c46d', 0.14),
    noticeBorder: tint('#f2c46d', 0.4),
    marked: tint('#7d9bff', 0.25),
    loyaltyBorder: base.field,
    tierBronze: tint('#c08a5e', 0.3),
    tierSilver: tint('#b9c2d0', 0.3),
    tierGold: tint('#e0bc4f', 0.35),
    grip: base.field,
    ring: base.field,
    parcel: base.field,
  };
}

export const PALETTES: Record<ThemeName, Palette> = {
  // Exactly today's colours, including those that are not derived from the base.
  Classic: { ...classic, dark: false },
  Matcha: tokens(BASE.Matcha),
  Lagoon: tokens(BASE.Lagoon),
  Midnight: tokens(BASE.Midnight),
  Graphite: tokens(BASE.Graphite),
};

/** The shades of the load map: numbers stay readable on all of them. */
function loadShades(p: Palette) {
  let most = 0.56;
  while (contrast(p.ink, mix(p.card, p.accent, most)) < 4.5) most -= 0.02;
  const shade = (part: number) => mix(p.card, p.accent, most * part);
  return {
    background: p.background,
    card: p.card,
    ink: p.ink,
    muted: p.muted,
    danger: p.danger,
    empty: p.dark ? p.background : mix(p.card, p.background, 0.6),
    low: shade(0.36),
    medium: shade(0.68),
    high: shade(1),
    full: p.accent,
    onFull: p.onAccent,
    today: p.accent,
    onToday: p.onAccent,
  };
}

export const loadThemes = {
  light: {
    ...loadShades(PALETTES.Classic),
    empty: '#f1f1ef',
    low: '#dde4fa',
    medium: '#aebff2',
    high: '#7d97e8',
    full: classic.tabActive,
    onFull: classic.card,
  },
  Matcha: loadShades(PALETTES.Matcha),
  Lagoon: loadShades(PALETTES.Lagoon),
  Midnight: loadShades(PALETTES.Midnight),
  Graphite: loadShades(PALETTES.Graphite),
};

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

export function loadTheme() {
  return loadThemes[currentTheme === 'Classic' ? 'light' : currentTheme];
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
