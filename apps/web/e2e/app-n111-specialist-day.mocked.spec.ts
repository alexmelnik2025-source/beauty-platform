import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { dayNetWords } from '../../mobile-business/src/screens/dayNetWords';
import { dayReportWords } from '../../mobile-business/src/screens/dayReportWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { forSpecialist, personOf, salonDay, visitRow } from './day-report-fixture';
import { visitCheckout } from './visit-checkout';
import { checkedJson } from './mock-response';
import { salonVisit, visitCalendar } from './visit-fixture';

const url = useAuditPreview();

async function mockDay(page: Page) {
  const date = '2026-12-15';
  await page.clock.setFixedTime(new Date(date + 'T11:10:00Z'));
  await installAuditSession(page, 'staff', {
    viewAllAppointments: false,
    viewOwnEarnings: true,
  });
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
    tipGrosze: 905,
  };
  let current = visit;
  const detail = () =>
    checkedJson('AppointmentDetail', {
      ...current,
      history: [],
      ...(current.paidAt ? { checkoutMethod: 'cash', tipMethod: 'cash' } : {}),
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
    if (key === auditBase + '/calendar') {
      const params = new URL(req.url()).searchParams;
      if (params.get('from') !== date || params.get('to') !== date) return route.fallback();
      return route.fulfill({ json: visitCalendar(current) });
    }
    const reads: Record<string, unknown> = {
      [auditBase + '/products']: { products: [], sold30Days: [] },
      [auditBase + '/reports']: {
        from: date,
        to: date,
        scope: 'own',
        location: { currency: 'PLN' },
        totals: {
          completed: Number(current.status === 'completed'),
          paid: Number(!!current.paidAt),
          revenueGrosze: current.paidAt ? current.priceGrosze : 0,
        },
        payments: current.paidAt
          ? [{ method: current.paymentMethod, amountGrosze: current.priceGrosze }]
          : [],
        tips: { totalGrosze: current.tipGrosze },
      },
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
      [path + '/coupons']: checkedJson('VisitCoupons', {
        tier: null,
        applied: [],
        available: [],
      }),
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

  await page.route('**' + auditBase + '/reports/day-report?date=' + date, (route) => {
    const { id, time, customer, service, staff, priceGrosze, paymentMethod, tipGrosze } = current;
    const row = visitRow(id, time, customer!.name, service.name, priceGrosze ?? 0, paymentMethod);
    const person = personOf(staff.id, staff.displayName, [row], undefined, tipGrosze);
    const report = forSpecialist(salonDay(date, [person], []), staff.id);
    return route.fulfill({ json: checkedJson('DayReport', report) });
  });
  return { writes, path };
}

for (const locale of ['pl', 'de'] as const) {
  for (const width of [320, 390]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`N111 ${locale} ${width}px ${colorScheme}`, () => {
        test.use({
          locale,
          colorScheme,
          viewport: { width, height: 844 },
          isMobile: true,
          hasTouch: true,
        });
        test('a specialist completes a visit, takes cash with a tip and checks their day', async ({
          page,
        }) => {
          const t = DICTIONARIES[locale];
          const { writes, path } = await mockDay(page);
          await page.goto(url());
          expect(
            await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches),
          ).toBe(colorScheme === 'dark');
          await page
            .getByRole('button', { name: /Ewa Testowa · Strzyżenie/ })
            .first()
            .tap();
          const v = t.visit;
          await expect(page.getByText(v.status.confirmed, { exact: true })).toBeVisible();
          // Marking arrival completes the visit in the current calendar.
          const came = page.getByRole('button', { name: v.markCame, exact: true });
          await expectAuditTextFits(came);
          await came.tap();
          await expect(page.getByText(v.status.completed, { exact: true })).toBeVisible();
          const arrival = [path + '/status', { version: 1, status: 'completed' }];
          expect(writes).toEqual([arrival]);
          const { open, method, pay } = visitCheckout(page, locale);
          await open.tap();
          await page.getByRole('button', { name: '10%', exact: true }).tap();
          await method('cash').tap();
          await expect(pay).toHaveAccessibleName(/99,55/);
          await expectAuditTextFits(pay);
          await pay.tap();
          await expect(
            page.getByText(`✓ ${v.paid} · ${v.paymentMethods.cash.toLowerCase()}`, { exact: true }),
          ).toBeVisible();
          await expect(open).toHaveCount(0);
          await visitCheckout(page, locale).skip.tap();
          await page.getByRole('button', { name: v.back, exact: true }).tap();
          await page.getByTestId('calendar-summary-action').tap();
          const panel = page.getByTestId('day-money');
          await expect(panel).toContainText('Ewa Testowa');
          const amountRow = (label: string) =>
            panel.getByText(label, { exact: true }).locator('../..');
          await expect(amountRow(dayNetWords[locale].revenue)).toContainText('90,50');
          await expect(panel).toContainText('45,25');
          await expect(amountRow(dayReportWords[locale].tips)).toContainText('9,05');
          await expect(amountRow(t.day.summaryPayout)).toContainText('54,30');
          await expectAuditTextFits(panel);
          await expect(page.getByTestId('till')).toHaveCount(0);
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
                  tipGrosze: 905,
                  totalGrosze: 9955,
                },
              },
            ],
          ]);
        });
      });
    }
  }
}
