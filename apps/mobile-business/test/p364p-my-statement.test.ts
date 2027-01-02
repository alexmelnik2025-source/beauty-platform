import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { StaffStatement } from '../src/api';
import { pl } from '../src/locales/pl';
import { StatementResult } from '../src/screens/MyStatementSection';
import { statementLabels } from '../src/screens/myStatementLabels';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const empty: StaffStatement = {
  month: '2027-01',
  staffName: 'Anna',
  currency: 'PLN',
  visits: 0,
  revenueGrosze: 0,
  commissionPercent: null,
  commissionGrosze: 0,
  productsGrosze: 0,
  productCommissionPercent: 0,
  productCommissionGrosze: 0,
  tipsGrosze: 0,
  payoutGrosze: 0,
};
const labels = statementLabels.pl;

function render(row: Partial<StaffStatement>) {
  return renderToStaticMarkup(
    createElement(StatementResult, {
      month: empty.month,
      row: row as StaffStatement,
      error: null,
      locale: 'pl',
      t: pl,
      retry: vi.fn(),
    }),
  )
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\u200b/g, '');
}

it('distinguishes a free visit from an empty month with the same zero totals', () => {
  expect(render(empty)).toContain(labels.empty);
  const html = render({ ...empty, visits: 1 });
  expect(html).not.toContain(labels.empty);
  expect(html).toContain(`aria-label="${labels.visits} · 1"`);
  for (const label of [
    labels.revenue,
    labels.commission,
    labels.products,
    labels.tips,
    labels.payout,
  ]) {
    expect(html).toContain(`aria-label="${label} · 0,00 zł"`);
  }
});

it('preserves individual grosze in large tips and the visible and spoken payout', () => {
  const html = render({
    ...empty,
    visits: 1,
    revenueGrosze: 2,
    commissionGrosze: 1,
    tipsGrosze: Number.MAX_SAFE_INTEGER - 1,
    payoutGrosze: Number.MAX_SAFE_INTEGER,
  });
  expect(html).toContain(`aria-label="${labels.tips} · 90 071 992 547 409,90 zł"`);
  const payout = `${labels.payout} · 90 071 992 547 409,91 zł`;
  expect(html).toContain(`aria-label="${payout}"`);
  expect(html).toContain(`>${payout}<`);
});

it('keeps an unknown three-letter currency on a tips-only payout without visits', () => {
  const html = render({ ...empty, currency: 'ZZZ', tipsGrosze: 105, payoutGrosze: 105 });
  expect(html).not.toContain(labels.empty);
  expect(html).toContain(`aria-label="${labels.tips} · 1,05 ZZZ"`);
  expect(html).toContain(`>${labels.payout} · 1,05 ZZZ<`);
  expect(html).not.toContain('zł');
});

it.each(['visits', 'tipsGrosze', 'productsGrosze', 'productCommissionGrosze', 'currency'] as const)(
  'offers retry instead of an empty month when the response omits %s',
  (field) => {
    const partial: Partial<StaffStatement> = { ...empty };
    delete partial[field];
    const html = render(partial);
    expect(html).toContain('role="alert"');
    expect(html).toContain(pl.error.generic);
    expect(html).toContain(`aria-label="${labels.title}, ${pl.retry}"`);
    expect(html).not.toContain(labels.empty);
    expect(html).not.toContain(labels.payout);
  },
);
