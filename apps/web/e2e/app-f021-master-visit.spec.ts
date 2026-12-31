import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { visitCheckout } from './visit-checkout';
import { checkedJson } from './mock-response';
import { salonVisit, visitCalendar } from './visit-fixture';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });

test('a specialist marks arrival, then settles the same visit in cash', async ({ page }) => {
  const date = '2026-12-15';
  await page.clock.setFixedTime(new Date(date + 'T11:10:00Z'));
  await installAuditSession(page, 'staff');
  const path = auditBase + '/appointments/visit';
  const visit = salonVisit(date);
  const arrived: typeof visit = {
    ...visit,
    priceGrosze: 9050,
    discountGrosze: 0,
    version: 2,
    status: 'completed',
  };
  const paid: typeof visit = {
    ...arrived,
    version: 3,
    paidAt: date + 'T11:25:00Z',
    paymentMethod: 'cash',
  };
  let current = visit;
  const detail = () =>
    checkedJson('AppointmentDetail', {
      ...current,
      history: [],
      ...(current.paidAt ? { checkoutMethod: 'cash' } : {}),
    });
  const writes: unknown[] = [];
  await page.route('**' + auditBase + '/**', (route) => {
    const req = route.request();
    const key = new URL(req.url()).pathname;
    if (req.method() === 'POST') {
      writes.push([key, req.postDataJSON()]);
      if (key === path + '/status') current = arrived;
      else if (key === path + '/payment') current = paid;
      else return route.fallback();
      return route.fulfill({ json: detail() });
    }
    const reads: Record<string, unknown> = {
      [auditBase + '/calendar']: visitCalendar(current),
      [path]: detail(),
      [path + '/products']: checkedJson('VisitProductSales', {
        sales: [],
        totalGrosze: 0,
        usedProductIds: [],
      }),
      [path + '/reservations']: checkedJson('VisitReservations', {
        reservations: [],
        toHandGrosze: 0,
      }),
      [path + '/coupons']: checkedJson('VisitCoupons', { tier: null, applied: [], available: [] }),
      [path + '/gift-voucher-payments']: checkedJson('VisitVoucherPayments', {
        payments: [],
        totalGrosze: 0,
      }),
      [path + '/photos']: checkedJson('VisitPhotoList', {
        items: [],
        deleteAfter: '2027-03-15T11:30:00Z',
      }),
    };
    return key in reads ? route.fulfill({ json: reads[key] }) : route.fallback();
  });
  await page.goto(url());
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await page
    .getByRole('button', { name: /Ewa Testowa/ })
    .first()
    .click();
  const came = page.getByRole('button', { name: pl.visit.markCame, exact: true });
  await expectAuditTextFits(came);
  await came.click();
  await expect(page.getByText(pl.visit.status.completed, { exact: true })).toBeVisible();
  const arrival = [path + '/status', { version: 1, status: 'completed' }];
  expect(writes).toEqual([arrival]);
  const { open, method, pay } = visitCheckout(page);
  await open.click();
  await method('cash').click();
  await expect(pay).toHaveAccessibleName(/^90,50\s*zł · Rozlicz$/);
  await expectAuditTextFits(pay);
  await pay.click();
  await expect(page.getByText('✓ Opłacono · gotówka', { exact: true })).toBeVisible();
  await expect(open).toHaveCount(0);
  expect(writes).toEqual([
    arrival,
    [
      path + '/payment',
      {
        version: 2,
        paid: true,
        checkout: {
          method: 'cash',
          serviceIds: [],
          discountGrosze: 0,
          tipGrosze: 0,
          totalGrosze: 9050,
        },
      },
    ],
  ]);
});
