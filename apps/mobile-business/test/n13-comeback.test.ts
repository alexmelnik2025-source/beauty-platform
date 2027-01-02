import { describe, expect, it } from 'vitest';
import type { Location } from '../src/api';
import { comebackChanges, comebackForm } from '../src/comeback';
import { comebackWords } from '../src/comebackWords';

const salon = (extra: Partial<Location> = {}) => extra as Location;

describe('N13 "Pora wrócić": what the sheet sends', () => {
  it('starts with the salon’s settings, or what a salon that never chose is offered', () => {
    expect(comebackForm(salon())).toEqual({
      on: false,
      habit: true,
      fixed: true,
      days: '35',
      from: 10,
      to: 19,
    });
    expect(
      comebackForm(salon({ comebackEnabled: true, comebackHabit: false, comebackDays: 0 })),
    ).toMatchObject({ on: true, habit: false, fixed: false, days: '35' });
  });

  it('only what changed', () => {
    const form = { ...comebackForm(salon()), on: true };
    expect(comebackChanges(salon(), form)).toEqual({ changes: { comebackEnabled: true } });
    expect(
      comebackChanges(salon({ comebackEnabled: true }), { ...form, fixed: false, from: 9, to: 20 }),
    ).toEqual({ changes: { comebackDays: 0, marketingFromHour: 9, marketingToHour: 20 } });
    expect(comebackChanges(salon({ comebackEnabled: true }), { ...form, on: false })).toEqual({
      changes: { comebackEnabled: false },
    });
    expect(comebackChanges(salon(), { ...form, on: false, days: 'x' })).toEqual({ changes: {} });
  });

  it('asks for a moment and for 7 to 365 days', () => {
    const form = { ...comebackForm(salon()), on: true };
    expect(comebackChanges(salon(), { ...form, habit: false, fixed: false })).toEqual({
      problem: 'choose',
    });
    for (const days of ['', '6', '366', '3.5', 'x'])
      expect(comebackChanges(salon(), { ...form, days })).toEqual({ problem: 'days' });
    expect(comebackChanges(salon(), { ...form, days: '', fixed: false })).toEqual({
      changes: { comebackEnabled: true, comebackDays: 0 },
    });
  });

  it('has every word in every language', () => {
    const keys = Object.keys(comebackWords.pl);
    for (const [locale, words] of Object.entries(comebackWords)) {
      expect(Object.keys(words), locale).toEqual(keys);
      expect(Object.values(words).every(Boolean), locale).toBe(true);
      expect(words.replaces, locale).toContain('{title}');
    }
  });
});
