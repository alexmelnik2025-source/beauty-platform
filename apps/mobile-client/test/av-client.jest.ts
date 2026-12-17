import { expect, it, jest } from '@jest/globals';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DICTIONARIES, fill } from '../src/i18n';
import { ReviewRow } from '../src/screens/SalonReviews';
import { VoucherResult } from '../src/screens/VoucherCheck';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('expo-secure-store', () => ({}));

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'renders localized expired voucher details and accessible ratings in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    const result = renderToStaticMarkup(
      createElement(VoucherResult, {
        t,
        locale,
        voucher: {
          code: 'PAST',
          status: 'expired',
          validUntil: '2025-12-17',
          balanceGrosze: 2000,
          amountGrosze: 5000,
          currency: 'PLN',
        },
      }),
    );
    expect(result).toContain(t.voucherCheck.statusExpired);
    expect(result).toContain('2025');
    expect(result).not.toContain(t.voucherCheck.payAtSalon);
    expect(result).not.toMatch(/\{\w+\}/);
    const row = renderToStaticMarkup(
      createElement(ReviewRow, {
        t,
        locale,
        divided: false,
        review: {
          id: 'av',
          rating: 5,
          createdAt: '2026-01-01T10:00:00Z',
          text: null,
          staffId: 'av',
          staffName: '🌸 Anna',
          serviceName: 'Haircut',
          reply: 'OK',
          repliedAt: '2026-01-02T10:00:00Z',
        },
      }),
    );
    expect(row).toContain('🌸A');
    expect(row).toContain(fill(t.review.outOf, { n: '5' }));
    expect(row).toContain(t.salonReviews.salonReply + ': OK');
  },
);
