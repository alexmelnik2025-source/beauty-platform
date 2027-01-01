import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { visitCheckout, settleName } from './visit-checkout';

const url = useAuditPreview();
const path = auditBase + '/appointments/visit';
const date = '2026-12-15';
const states = {
  now: { status: 'confirmed', time: '12:00', start: date + 'T11:00:00Z', end: date + 'T12:20:00Z' },
  later: {
    status: 'confirmed',
    time: '17:00',
    start: date + 'T16:00:00Z',
    end: date + 'T17:20:00Z',
  },
  unpaid: {
    status: 'completed',
    time: '08:00',
    start: date + 'T07:00:00Z',
    end: date + 'T08:20:00Z',
    autoCompletedAt: date + 'T08:30:00Z',
  },
  paid: {
    status: 'completed',
    time: '08:00',
    start: date + 'T07:00:00Z',
    end: date + 'T08:20:00Z',
    autoCompletedAt: date + 'T08:30:00Z',
    paidAt: date + 'T09:00:00Z',
    checkoutMethod: 'card',
    paymentMethod: 'card',
    tipGrosze: 1600,
    version: 3,
  },
};
const sale = {
  id: 's',
  productId: 'p',
  name: 'Pasta',
  quantity: 1,
  unitPriceGrosze: 3995,
  totalGrosze: 3995,
};

/** The visit on a small mock server; every write is kept in the order it came. */
async function openVisit(
  page: Page,
  state: keyof typeof states,
  {
    sold = false,
    extra = {},
    afterCame = {},
  }: { sold?: boolean; extra?: object; afterCame?: object } = {},
) {
  await page.clock.setFixedTime(new Date(date + 'T11:40:00Z'));
  await installAuditSession(page, 'owner');
  let visit: Record<string, unknown> & { version: number } = {
    id: 'visit',
    version: 1,
    date,
    source: 'online',
    service: { id: 'cut', name: 'Strzyżenie i broda' },
    staff: { id: 'staff', displayName: 'Ilian' },
    customer: { id: 'anna', name: 'Anna Testowa', phone: '+48600100200', email: null },
    durationMinutes: 80,
    priceGrosze: 20000,
    discountGrosze: 4000,
    promoCode: { code: 'ZIMA20', discountGrosze: 4000, currency: 'PLN' },
    paidAt: null,
    tipGrosze: 0,
    ...states[state],
    ...extra,
  };
  const writes: unknown[] = [];
  const total = sold ? sale.totalGrosze : 0;
  await page.route('**' + auditBase + '/**', (route) => {
    const request = route.request();
    const key = new URL(request.url()).pathname;
    if (request.method() !== 'GET') {
      const body = request.postDataJSON();
      const action = key.split('/').pop();
      writes.push([action, body]);
      if (action === 'status')
        visit = {
          ...visit,
          status: body.status,
          version: visit.version + 1,
          paidAt: null,
          ...(body.status === 'completed' ? afterCame : {}),
        };
      else if (action === 'payment')
        visit = {
          ...visit,
          version: visit.version + 1,
          paidAt: body.paid ? date + 'T11:40:00Z' : null,
          paymentMethod: body.checkout?.method ?? body.method ?? null,
          checkoutMethod: body.checkout?.method ?? null,
          tipGrosze: body.checkout?.tipGrosze ?? 0,
        };
      else return route.fallback();
      return route.fulfill({ json: visit });
    }
    const reads: Record<string, unknown> = {
      [auditBase + '/calendar']: {
        from: date,
        location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [visit],
      },
      [auditBase + '/waitlist']: { items: [] },
      [auditBase + '/products']: { products: [], sold30Days: [] },
      [path]: visit,
      [path + '/photos']: { items: [] },
      [path + '/products']: { sales: sold ? [sale] : [], totalGrosze: total, usedProductIds: [] },
      [path + '/reservations']: { reservations: [], toHandGrosze: 0 },
      [path + '/coupons']: { tier: null, applied: [], available: [] },
      [path + '/gift-voucher-payments']: { payments: [], totalGrosze: 0 },
    };
    return key in reads ? route.fulfill({ json: reads[key] }) : route.fallback();
  });
  await page.goto(url());
  await page
    .getByRole('button', { name: /Anna Testowa/ })
    .first()
    .press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return writes;
}

async function doubleTap(control: Locator) {
  await expect(control).toBeEnabled();
  await control.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
}

const checkoutBody = (extra: object) => ({
  method: 'card',
  serviceIds: [],
  discountGrosze: 0,
  tipGrosze: 0,
  totalGrosze: 16000,
  ...extra,
});

test.describe('390 px', () => {
  test.use({ locale: 'pl-PL', viewport: { width: 390, height: 844 }, isMobile: true });
  const t = DICTIONARIES.pl;
  const v = t.visit;
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

  test('during the visit one button checks the client out: came, then paid, once each', async ({
    page,
  }) => {
    const writes = await openVisit(page, 'now');
    const { open, method, pay } = visitCheckout(page);
    await expect(open).toBeInViewport({ ratio: 1 });
    await expect(button(page, v.markCame)).toBeVisible();
    await expect(button(page, v.markNoShow)).toBeVisible();
    await expect(button(page, v.cancel)).toBeVisible();
    await expect(button(page, v.edit)).toHaveCount(0);
    await open.click();
    await expect(pay).toBeDisabled();
    await button(page, '10%').click();
    await method('card').click();
    // A card tip needs the answer who pays it out.
    await expect(pay).toBeDisabled();
    await button(page, t.checkout.later).click();
    await expect(pay).toHaveAccessibleName(/^176,00\s*zł · Rozlicz$/);
    await doubleTap(pay);
    await expect(page.getByText('✓ Opłacono · karta', { exact: true })).toBeVisible();
    await expect(page.getByText(v.status.completed, { exact: true })).toBeVisible();
    await expect(open).toHaveCount(0);
    expect(writes).toEqual([
      ['status', { version: 1, status: 'completed' }],
      [
        'payment',
        {
          version: 2,
          paid: true,
          checkout: checkoutBody({ tipGrosze: 1600, totalGrosze: 17600, payTipNow: false }),
        },
      ],
    ]);
  });

  test('a sum that changes after "came" is shown and not charged before a second press', async ({
    page,
  }) => {
    const writes = await openVisit(page, 'now', { afterCame: { paidBonusGrosze: 2000 } });
    const { open, method, pay } = visitCheckout(page);
    await open.click();
    await method('card').click();
    await doubleTap(pay);
    await expect(page.getByText(t.checkout.changed, { exact: true })).toBeVisible();
    await expect(pay).toHaveAccessibleName(/^140,00\s*zł/);
    expect(writes).toEqual([['status', { version: 1, status: 'completed' }]]);
    await doubleTap(pay);
    await expect(page.getByText('✓ Opłacono · karta', { exact: true })).toBeVisible();
    expect(writes.slice(1)).toEqual([
      ['payment', { version: 2, paid: true, checkout: checkoutBody({ totalGrosze: 14000 }) }],
    ]);
  });

  test('a visit that took place but is not paid counts its products', async ({ page }) => {
    const writes = await openVisit(page, 'unpaid', { sold: true });
    const { open, method, pay } = visitCheckout(page);
    await expect(page.getByText(/^39,95\s*zł$/)).toBeVisible();
    await expect(button(page, v.markCame)).toHaveCount(0);
    await open.click();
    await method('mixed').click();
    await expect(pay).toBeDisabled();
    await page.getByRole('textbox', { name: v.paymentMethods.cash, exact: true }).fill('100');
    await expect(page.getByText(/^99,95\s*zł$/)).toBeVisible();
    await doubleTap(pay);
    await expect(page.getByText('✓ Opłacono · mieszana', { exact: true })).toBeVisible();
    expect(writes).toEqual([
      [
        'payment',
        {
          version: 1,
          paid: true,
          checkout: checkoutBody({ method: 'mixed', totalGrosze: 19995, cashGrosze: 10000 }),
        },
      ],
    ]);
  });

  test('a paid visit asks with the exact sums before the payment is undone', async ({ page }) => {
    const writes = await openVisit(page, 'paid', { sold: true });
    await expect(visitCheckout(page).open).toHaveCount(0);
    await expect(button(page, v.unmarkPaid)).toHaveCount(0);
    await expect(button(page, v.bookAgain)).toBeVisible();
    await button(page, v.edit).click();
    // The products have to be taken off first: nothing is sent.
    await button(page, v.markNoShow).click();
    await expect(page.getByText(v.soldFirst, { exact: true })).toBeVisible();
    await button(page, v.unmarkPaid).click();
    const dialog = page.getByTestId('visit-correction');
    await expect(dialog).toContainText(/199,95\s*zł.*16\s*zł/);
    await dialog.getByRole('button', { name: v.keepPayment, exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(writes).toEqual([]);
    await button(page, v.unmarkPaid).click();
    await doubleTap(dialog.getByRole('button', { name: v.unpayYes, exact: true }));
    await expect(visitCheckout(page).open).toBeVisible();
    expect(writes).toEqual([['payment', { version: 3, paid: false }]]);
  });

  test('an upcoming visit can be moved or cancelled, not paid', async ({ page }) => {
    await openVisit(page, 'later');
    await expect(button(page, v.move)).toBeInViewport({ ratio: 1 });
    await expect(button(page, v.cancel)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: settleName() })).toHaveCount(0);
    for (const name of [v.markCame, v.markNoShow, v.edit])
      await expect(button(page, name)).toHaveCount(0);
    await button(page, v.cancel).click();
    await expect(page.getByRole('textbox', { name: v.reason, exact: true })).toBeInViewport();
  });
});

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  test.describe(locale + ' 320 px at 200%', () => {
    test.use({ locale, viewport: { width: 320, height: 700 }, isMobile: true });
    for (const state of ['now', 'unpaid', 'paid', 'later'] as const) {
      test(state + ' visit fits', async ({ page }) => {
        await openVisit(page, state, { sold: state === 'unpaid' });
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
        const root = page.locator('#root');
        const fits = async () => {
          await expectAuditTextFits(root);
          for (const control of await root.getByRole('button').all()) {
            const box = (await control.boundingBox())!;
            const name = await control.getAttribute('aria-label');
            expect(Math.min(box.width, box.height), name ?? '').toBeGreaterThanOrEqual(43.9);
            expect(box.x, name ?? '').toBeGreaterThanOrEqual(0);
            expect(box.x + box.width, name ?? '').toBeLessThanOrEqual(320);
          }
        };
        // The footer stacks its two buttons only after it has measured the larger text.
        await expect(fits).toPass({ timeout: 10000 });
        const t = DICTIONARIES[locale];
        if (state === 'now' || state === 'unpaid') {
          const { open, method } = visitCheckout(page, locale);
          await open.click();
          await page.getByRole('button', { name: '10%', exact: true }).click();
          await method('card').click();
          await fits();
          await method('mixed').click();
          await fits();
        }
        if (state === 'paid') {
          await page.getByRole('button', { name: t.visit.edit, exact: true }).click();
          await fits();
          await page.getByRole('button', { name: t.visit.unmarkPaid, exact: true }).click();
          await expectAuditTextFits(page.getByTestId('visit-correction'));
        }
      });
    }
  });
}
