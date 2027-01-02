import { describe, expect, it } from 'vitest';
import { pickLocale } from '../src/i18n';
import { statementLabels } from '../src/screens/myStatementLabels';

const rows = {
  pl: ['Wizyty', 'Przychód z usług', 'Sprzedane produkty', 'Napiwki do wypłaty'],
  en: ['Visits', 'Revenue from services', 'Products sold', 'Tips due'],
  uk: ['Візити', 'Виручка з послуг', 'Продані товари', 'Чайові до виплати'],
  ru: ['Визиты', 'Выручка с услуг', 'Проданные товары', 'Чаевые к выплате'],
};

describe.each(['pl', 'en', 'uk', 'ru'] as const)('statement labels in %s', (locale) => {
  const labels = statementLabels[locale];

  it('identifies visits, service revenue, product sales and tips in statement order', () => {
    expect([labels.visits, labels.revenue, labels.products, labels.tips]).toEqual(rows[locale]);
  });

  it('gives each field a distinct caption without surrounding whitespace', () => {
    const captions = Object.values(labels);
    expect(new Set(captions.map((text) => text.trim())).size).toBe(captions.length);
    for (const text of captions) expect(text).toBe(text.trim());
  });

  it.each(['unknownRow', '', '   '])('has no caption for row key "%s"', (key) => {
    expect(Reflect.get(labels, key)).toBeUndefined();
  });
});

it.each(['tr', 'sq', '', null, undefined])(
  'uses all Polish statement labels for saved language %s',
  (saved) => {
    expect(statementLabels[pickLocale(saved)]).toEqual(statementLabels.pl);
  },
);
