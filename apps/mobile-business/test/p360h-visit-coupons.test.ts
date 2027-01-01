import { createElement, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi, type AppointmentDetail, type VisitCoupons } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { VisitCouponsSection } from '../src/screens/VisitCouponsSection';
import { hasCoupons } from '../src/visitCoupons';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const coupon = {
  id: 'free',
  code: 'FREE-HAIR',
  name: 'Cut',
  kind: 'free_service',
  discountPercent: null,
  version: 1,
  discountGrosze: 999,
} satisfies VisitCoupons['applied'][number];

it.each([
  [998, '0,00'],
  [999, '0,00'],
  [1000, '0,01'],
] as const)(
  'keeps the only applied free-service coupon removable at a price of %i grosze',
  (priceGrosze, due) => {
    const t = DICTIONARIES.pl;
    // Supply the loaded card state because server rendering skips the read effect.
    const coupons: VisitCoupons = { tier: null, applied: [coupon], available: [] };
    vi.mocked(useState).mockReturnValueOnce([coupons, vi.fn()]);
    const html = renderToStaticMarkup(
      createElement(VisitCouponsSection, {
        api: new BusinessApi('', { get: vi.fn(), set: vi.fn() }),
        t,
        locale: 'pl',
        onVisit: vi.fn(),
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId: 'loc',
          locationName: 'Salon',
          city: 'Warsaw',
          role: 'owner',
          currency: 'PLN',
        },
        visit: {
          id: 'visit',
          version: 2,
          priceGrosze,
          discountGrosze: coupon.discountGrosze,
        } as AppointmentDetail,
      }),
    );
    expect(html).toContain(fill(t.visit.coupons.removeOne, { code: coupon.code }));
    expect(html).toContain('Do zapłaty: ' + due);
  },
);

it('rejects an incomplete applied coupon even when a valid coupon precedes it', () => {
  expect(() =>
    hasCoupons({
      tier: null,
      available: [],
      applied: [coupon, { ...coupon, id: 'second', code: '' }],
    }),
  ).toThrow();
});
