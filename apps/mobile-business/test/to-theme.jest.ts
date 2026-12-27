import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { colors as c, loadThemes } from '../src/colors';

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

it.each([
  ['paid', c.paidText, c.visitPaid],
  ['waiting', c.waitingText, c.visitWaiting],
  ['cancelled', c.cancelledText, c.visitCancelled],
  ['current', c.card, c.visitInk],
  ['confirmed', c.visitInk, c.card],
  ['paid details', c.muted, c.visitPaid],
  ['waiting details', c.muted, c.visitWaiting],
  // CalendarGrid uses the same neutral background for blocked time and paid visits.
  ['Zablokowane', c.ink, c.visitPaid],
  ['current time', c.now, c.card],
  ['chip', c.ink, c.soft],
  ['selected chip and highest tier', c.card, c.ink],
  ['bronze', c.ink, c.tierBronze],
  ['silver', c.ink, c.tierSilver],
  ['gold', c.ink, c.tierGold],
  ['success', c.success, c.background],
  ['success on card', c.success, c.card],
])('%s text meets AA', (_, text, bg) => {
  expect(contrast(text, bg)).toBeGreaterThanOrEqual(4.5);
});

it.each(Object.entries(loadThemes))('%s load grid meets AA', (_, t) => {
  for (const bg of [t.low, t.medium, t.high])
    expect(contrast(t.ink, bg)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t.onFull, t.full)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t.ink, t.empty)).toBeGreaterThanOrEqual(4.5);
  for (const bg of [t.card, t.background]) {
    for (const text of [t.ink, t.muted, t.danger])
      expect(contrast(text, bg)).toBeGreaterThanOrEqual(4.5);
  }
});
