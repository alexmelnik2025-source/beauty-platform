import { describe, expect, it } from 'vitest';
import type { LoyaltyBonusRules } from '../src/api';
import { bonusRows, bonusToSave } from '../src/bonusRules';

const weekly = {
  id: 'r1',
  name: 'Weekly',
  staff: [{ id: 's1', displayName: 'Alex' }],
  weekdays: [5],
  multiplier: 10,
  extraPoints: 0,
  withinDays: 7,
};

const annual = {
  ...weekly,
  id: 'r2',
  name: 'Annual',
  multiplier: 1,
  extraPoints: 100_000,
  withinDays: 365,
};

describe('reopening salon bonus rules', () => {
  it('keeps both return windows and their distinct awards for the same specialist and day', () => {
    const rows = bonusRows({ rules: [weekly, annual] });
    expect(bonusToSave(rows)).toEqual({
      ok: true,
      save: {
        rules: [
          {
            name: 'Weekly',
            staffIds: ['s1'],
            weekdays: [5],
            multiplier: 10,
            extraPoints: 0,
            withinDays: 7,
          },
          {
            name: 'Annual',
            staffIds: ['s1'],
            weekdays: [5],
            multiplier: 1,
            extraPoints: 100_000,
            withinDays: 365,
          },
        ],
      },
    });
  });

  it.each([
    { multiplier: 0, problem: 'multiplier' },
    { withinDays: 0, problem: 'within' },
    { multiplier: Number.MAX_SAFE_INTEGER, problem: 'multiplier' },
    { extraPoints: Number.MAX_SAFE_INTEGER, problem: 'extra' },
    { withinDays: Number.MAX_SAFE_INTEGER, problem: 'within' },
  ])('rejects $problem outside its range in a loaded rule', ({ problem, ...fields }) => {
    const rows = bonusRows({ rules: [weekly, { ...annual, ...fields }] });
    expect(bonusToSave(rows)).toEqual({ ok: false, problem, row: 1 });
  });

  it('does not forward an unknown rule type or use it to change explicit awards', () => {
    const future = { ...weekly, type: 'cashback', percent: 15 };
    expect(bonusToSave(bonusRows({ rules: [future] }))).toEqual({
      ok: true,
      save: {
        rules: [
          {
            name: 'Weekly',
            staffIds: ['s1'],
            weekdays: [5],
            multiplier: 10,
            extraPoints: 0,
            withinDays: 7,
          },
        ],
      },
    });
  });

  it.each([
    { id: 'r3', name: 'Future', staff: [], weekdays: [], type: 'cashback', percent: 15 },
    { ...weekly, extraPoints: undefined },
    { ...weekly, multiplier: undefined },
    { ...weekly, staff: [...weekly.staff, { displayName: 'Sam' }] },
  ])('blocks list replacement and preserves the next rule for damaged entry %#', (entry) => {
    const rows = bonusRows({ rules: [weekly, entry, annual] } as unknown as LoyaltyBonusRules);
    expect(rows[2]).toMatchObject({ name: 'Annual', extraPoints: '100000', withinDays: '365' });
    expect(bonusToSave(rows)).toEqual({ ok: false, problem: 'name', row: 1 });
  });
});
