import { BrowserPluralRules } from './phoneIntl';
import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import type { SalonReport } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { loyaltyCount } from '../src/loyaltyWords';
import { pluralForm } from '../src/plural';
import { reportMoney } from '../src/reports';
import { ReportOverview } from '../src/screens/ReportOverview';
import { reportCount } from '../src/screens/reportLabels';
import { quantity } from '../src/settlement';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
it.each(LOCALES)('matches browser plural forms for integer counts in %s', (locale) => {
  const rules = new BrowserPluralRules(locale === 'pt' ? 'pt-PT' : locale);
  for (let n = 0; n <= 130; n += 1) {
    const form = rules.select(n);
    // No text has a form of its own for Latvian 0 and 10 or for two in Slovenian.
    expect(pluralForm(locale, n)).toBe(form === 'zero' ? 'other' : form === 'two' ? 'few' : form);
  }
});

it('formats visits, loyalty and settlement counts without Intl.PluralRules', () => {
  expect(reportCount('pl', 'visits', 21)).toBe('21 wizyt');
  expect(loyaltyCount('uk', 'services', 22)).toBe('22 послуги');
  expect(loyaltyCount('ru', 'products', 12)).toBe('12 выбрано');
  expect(quantity(21, 'ru', DICTIONARIES.ru)).toBe('21 клиент');
  expect(quantity(1, 'en', DICTIONARIES.en)).toBe('1 client');
});

it('renders staff and paid visit counts on the report overview without Intl.PluralRules', () => {
  const { renderToStaticMarkup } = jest.requireActual<{
    renderToStaticMarkup(node: ReactNode): string;
  }>('react-dom/server');
  const report = {
    scope: 'location',
    totals: { revenueGrosze: 100, paid: 1, visits: 1 },
    payments: [
      { method: 'cash', paid: 1, revenueGrosze: 40 },
      { method: 'card', paid: 1, revenueGrosze: 60 },
    ],
    staff: [{}, {}],
    products: { totalGrosze: 0 },
    deliveries: { quantity: 0 },
    stocktakes: { extraQuantity: 0, missingQuantity: 0 },
  } as unknown as SalonReport;
  const html = renderToStaticMarkup(
    createElement(ReportOverview, {
      report,
      r: DICTIONARIES.pl.reports,
      locale: 'pl',
      money: reportMoney('PLN', 'pl'),
      open: jest.fn(),
    }),
  );
  expect(html).toContain('Zespół · 2 osoby');
  expect(html).toContain('Płatności i kasa · 1 opłacona wizyta');
});
