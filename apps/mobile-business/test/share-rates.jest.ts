import { expect, it } from '@jest/globals';
import { currentRule, forPeople, ruleNotes, sameRule } from '../src/commissions';
import { LOCALES } from '../src/i18n';
import type { RateRule, TeamRatesData } from '../src/rateStepsApi';
import { rateStepWords } from '../src/screens/rateStepWords';

const plan = (wholeMonth: boolean, last = 50) => ({
  ratePlan: {
    wholeMonth,
    steps: [
      { fromGrosze: 0, percent: 45 },
      { fromGrosze: 1300000, percent: 47 },
      { fromGrosze: 1600000, percent: last },
    ],
  },
});
const person = (
  displayName: string,
  commissionPercent: number | null,
  more: Partial<TeamRatesData['staff'][number]> = {},
) => ({
  staffId: displayName,
  displayName,
  active: true,
  commissionPercent,
  productCommissionPercent: 0,
  ...more,
});
const notes = (rule: RateRule, ...people: TeamRatesData['staff']) =>
  ruleNotes(people, rule, 'ru', rateStepWords.ru, (grosze) => grosze / 100 + ' zł');

it('says what each chosen specialist had and will have', () => {
  expect(
    notes(
      plan(true),
      person('Alexandr', 45),
      person('Ilya', null),
      person('Nazar', null),
      person('Oleg', 45, plan(true)),
    ),
  ).toEqual([
    'Alexandr: было 45%, станет 45–50%',
    'Ilya, Nazar: процент ещё не задан',
    'Oleg: уже стоит этот процент',
  ]);
  expect(notes({ commissionPercent: 42.5 }, person('Oleg', 45, plan(false)))).toEqual([
    'Oleg: было 45–50%, станет 42,5%',
  ]);
  // A product percent is never unset, only zero.
  expect(
    notes(
      { productCommissionPercent: 10 },
      person('Ilya', null),
      person('Oleg', 45, { productCommissionPercent: 10 }),
    ),
  ).toEqual(['Ilya: было 0%, станет 10%', 'Oleg: уже стоит этот процент']);
});

it('spells the steps out when the same range hides another rule', () => {
  expect(notes(plan(true), person('Oleg', 45, plan(false)))).toEqual([
    'Oleg: было 45%, от 13000 zł 47%, от 16000 zł 50% (сверх порога), ' +
      'станет 45%, от 13000 zł 47%, от 16000 zł 50% (на всю выручку)',
  ]);
});

it('compares rules of one kind only, with every step', () => {
  const oleg = person('Oleg', 45, plan(true));
  expect(currentRule(oleg, true)).toEqual(plan(true));
  expect(currentRule(oleg, false)).toEqual({ productCommissionPercent: 0 });
  expect(sameRule(plan(true), plan(true))).toBe(true);
  expect(sameRule(plan(true), plan(false))).toBe(false);
  expect(sameRule(plan(true), plan(true, 51))).toBe(false);
  expect(sameRule(plan(true), { commissionPercent: 45 })).toBe(false);
  expect(sameRule({ commissionPercent: 45 }, plan(true))).toBe(false);
  expect(sameRule({ commissionPercent: null }, { commissionPercent: 0 })).toBe(false);
  expect(sameRule({ commissionPercent: 10 }, { productCommissionPercent: 10 })).toBe(false);
});

it('counts specialists correctly in every language', () => {
  const counts = [2, 5, 12, 21, 22];
  const all = Object.fromEntries(
    LOCALES.map((l) => [
      l,
      counts.map((n) => [
        forPeople(rateStepWords[l].save, n, l),
        forPeople(rateStepWords[l].done, n, l),
      ]),
    ]),
  );
  expect(all.ru!.map(([save]) => save)).toEqual([
    'Сохранить для 2 мастеров',
    'Сохранить для 5 мастеров',
    'Сохранить для 12 мастеров',
    'Сохранить для 21 мастера',
    'Сохранить для 22 мастеров',
  ]);
  expect(all.ru!.map(([, done]) => done!.replace('Правило поставлено ', ''))).toEqual([
    '2 мастерам',
    '5 мастерам',
    '12 мастерам',
    '21 мастеру',
    '22 мастерам',
  ]);
  expect(all.uk![3]).toEqual(['Зберегти для 21 майстра', 'Правило встановлено 21 майстру']);
  expect(all.uk![0]).toEqual(['Зберегти для 2 майстрів', 'Правило встановлено 2 майстрам']);
  for (const [i, n] of counts.entries()) {
    expect(all.pl![i]![0]).toBe(`Zapisz dla ${n} specjalistów`);
    expect(all.en![i]![0]).toBe(`Save for ${n} specialists`);
  }
});
