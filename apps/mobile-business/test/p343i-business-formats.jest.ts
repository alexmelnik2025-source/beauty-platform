import { expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { formatPrice } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { pluralForm } from '../src/plural';
import { reportMoney, shortDay } from '../src/reports';
import { TillCloseSection } from '../src/screens/TillCloseSection';
import { parseCash, signed } from '../src/tillClose';

const spaces = (value: string) => value.replace(/[\u00a0\u202f]/g, ' ');
it.each(LOCALES)(
  'keeps Polish grouping and distinguishes refunds from till differences in %s',
  (locale) => {
    const report = reportMoney('PLN', locale);
    const till = (value: number) => formatPrice(value, 'PLN', locale);
    for (const [amount, label, difference] of [
      [0, '0,00 zł', '0,00 zł'],
      [1, '0,01 zł', '+0,01 zł'],
      [100_000_000, '1 000 000,00 zł', '+1 000 000,00 zł'],
      [-1, '-0,01 zł', '−0,01 zł'],
      [-99_999_999, '-999 999,99 zł', '−999 999,99 zł'],
    ] as const) {
      expect(spaces(report(amount))).toBe(label);
      expect(spaces(till(amount))).toBe(label);
      expect(spaces(signed(amount, till))).toBe(difference);
      expect(parseCash(report(amount).replace(/zł$/, ''))).toBe(amount < 0 ? null : amount);
    }
  },
);

it.each<[(typeof LOCALES)[number], string, string]>([
  ['pl', 'czw., 31 gru', '-1 000 000,01 €'],
  ['en', 'Thu 31 Dec', '-€1,000,000.01'],
  ['uk', 'чт, 31 груд.', '-1 000 000,01 EUR'],
  ['ru', 'чт, 31 дек.', '-1 000 000,01 €'],
  ['lt', '12-31, kt', '−1 000 000,01 €'],
  ['de', 'Do., 31. Dez.', '-1.000.000,01 €'],
  ['fr', 'jeu. 31 déc.', '-1 000 000,01 €'],
  ['es', 'jue, 31 dic', '-1.000.000,01 €'],
  ['it', 'gio 31 dic', '-1.000.000,01 €'],
  ['pt', 'quinta, 31/12', '-1 000 000,01 €'],
])('uses the reader’s date and foreign currency separators in %s', (locale, date, refund) => {
  expect(shortDay('2026-12-31', locale)).toBe(date);
  expect(spaces(reportMoney('EUR', locale)(-100_000_001))).toBe(refund);
});

it.each(LOCALES)('truncates fractional counts before selecting the form in %s', (locale) => {
  // French counts 0 as one; Lithuanian has "few" and "other", the western languages only "other".
  const slavic = ['pl', 'uk', 'ru'].includes(locale);
  const many = slavic ? 'many' : 'other';
  // Romanian puts 0 and 12 with "few"; only from 20 on does it need "de".
  const teen = locale === 'ro' ? 'few' : many;
  expect(
    [0.01, -1.99, -1_000_002.01, 1_000_012.99, 1_000_000].map((n) => pluralForm(locale, n)),
  ).toEqual([
    locale === 'fr' ? 'one' : teen,
    'one',
    slavic || ['lt', 'hr', 'sl', 'ro'].includes(locale) ? 'few' : 'other',
    teen,
    many,
  ]);
});

const mockLines = new Set<string>();
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => {
    mockLines.add(spaces([children].flat().join('')));
    return null;
  },
}));
jest.mock('../src/screens/DaySummaryScreen', () => ({}));
jest.mock('../src/ui', () => ({
  BusinessNetworkContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  colors: {},
  Button: () => null,
  Disclosure: () => null,
}));

it.each(LOCALES)(
  'shows the Warsaw closing time at midnight and in the afternoon in %s',
  async (locale) => {
    const { createRoot } = jest.requireActual<{
      createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
    }>('react-dom/client');
    const api = new BusinessApi('', { get: async () => null, set: async () => {} });
    const date = '2026-12-31';
    jest.spyOn(api, 'tillCheck').mockRejectedValue(new Error('offline'));
    const read = jest.spyOn(api, 'tillClose');
    const root = createRoot({
      nodeType: 11,
      addEventListener: () => {},
      ownerDocument: { addEventListener: () => {} },
    });
    Object.assign(globalThis, {
      window: { HTMLIFrameElement: class {} },
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    const clocks: Partial<Record<typeof locale, readonly [string, string]>> = {
      en: ['12:05 AM', '01:05 PM'],
      el: ['12:05 π.μ.', '01:05 μ.μ.'],
      da: ['00.05', '13.05'],
      fi: ['00.05', '13.05'],
    };
    const clock = clocks[locale] ?? ['00:05', '13:05'];
    try {
      for (const [reloads, closedAt, time] of [
        [0, '2026-12-30T23:05:00Z', clock[0]],
        [1, '2026-12-31T12:05:00Z', clock[1]],
      ] as const) {
        read.mockResolvedValueOnce({
          date,
          currency: 'PLN',
          expectedCashGrosze: 100_000_000,
          visitsCashGrosze: 100_000_000,
          visitsVoucherGrosze: 0,
          visitsProductsGrosze: 0,
          vouchersCashGrosze: 0,
          otherPayments: [],
          cashInGrosze: 0,
          cashOutGrosze: 0,
          movements: [],
          unclosedDay: null,
          close: {
            countedCashGrosze: 99_999_999,
            expectedCashGrosze: 100_000_000,
            differenceGrosze: -1,
            note: null,
            nonCashChecked: false,
            closedByName: 'Anna',
            closedAt,
          },
        });
        mockLines.clear();
        await act(async () =>
          root.render(
            createElement(TillCloseSection, {
              api,
              date,
              locale,
              reloads,
              t: DICTIONARIES[locale],
              timeZone: 'Europe/Warsaw',
              salon: {
                orgId: 'org',
                locationId: 'loc',
                role: 'owner',
                currency: 'PLN',
                city: '',
                locationName: 'Salon',
                orgName: 'Org',
              },
            }),
          ),
        );
        expect(mockLines).toContain('Anna, ' + time);
        expect([...mockLines]).toEqual(
          expect.arrayContaining([
            expect.stringContaining('1 000 000,00 zł'),
            expect.stringContaining('999 999,99 zł'),
            expect.stringContaining('0,01 zł'),
          ]),
        );
      }
    } finally {
      await act(async () => root.unmount());
      Reflect.deleteProperty(globalThis, 'window');
      Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    }
  },
);
