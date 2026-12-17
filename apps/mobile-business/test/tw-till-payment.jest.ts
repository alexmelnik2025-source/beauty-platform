import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { formatPrice } from '../src/day';
import { DICTIONARIES } from '../src/i18n';
import { PAYMENT_METHODS } from '../src/payment';
import { PaymentMethodPicker } from '../src/screens/PaymentMethodPicker';
import { TillCheckSection } from '../src/screens/TillCheckSection';
import { validateVoucherPayment, VoucherField } from '../src/screens/VisitVoucherSection';

jest.mock('../src/screens/HistoryScreen', () => ({ SalonReadCache: class {} }));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'labels the payment controls and inline errors in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    const picker = render(
      createElement(PaymentMethodPicker, { t, value: 'card', disabled: true, onChange: jest.fn() }),
    );
    expect(picker).toContain('role="radiogroup"');
    expect(picker).toContain(`aria-label="${t.visit.paymentMethod}"`);
    const radios = picker.match(/<[^>]*role="radio"[^>]*>/g);
    expect(radios).toHaveLength(PAYMENT_METHODS.length);
    for (const method of PAYMENT_METHODS) {
      const radio = radios?.find((tag) =>
        tag.includes(`aria-label="${t.visit.paymentMethods[method]}"`),
      );
      expect(radio).toContain(`aria-checked="${method === 'card'}"`);
      expect(radio).toContain('aria-disabled="true"');
    }
    const v = t.vouchers;
    for (const [field, code, amount, label, error] of [
      ['code', '!!!', '10', v.code, v.notFound],
      ['amount', 'ABCD-EFGH', '', v.payAmount, v.wrongAmount],
    ] as const) {
      expect(validateVoucherPayment(code, amount, v)).toEqual({ field, text: error });
      const html = render(
        createElement(VoucherField, {
          field,
          label,
          error,
          ref: null,
          value: field === 'code' ? code : amount,
        }),
      );
      const id = 'visit-voucher-' + field + '-error';
      expect(html).toContain(`aria-label="${label}"`);
      expect(html).toContain('aria-invalid="true"');
      expect(html).toContain(`aria-describedby="${id}"`);
      const afterInput = html.split(field === 'code' ? '</textarea>' : '/>')[1];
      expect(afterInput).toMatch(new RegExp(`^<div[^>]*id="${id}"[^>]*><[^>]*role="alert"`));
      expect(html).toContain('! ' + error);
      expect(html.includes('<textarea')).toBe(field === 'code');
    }
    expect(validateVoucherPayment('abcd-efgh', '10,01', v)).toEqual({
      wanted: 'ABCDEFGH',
      grosze: 1001,
    });
  },
);

it('keeps large terminal totals and both till warnings in the report', () => {
  const t = DICTIONARIES.pl;
  const side = {
    expectedGrosze: 100000000,
    countedGrosze: 999999999,
    differenceGrosze: 899999999,
    warning: true,
  };
  const date = '2026-12-16';
  const html = render(
    createElement(TillCheckSection, {
      t,
      locale: 'pl',
      check: {
        date,
        currency: 'PLN',
        thresholdGrosze: 1000,
        card: side,
        cash: side,
        week: {
          from: '2026-12-14',
          to: date,
          countedDays: 1,
          warningDays: 1,
          cashDifferenceGrosze: side.differenceGrosze,
          cardDifferenceGrosze: side.differenceGrosze,
        },
      },
    }),
  );
  for (const value of [side.expectedGrosze, side.countedGrosze, side.differenceGrosze])
    expect(html).toContain(formatPrice(value, 'PLN', 'pl'));
  expect(html.match(/role="status"/g)).toHaveLength(2);
});
