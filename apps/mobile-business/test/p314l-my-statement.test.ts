import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { StaffStatement } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { StatementResult } from '../src/screens/MyStatementSection';
import { statementLabels } from '../src/screens/myStatementLabels';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const row: StaffStatement = {
  month: '2026-12',
  staffName: 'Anna',
  currency: 'PLN',
  visits: 1,
  revenueGrosze: 10000,
  commissionPercent: null,
  commissionGrosze: 4000,
  productsGrosze: 0,
  productCommissionPercent: 0,
  productCommissionGrosze: 0,
  tipsGrosze: 0,
  payoutGrosze: 4000,
};

describe.each(LOCALES)('monthly statement in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const labels = statementLabels[locale];
  function render(response: Partial<StaffStatement>) {
    return renderToStaticMarkup(
      createElement(StatementResult, {
        locale,
        t,
        retry: vi.fn(),
        error: null,
        month: row.month,
        row: response as StaffStatement,
      }),
    );
  }

  it.each([
    ['empty object', {}],
    ['missing payout', { ...row, payoutGrosze: undefined }],
    ['missing percentage', { ...row, commissionPercent: undefined }],
    ['invalid currency', { ...row, currency: '' }],
    ['different month', { ...row, month: '2026-11' }],
    ['unsafe amount', { ...row, revenueGrosze: Number.MAX_SAFE_INTEGER + 1 }],
    ['unknown commission base', { ...row, commissionBase: 'unknown' } as unknown as StaffStatement],
  ] as const)('offers a retry instead of showing an invalid statement (%s)', (_, response) => {
    const html = render(response);
    expect(html).toContain('role="alert"');
    expect(html).toContain(t.error.generic);
    expect(html).toContain(`aria-label="${labels.title}, ${t.retry}"`);
    expect(html).not.toContain(labels.empty);
    expect(html).not.toContain(labels.payout);
  });

  it('accepts a variable commission and zero product sales', () => {
    expect(render(row)).toContain(labels.payout + ' · 40,00');
  });
});
