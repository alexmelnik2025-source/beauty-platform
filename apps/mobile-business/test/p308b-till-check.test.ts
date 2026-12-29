import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { TillCheck } from '../src/api';
import { formatPrice } from '../src/day';
import { pl } from '../src/locales/pl';
import { TillCheckSection } from '../src/screens/TillCheckSection';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/ui', () => ({ colors: { muted: 'grey' } }));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const side = { countedGrosze: 0, expectedGrosze: 0, differenceGrosze: 0, warning: false };
const shortage = { ...side, expectedGrosze: 1200, differenceGrosze: -1200, warning: true };
const week = {
  from: '2026-12-28',
  to: '2026-12-28',
  countedDays: 1,
  warningDays: 0,
  cashDifferenceGrosze: 0,
  cardDifferenceGrosze: 0,
};
const money = (n: number) => formatPrice(n, 'PLN', 'pl');

function report(overrides: Record<string, unknown>) {
  const check = {
    date: week.to,
    currency: 'PLN',
    thresholdGrosze: 1000,
    cash: side,
    card: side,
    week,
    ...overrides,
  } as TillCheck;
  return renderToStaticMarkup(createElement(TillCheckSection, { check, t: pl, locale: 'pl' }));
}

it('keeps a counted zero but never warns about a zero difference', () => {
  const html = report({ cash: { ...side, warning: true } });
  expect(html).toContain(`Terminal: ${money(0)}, płatności kartą: ${money(0)}`);
  expect(html).not.toContain('Uwaga');
  expect(html).not.toContain('Ten tydzień');
});

it('keeps negative weekly differences even without a daily warning', () => {
  expect(report({ week: { ...week, cardDifferenceGrosze: -1 } })).toContain(
    `na karcie −${money(1)}`,
  );
});

it.each([undefined, { ...week, from: undefined }, { ...week, cardDifferenceGrosze: undefined }])(
  'keeps a signed cash warning without a complete week (%j)',
  (partial) => {
    const html = report({ cash: shortage, week: partial });
    expect(html).toContain(`Uwaga: różnica w gotówce −${money(1200)}`);
    expect(html).not.toContain('Ten tydzień');
  },
);

it.each([undefined, { ...side, countedGrosze: undefined }, { ...side, expectedGrosze: null }])(
  'omits incomplete terminal comparisons (%j)',
  (card) => {
    expect(report({ card })).toBe('');
  },
);

it('keeps the terminal warning when cash is missing', () => {
  expect(report({ cash: undefined, card: shortage })).toContain(
    `terminal różni się o −${money(1200)}`,
  );
});

it.each([
  { cash: { ...shortage, differenceGrosze: undefined } },
  { cash: shortage, thresholdGrosze: undefined },
  { cash: shortage, currency: undefined },
])('never formats missing warning data (%j)', (data) => {
  expect(report(data)).not.toContain('Uwaga');
});
