import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { calendarVisit } from '../src/calendarVisit';
import { wishLines, MOOD_ICON, DRINK_ICON } from '../src/wishes';

describe.each(LOCALES)('I043 wishes in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const visit = {
    status: 'confirmed' as const,
    start: '2026-12-31T08:00:00Z',
    end: '2026-12-31T09:00:00Z',
    paidAt: null,
    awaitingApproval: false,
  };
  it.each(['coffee', 'tea', 'water', 'none'] as const)('translates %s on both screens', (drink) => {
    for (const code of [drink, drink.toUpperCase()]) {
      const wishes = JSON.parse(JSON.stringify({ drink: code, mood: null, note: null }));
      expect(wishLines(wishes, t.visit)).toEqual([DRINK_ICON[drink] + ' ' + t.visit.drink[drink]]);
      expect(calendarVisit({ ...visit, wishes }, t).hint).toBe(t.visit.drink[drink]);
    }
  });
  it.each(['chat', 'quiet', 'relax'] as const)('translates %s without changing notes', (mood) => {
    for (const code of [mood, mood.toUpperCase()]) {
      const wishes = JSON.parse(JSON.stringify({ mood: code, drink: null, note: 'WATER' }));
      expect(wishLines(wishes, t.visit)).toEqual([
        MOOD_ICON[mood] + ' ' + t.visit.mood[mood],
        '✍️ WATER',
      ]);
    }
  });
  it('keeps the salon menu name', () => {
    const wishes = { drink: 'water' as const, drinkName: 'WATER PLUS', mood: null, note: null };
    expect(calendarVisit({ ...visit, wishes }, t).hint).toBe('WATER PLUS');
    expect(wishLines(wishes, t.visit)).toEqual([]);
  });
});
