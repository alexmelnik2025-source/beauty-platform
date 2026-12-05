import { expect, it } from 'vitest';
import { guardFieldProblems, guardForm, guardRulesToSave } from '../src/guard';
import { DICTIONARIES } from '../src/i18n';

const settings = {
  enabled: true,
  maxChanges: 3,
  windowHours: 36,
  lateCancelMinutes: 120,
  maxNoShows: 2,
  action: 'approval' as const,
  version: 7,
};

it.each([
  ['changes', 50],
  ['windowDays', 365],
  ['lateMinutes', 10080],
  ['noShows', 20],
] as const)('rejects empty, zero and excessive values at %s', (field, max) => {
  for (const value of ['', '0', String(max + 1)]) {
    expect(guardRulesToSave(settings, { ...guardForm(settings), [field]: value })).toEqual({
      ok: false,
      problem: field,
    });
  }
  for (const value of ['1', String(max)]) {
    expect(guardRulesToSave(settings, { ...guardForm(settings), [field]: value }).ok).toBe(true);
  }
  for (const t of Object.values(DICTIONARIES)) expect(t.guard.problem[field].trim()).not.toBe('');
});

it('links each reported server field to its input once', () => {
  const paths = [
    'maxChanges',
    'unknown',
    'windowHours',
    'lateCancelMinutes',
    'maxChanges',
    'maxNoShows',
  ];
  expect(guardFieldProblems(paths.map((path) => ({ path })))).toEqual([
    'changes',
    'windowDays',
    'lateMinutes',
    'noShows',
  ]);
});
