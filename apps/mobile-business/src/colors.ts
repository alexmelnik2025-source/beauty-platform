/** Shared colours of the business app. */
export const colors = {
  /**
   * Task 190: strict black and white (GESTALT): light grey page, white cards, black text and
   * buttons, thin grey lines; no beige or brown. `accent` is the salon's accent colour (black
   * for now); `placeholder` and `soft` are the greys of hints and quiet backgrounds.
   */
  background: '#f4f4f2',
  card: '#ffffff',
  ink: '#111111',
  muted: '#666666',
  line: '#e2e2e2',
  accent: '#111111',
  placeholder: '#696969',
  soft: '#ececec',
  danger: '#b3261e',
  now: '#cf3f32',
  visitCard: '#fff',
  tabInactive: '#6b6b6b',
  tabActive: '#2F55D4',
  black: '#000',
  overlay: 'rgba(0,0,0,0.35)',
  visitPaid: '#ecebe7',
  visitWaiting: '#fff0df',
  visitInk: '#191919',
  paidBorder: '#88867e',
  waitingBorder: '#c47630',
  paidText: '#47463f',
  waitingText: '#743c0c',
  visitCancelled: '#f6dcd9',
  cancelledText: '#762e28',
  cancelledBorder: '#ac6e69',
  success: '#2e7d32',
  successSoft: '#edf7ee',
  /** The salon's own details inside a ready text. */
  marked: '#e6ecfb',
  loyaltyPanel: '#f6f5f3',
  loyaltyBorder: '#bfbcb7',
  tierBronze: '#eeeae6',
  tierSilver: '#e4e6ea',
  tierGold: '#f5e3b1',
  tabSurface: 'rgba(255,255,255,1)',
  tabLens: 'rgba(120,120,120,0.14)',
  tabHighlight: 'rgba(255,255,255,0.85)',
};

export const loadThemes = {
  light: {
    background: colors.background,
    card: colors.card,
    ink: colors.ink,
    muted: colors.muted,
    danger: colors.danger,
    empty: '#f1f1ef',
    low: '#dde4fa',
    medium: '#aebff2',
    high: '#7d97e8',
    full: colors.tabActive,
    onFull: colors.card,
  },
};
