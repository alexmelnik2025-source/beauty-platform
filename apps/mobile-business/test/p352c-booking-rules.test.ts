import { expect, it } from 'vitest';
import { deadlineExample, horizonExample, leadExample, typedMinutes } from '../src/bookingRules';
import { DICTIONARIES } from '../src/i18n';

const rules = DICTIONARIES.en.settings.rules;

it.each([
  ['minute', 10080],
  ['hour', 168],
] as const)('enforces the inclusive week limit in %s units', (unit, limit) => {
  expect(typedMinutes(String(limit), unit)).toBe(10080);
  expect(typedMinutes(String(limit + 1), unit)).toBeNull();
});

it.each([
  [899, '00:01'],
  [900, '00:00'],
  [901, '23:59 the day before'],
  [2340, '00:00 the day before'],
  [2341, '23:59, 2 days before'],
  [10080, '15:00, 7 days before'],
] as const)('gives both cutoffs for a notice of %i minutes', (minutes, time) => {
  expect(leadExample(minutes, rules, 'en')).toBe(rules.leadExample.replace('{time}', time));
  expect(deadlineExample(minutes, rules, 'en')).toBe(rules.deadlineExample.replace('{time}', time));
});

it('counts calendar days across leap day at both horizon limits', () => {
  const words = DICTIONARIES.pl.settings.rules;
  expect(horizonExample(1, '2028-02-28', words, 'pl')).toContain('29 lutego');
  expect(horizonExample(365, '2028-02-28', words, 'pl')).toContain('27 lutego 2029');
});
