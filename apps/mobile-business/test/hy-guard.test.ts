import { describe, expect, it } from 'vitest';
import type { CancellationGuard } from '../src/api';
import { guardForm, guardRulesToSave } from '../src/guard';

const settings: CancellationGuard = {
  enabled: true,
  windowHours: 36,
  maxChanges: 3,
  lateCancelMinutes: 120,
  maxNoShows: 2,
  action: 'approval',
  version: 2,
};

describe('cancellation guard time limits', () => {
  it.each([1, 23, 36, 8759, 8760])(
    'preserves %i hours when switching to prepayment',
    (windowHours) => {
      const saved = { ...settings, windowHours };
      expect(guardRulesToSave(saved, { ...guardForm(saved), action: 'prepay' })).toEqual({
        ok: true,
        save: { ...saved, action: 'prepay' },
      });
    },
  );

  it.each([
    ['1', 24],
    ['365', 8760],
  ] as const)('converts an edited period of %s days to hours', (windowDays, windowHours) => {
    expect(guardRulesToSave(settings, { ...guardForm(settings), windowDays })).toEqual({
      ok: true,
      save: { ...settings, windowHours },
    });
  });

  it.each(['0', '366', '1.5', '101%'])('rejects %j in the day field', (windowDays) => {
    expect(guardRulesToSave(settings, { ...guardForm(settings), windowDays })).toEqual({
      ok: false,
      problem: 'windowDays',
    });
  });

  it.each(['0', '10081'])('rejects a late cancellation cutoff of %s minutes', (lateMinutes) => {
    expect(guardRulesToSave(settings, { ...guardForm(settings), lateMinutes })).toEqual({
      ok: false,
      problem: 'lateMinutes',
    });
  });
});
