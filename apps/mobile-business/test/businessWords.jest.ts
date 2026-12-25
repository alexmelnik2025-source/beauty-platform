import { expect, it } from '@jest/globals';
import { fill } from '../src/i18n';
import { dayMoneyWords } from '../src/screens/dayMoneyWords';
import { dayNetWords } from '../src/screens/dayNetWords';
import { rateStepWords } from '../src/screens/rateStepWords';
import { shopPolicyWords, holdLabel } from '../src/screens/shopPolicyWords';
import { usedProductsWords } from '../src/screens/usedProductsWords';

const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
for (const [name, words] of Object.entries({
  dayMoneyWords,
  dayNetWords,
  rateStepWords,
  shopPolicyWords,
  usedProductsWords,
})) {
  it.each(Object.entries(words))(
    `${name} has complete, nonblank labels in %s`,
    (_locale, labels) => {
      expect(Object.keys(labels).sort()).toEqual(Object.keys(words.pl).sort());
      for (const [key, source] of Object.entries<string | readonly string[]>(words.pl)) {
        const value: unknown = Reflect.get(labels, key);
        if (typeof source === 'string') {
          expect(value).toEqual(expect.stringMatching(/\S/));
          expect(slots(String(value))).toEqual(slots(source));
        } else {
          expect(value).toEqual(source.map(() => expect.stringMatching(/\S/)));
        }
      }
    },
  );
}

it.each([
  ['pl', 'Razem za dzień', 'sprzedano 0 szt.'],
  ['en', 'Day total', 'sold: 0'],
  ['ru', 'Всего за день', 'продано 0 шт.'],
  ['uk', 'Усього за день', 'продано 0 шт.'],
  ['sq', 'Gjithsej për ditën', 'shitur 0 copë'],
  ['tr', 'Gün toplamı', '0 adet satıldı'],
] satisfies [keyof typeof dayMoneyWords, string, string][])(
  'shows a day without sales in %s',
  (locale, total, sold) => {
    expect(dayMoneyWords[locale].total).toBe(total);
    expect(fill(dayMoneyWords[locale].sold, { n: '0' })).toBe(sold);
  },
);

it.each([
  ['pl', 'Procent z usług: Ola', 'Jeszcze 50 do 30%', 'Gotowe · 0'],
  ['en', 'Service commission: Ola', '50 more to reach 30%', 'Done · 0'],
  ['uk', 'Відсоток з послуг: Ola', 'Ще 50, і буде 30%', 'Готово · 0'],
  ['ru', 'Процент с услуг: Ola', 'Ещё 50, и будет 30%', 'Готово · 0'],
] satisfies [keyof typeof rateStepWords, string, string, string][])(
  'formats commission steps and an empty product selection in %s',
  (locale, title, next, done) => {
    const rate = rateStepWords[locale];
    expect(fill(rate.title, { name: 'Ola' })).toBe(title);
    expect(fill(rate.title, { name: '' })).toBe(title.slice(0, -3));
    expect(fill(rate.next, { amount: '50', percent: '30%' })).toBe(next);
    expect(fill(usedProductsWords[locale].done, { n: '0' })).toBe(done);
  },
);

it.each([
  ['pl', 'dzień', 'dni', 'dni', 'dni'],
  ['en', 'day', 'days', 'days', 'days'],
  ['uk', 'день', 'дні', 'днів', 'день'],
  ['ru', 'день', 'дня', 'дней', 'день'],
] satisfies [keyof typeof shopPolicyWords, string, string, string, string][])(
  'inflects order hold periods in %s',
  (locale, one, few, many, twentyOne) => {
    expect(holdLabel(locale, 1)).toBe('1 ' + one);
    expect(holdLabel(locale, 21)).toBe('21 ' + twentyOne);
    for (const n of [2, 4, 22, 104]) expect(holdLabel(locale, n)).toBe(n + ' ' + few);
    for (const n of [0, 5, 11, 12, 13, 14, 20, 111, 114])
      expect(holdLabel(locale, n)).toBe(n + ' ' + many);
  },
);
