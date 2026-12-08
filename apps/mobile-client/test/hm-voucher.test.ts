import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { voucherLookupCode, VoucherResult } from '../src/screens/VoucherCheck';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));

it.each(['  ', '----', 'a - b', 'abc'])('rejects a short or empty voucher %j locally', (input) => {
  expect(voucherLookupCode(input)).toBeNull();
});

it('looks up a printed voucher regardless of spaces and letter case', () => {
  expect(voucherLookupCode(' aBcD - eF12 ')).toBe('ABCD-EF12');
});

const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(['expired', 'used'] as const)(
  'shows the %s status and balance without a payment prompt',
  (status) => {
    const t = DICTIONARIES.pl;
    const voucher = {
      code: 'ABCD1234',
      status,
      balanceGrosze: status === 'used' ? 0 : 1500,
      amountGrosze: 2500,
      currency: 'PLN',
      validUntil: '2026-11-30',
    };
    const markup = render(createElement(VoucherResult, { voucher, t, locale: 'pl' }));
    expect(markup).toContain(
      status === 'used' ? t.voucherCheck.statusUsed : t.voucherCheck.statusExpired,
    );
    expect(markup.replace(/\s/g, ' ')).toContain(status === 'used' ? '0 zł' : '15 zł');
    expect(markup).toContain('2026');
    expect(markup).not.toContain(t.voucherCheck.payAtSalon);
  },
);
