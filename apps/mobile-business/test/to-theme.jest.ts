import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { colors, getTheme, loadThemes, PALETTES, setTheme } from '../src/colors';
import { BASE, THEMES } from '../src/palette';

const files = [
  'src/TabBarLens.tsx',
  'src/calendarVisit.ts',
  'src/CalendarNowLine.tsx',
  'src/screens/PaymentMethodPicker.tsx',
  'src/screens/WaitlistSection.tsx',
  'src/screens/visitPrimaryAction.ts',
  'src/screens/BonusRulesSection.tsx',
  'src/screens/GuardScreen.tsx',
  'src/screens/DayScreen.tsx',
  'src/screens/NewVisitScreen.tsx',
  'src/screens/LoyaltyControls.tsx',
  'src/screens/ClientContactsFields.tsx',
  'src/screens/CalendarHeader.tsx',
  'src/screens/VisitScreen.tsx',
  'src/screens/TeamScreen.tsx',
  'src/screens/TiersSection.tsx',
  'src/screens/SalonScreen.tsx',
  'src/screens/TillCloseSection.tsx',
  'src/screens/DayReport.tsx',
  'src/screens/DayReportScreens.tsx',
  'src/screens/BusinessMenu.tsx',
  'src/screens/HappyHoursScreen.tsx',
  'src/screens/StaffProfileSection.tsx',
  'src/screens/LoadGrid.tsx',
  'src/screens/ClientBonusSection.tsx',
  'src/screens/BookingLinkScreen.tsx',
  'src/screens/VisitCouponsSection.tsx',
  'src/screens/ReviewsScreen.tsx',
  'src/screens/ProfileScreen.tsx',
];
it.each(files)('%s uses theme colors', (file) => {
  expect(readFileSync(file, 'utf8')).not.toMatch(/['"`]#([a-f\d]{3,8})['"`]/i);
});

function luminance(hex: string) {
  function channel(start: number) {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
function contrast(text: string, background: string) {
  const a = luminance(text),
    b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe.each(THEMES)('%s', (theme) => {
  const c = PALETTES[theme];
  it.each([
    ['paid', c.paidText, c.visitPaid],
    ['waiting', c.waitingText, c.visitWaiting],
    ['cancelled', c.cancelledText, c.visitCancelled],
    ['current', c.onVisitInk, c.visitInk],
    ['confirmed', c.visitInk, c.visitCard],
    ['paid visit', c.ink, c.visitPaid],
    ['waiting visit', c.ink, c.visitWaiting],
    ['paid details', c.muted, c.visitPaid],
    ['waiting details', c.muted, c.visitWaiting],
    ['Zablokowane', c.ink, c.blocked],
    ['current time', c.now, c.card],
    ['chip', c.ink, c.soft],
    ['quiet text', c.muted, c.soft],
    ['quiet text on the page', c.muted, c.background],
    ['hint', c.placeholder, c.card],
    ['text without a colour', c.text, c.card],
    ['text without a colour on the page', c.text, c.background],
    ['button, selected chip and highest tier', c.onAccent, c.accent],
    ['the day summary', c.onAccent, c.summary],
    ['the + button', c.onAccent, c.addVisit],
    ['counter on a report colour', c.onChart, c.chart],
    ['active tab', c.tabActive, c.card],
    ['other tabs', c.tabInactive, c.card],
    ['bronze', c.ink, c.tierBronze],
    ['silver', c.ink, c.tierSilver],
    ['gold', c.ink, c.tierGold],
    ['error', c.danger, c.card],
    ['error on the page', c.danger, c.background],
    ['error tag', c.danger, c.visitCancelled],
    ['success', c.success, c.background],
    ['success on card', c.success, c.card],
    ['paid sum', c.successText, c.successSurface],
    ['notice', c.ink, c.noticeSurface],
    ['own details', c.ink, c.marked],
    ['code', c.qrInk, c.qrPaper],
  ])('%s text meets AA', (_, text, bg) => {
    expect(contrast(text, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it('tells a visit’s states apart whatever the accent is', () => {
    const marks = [c.paidBorder, c.waitingBorder, c.visitInk];
    expect(new Set(marks).size).toBe(3);
    for (const mark of marks) {
      // The neutral mark is the colour of text; only a coloured accent could be mixed up with it.
      if (!['Classic', 'Midnight'].includes(theme)) expect(mark).not.toBe(c.accent);
      expect(contrast(mark, c.card)).toBeGreaterThanOrEqual(3);
    }
    if (!c.dark)
      for (const key of ['paidBorder', 'waitingBorder', 'visitInk', 'visitPaid', 'danger'] as const)
        expect(c[key]).toBe(PALETTES.Classic[key]);
  });

  it('is what the app reads once it is chosen', () => {
    setTheme(theme);
    expect(getTheme()).toBe(theme);
    expect({ ...colors, dark: colors.dark }).toEqual(c);
    expect(c.accent).toBe(BASE[theme].accent);
    setTheme('Classic');
  });
});

it('keeps Classic exactly as the app was before the themes', () => {
  expect(PALETTES.Classic).toMatchObject({
    background: '#f4f4f2',
    card: '#ffffff',
    ink: '#111111',
    accent: '#111111',
    onAccent: '#ffffff',
    muted: '#666666',
    line: '#e2e2e2',
    placeholder: '#696969',
    soft: '#ececec',
    summary: '#191919',
    addVisit: '#000000',
    text: '#000000',
    tabActive: '#2F55D4',
    chart: '#2F55D4',
    danger: '#b3261e',
    success: '#2e7d32',
    dark: false,
  });
});

it.each(Object.entries(loadThemes))('%s load grid meets AA', (_, t) => {
  expect(contrast(t.onToday, t.today)).toBeGreaterThanOrEqual(4.5);
  // The busier, the further from the card: no two neighbours look the same.
  const steps = [t.empty, t.low, t.medium, t.high, t.full];
  for (const [i, next] of steps.slice(1).entries())
    expect(contrast(next, steps[i]!)).toBeGreaterThanOrEqual(1.1);
  for (const bg of [t.low, t.medium, t.high])
    expect(contrast(t.ink, bg)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t.onFull, t.full)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t.ink, t.empty)).toBeGreaterThanOrEqual(4.5);
  for (const bg of [t.card, t.background]) {
    for (const text of [t.ink, t.muted, t.danger])
      expect(contrast(text, bg)).toBeGreaterThanOrEqual(4.5);
  }
});
