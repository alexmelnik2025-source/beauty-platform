import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES as business, fill } from '../../mobile-business/src/i18n';
import { visitMoney } from '../../mobile-business/src/checkout';
import { counterSaleWords } from '../../mobile-business/src/screens/counterSaleWords';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { promoWords } from '../../mobile-business/src/promoWords';
import { DICTIONARIES as client } from '../../mobile-client/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { mockBookingSteps } from './booking-steps-fixture';
import { counterSalon, NAMES } from './counter-sale-fixture';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';

const salonUrl = useAuditPreview();
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const base = '**' + auditBase;

// Lose the first response after the mock has accepted the booking.
// The same key returns the original appointment, a fresh key creates another.
async function bookingServer(page: Page, details: object) {
  const appointments = new Map<string, object>();
  const attempts: { key: string | undefined; body: unknown }[] = [];
  await page.route('**/v1/client/holds/nz/confirm', (r) => {
    const key = r.request().headers()['idempotency-key'];
    attempts.push({ key, body: r.request().postDataJSON() });
    const id = key || String(attempts.length);
    if (!appointments.has(id))
      appointments.set(id, { ...details, id: 'visit-' + appointments.size, status: 'confirmed' });
    return attempts.length === 1
      ? r.abort('connectionreset')
      : r.fulfill({ json: { appointment: appointments.get(id), manageToken: 'n121' } });
  });
  return { appointments, attempts };
}

for (const width of [320, 390])
  for (const colorScheme of ['light', 'dark'] as const)
    for (const lang of ['pl', 'de'] as const) {
      test.describe(`N121 ${width} ${colorScheme} ${lang}`, () => {
        test.use({
          viewport: { width, height: 844 },
          isMobile: true,
          colorScheme,
          locale: lang === 'pl' ? 'pl-PL' : 'de-DE',
        });
        const t = business[lang];
        test('booking keeps contact and wishes after a lost confirmation', async ({ page }) => {
          const c = client[lang];
          const { slot, path, service, staff } = await mockBookingSteps(
            page,
            '11:00',
            undefined,
            false,
            'signed-in',
            lang,
          );
          const { appointments, attempts } = await bookingServer(page, { ...slot, service, staff });
          await page.goto(app.url + path);
          await button(page, /^Ola,/).click();
          await button(page, slot.time).click();
          await page.getByLabel(c.book.name, { exact: true }).fill('Mira Test');
          await page.getByLabel(c.book.phone, { exact: true }).fill('600100200');
          await button(page, c.book.next).click();
          await page.getByTestId('summary-wishes').click();
          await button(page, c.wishStep.bookingMood.quiet).click();
          await button(page, c.book.reserve).click();
          await expect(page.getByRole('alert')).toContainText(c.error.network);
          expect(attempts).toHaveLength(1);
          await button(page, c.retry).click();
          await expect(page.getByRole('heading', { name: c.book.doneTitle })).toBeVisible();
          expect(attempts[0]?.key).toBeTruthy();
          expect(attempts[0]?.body).toMatchObject({
            name: 'Mira Test',
            phone: '+48600100200',
            wishes: { mood: 'quiet' },
          });
          expect(attempts).toEqual([attempts[0], attempts[0]]);
          expect(appointments.size).toBe(1);
        });

        test('payment retries the selected method on the same visit version', async ({ page }) => {
          const { visit } = await counterSalon(page, 'owner');
          const attempts: unknown[] = [];
          await page.route(base + '/appointments/visit/payment', (r) => {
            attempts.push(r.request().postDataJSON());
            if (attempts.length === 1) return r.abort('internetdisconnected');
            return r.fulfill({
              json: { ...visit, version: 2, paidAt: visit.end, paymentMethod: 'transfer' },
            });
          });
          await page.goto(salonUrl());
          await button(page, /Adam · Strzyżenie( · .+)?$/)
            .first()
            .click();
          const checkout = visitCheckout(page, lang);
          await checkout.open.click();
          const method = checkout.method('transfer');
          await method.click();
          await checkout.pay.click();
          await expect(page.getByTestId('offline-banner')).toBeVisible();
          await expect(method).toHaveAttribute('aria-pressed', 'true');
          expect(attempts).toHaveLength(1);
          await checkout.pay.click();
          await checkout.skip.click();
          await button(page, t.visit.edit).click();
          await expect(button(page, t.visit.unmarkPaid)).toBeVisible();
          const payment = { version: 1, paid: true, method: 'transfer' };
          expect(attempts).toEqual([payment, payment]);
        });

        test('counter sale keeps both units and reduces stock once', async ({ page }) => {
          const salon = await counterSalon(page, 'owner');
          salon.refusals.push('offline');
          const w = counterSaleWords[lang];
          const amount = visitMoney(24000, 'PLN', lang, true);
          await page.goto(salonUrl());
          await page.getByRole('tab', { name: t.shop.title, exact: true }).click();
          await button(page, simpleShopWords[lang].sell).click();
          const add = button(page, fill(w.more, { name: NAMES.pl.paste }));
          await add.click();
          await add.click();
          await button(page, fill(w.next, { n: '2', amount })).click();
          await button(page, t.visit.paymentMethods.card).click();
          await button(page, fill(w.sell, { amount })).click();
          await expect(page.getByRole('heading', { name: w.unconfirmedTitle })).toBeVisible();
          expect(salon.sales).toHaveLength(1);
          await button(page, w.repeat).click();
          await expect(page.getByText(fill(w.done, { amount }))).toBeVisible();
          const [sale] = salon.sales;
          expect(sale?.key).toBeTruthy();
          expect(sale?.body).toMatchObject({
            paymentMethod: 'card',
            items: [{ productId: 'paste', quantity: 2, unitPriceGrosze: 12000 }],
          });
          expect(salon.sales).toEqual([sale, sale]);
          expect(salon.products.find((p) => p.id === 'paste')?.available).toBe(2);
        });

        test('promo form keeps both fields until one save succeeds', async ({ page }) => {
          await installAuditSession(page, 'owner');
          const w = promoWords[lang];
          await page.route(base + '/happy-hours', (r) => r.fulfill({ json: { rules: [] } }));
          await page.route(base + '/services', (r) => r.fulfill({ json: [] }));
          const writes: unknown[] = [];
          const codes: object[] = [];
          await page.route(base + '/promo-codes', (r) => {
            if (r.request().method() === 'GET') return r.fulfill({ json: codes });
            const body = r.request().postDataJSON();
            writes.push(body);
            if (writes.length === 1) return r.abort('internetdisconnected');
            codes.push({ ...body, id: 'one', status: 'active', version: 1, uses: 0 });
            return r.fulfill({ json: codes });
          });
          await page.goto(salonUrl());
          await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
          await button(page, t.happyHours.open).click();
          await button(page, w.title).click();
          await button(page, '+ ' + w.add).click();
          const code = page.getByRole('textbox', { name: w.code, exact: true });
          const discount = page.getByRole('textbox', { name: w.discount, exact: true });
          await code.fill('MIRA20');
          await discount.fill('20');
          const save = button(page, t.happyHours.save);
          await save.click();
          await expect(page.getByTestId('offline-banner')).toBeVisible();
          await expect(code).toHaveValue('MIRA20');
          await expect(discount).toHaveValue('20');
          expect(writes).toHaveLength(1);
          await save.click();
          await expect(button(page, /MIRA20/)).toContainText('20 %');
          expect(writes[0]).toMatchObject({ code: 'MIRA20', percent: 20 });
          expect(writes).toEqual([writes[0], writes[0]]);
          expect(codes).toHaveLength(1);
        });
      });
    }
