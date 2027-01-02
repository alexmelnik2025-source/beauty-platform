import { describe, expect, it } from 'vitest';
import { forPeople } from '../src/commissions';
import { calendarHeaderWords, visitCount } from '../src/screens/calendarHeaderWords';
import { rateStepWords } from '../src/screens/rateStepWords';

const rateKeys = [
  'title',
  'fixed',
  'stepped',
  'hint',
  'revenue',
  'from',
  'add',
  'remove',
  'method',
  'whole',
  'first',
  'excess',
  'previous',
  'example',
  'now',
  'month',
  'next',
  'topUp',
  'invalid',
  'higher',
  'wholeShort',
  'excessShort',
  'productsTitle',
  'others',
  'everyone',
  'change',
  'unset',
  'same',
  'productsStay',
  'servicesStay',
  'save',
  'done',
  'changed',
  'team',
];
const headerKeys = [
  'missingServiceName',
  'byStaff',
  'title',
  'open',
  'back',
  'all',
  'pinWeek',
  'tillOpen',
  'tillClosed',
  'visits',
];
const placeholders: Record<string, string[]> = {
  title: ['{name}'],
  productsTitle: ['{name}'],
  change: ['{after}', '{before}', '{name}'],
  unset: ['{names}'],
  same: ['{names}'],
  example: ['{amount}'],
  month: ['{amount}'],
  next: ['{amount}', '{percent}'],
  save: ['{n}'],
  done: ['{n}'],
};

const forms = {
  pl: {
    visits: ['wizyta', 'wizyty', 'wizyt'],
    save: ['specjalisty', 'specjalistów'],
    done: ['specjalisty', 'specjalistów'],
  },
  en: {
    visits: ['visit', 'visits', 'visits'],
    save: ['specialist', 'specialists'],
    done: ['specialist', 'specialists'],
  },
  uk: {
    visits: ['візит', 'візити', 'візитів'],
    save: ['майстра', 'майстрів'],
    done: ['майстру', 'майстрам'],
  },
  ru: {
    visits: ['визит', 'визита', 'визитов'],
    save: ['мастера', 'мастеров'],
    done: ['мастеру', 'мастерам'],
  },
} as const;

describe.each(['pl', 'en', 'uk', 'ru'] as const)(
  'rate steps and calendar header in %s',
  (locale) => {
    const rate = rateStepWords[locale];
    const header = calendarHeaderWords[locale];
    const expected = forms[locale];

    it('includes every label and preserves the placeholders used by the screens', () => {
      expect(Object.keys(rate).sort()).toEqual([...rateKeys].sort());
      expect(Object.keys(header).sort()).toEqual([...headerKeys].sort());
      for (const [key, value] of Object.entries(rate)) {
        const labels = Array.isArray(value) ? value : [value];
        expect(labels).toHaveLength(key === 'save' || key === 'done' ? 2 : 1);
        for (const label of labels) {
          expect(label, key).toMatch(/\S/);
          expect((label.match(/\{[^}]*\}/g) ?? []).sort(), key).toEqual(placeholders[key] ?? []);
        }
      }
      for (const [key, text] of Object.entries(header)) {
        if (key !== 'visits') expect(text, key).toMatch(/\S/);
      }
      const [one, few, other] = expected.visits;
      expect(header.visits).toEqual({ one, few, other });
    });

    it.each([0, 1, 2, 3, 4, 5, 11, 12, 13, 14, 21, 22, 25, 101, 111, 112, 113, 114, 121, 122])(
      'formats %i visits and specialists',
      (n) => {
        const singular =
          n === 1 || ((locale === 'uk' || locale === 'ru') && [21, 101, 121].includes(n));
        const few = locale !== 'en' && [2, 3, 4, 22, 122].includes(n);
        expect(visitCount(n, locale)).toBe(`${n} ${expected.visits[singular ? 0 : few ? 1 : 2]}`);
        for (const key of ['save', 'done'] as const) {
          const message = forPeople(rate[key], n, locale);
          expect(message.split(' ').slice(-2)).toEqual([
            String(n),
            expected[key][singular ? 0 : 1],
          ]);
        }
      },
    );
  },
);
