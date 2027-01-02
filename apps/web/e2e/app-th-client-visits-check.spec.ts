import { checkoutCopy } from '@beauty/api-client/checkout';
import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { bookingProductsWords } from '../../mobile-client/src/screens/bookingProductsWords';
import { visitProductsWords } from '../../mobile-client/src/screens/visitProductsWords';
import { waitlistOfferWords } from '../../mobile-client/src/screens/waitlistOfferWords';
import { auditLocales, enlargeText } from './app-audit-client-fixture';
import { openClientTab, putAside } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function target(item: Locator) {
  await item.scrollIntoViewIfNeeded();
  await expect(item).toBeInViewport({ ratio: 0.99 });
  await expect(item).toHaveAccessibleName(/\S/);
  const fits = await item.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const center = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return (
      rect.width >= 44 &&
      rect.height >= 44 &&
      el.contains(center) &&
      [el, ...el.querySelectorAll('*')].every(
        (node) =>
          node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1,
      )
    );
  });
  expect(fits).toBe(true);
}

for (const locale of auditLocales)
  for (const width of [320, 390]) {
    test.describe(`Wizyty / ${locale} / ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 844 }, isMobile: true });
      test('130% text, offer retry, visit products and empty orders', async ({ page }) => {
        const t = DICTIONARIES[locale];
        const words = waitlistOfferWords[locale];
        const copy = visitCopy[locale];
        const products = visitProductsWords[locale];
        const shipping = width === 390;
        const salon = {
          slug: 'studio',
          name: 'Studio',
          timezone: 'Europe/Warsaw',
          addressLine: 'Prosta 1',
          city: 'Warszawa',
        };
        const visit = {
          id: 'th',
          salon,
          status: 'completed',
          date: '2026-10-02',
          time: '10:00',
          start: '2026-10-02T08:00:00Z',
          end: '2026-10-02T08:30:00Z',
          timezone: salon.timezone,
          currency: 'PLN',
          service: { id: 'cut', name: 'Classic', durationMinutes: 30, priceGrosze: 8000 },
          staff: { id: 'ola', displayName: 'Ola' },
          coupons: [],
          discountGrosze: 0,
        };
        const product = { id: 'cream', name: 'Krem', priceGrosze: 2500, available: true };
        const list = {
          currency: 'PLN',
          products: [product],
          nextVisit: { date: '2027-01-20', time: '10:00' },
        };
        const date = '2027-01-15';
        const offer = {
          date,
          time: '12:00',
          expiresAt: date + 'T08:15:00Z',
          staffName: 'Ola',
          needsPhone: true,
        };
        await page.clock.setFixedTime(new Date(date + 'T08:00:00Z'));
        await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'th-test'));
        await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
        const reply = (path: string, json: unknown) =>
          page.route('**/v1/client/' + path, (r) => r.fulfill({ json }));
        await reply('me', { email: 'th@example.test', locale });
        await reply('me/summary', { completed: 0, salons: 0, spent: [], firstVisitAt: null });
        await reply('shop/orders', { orders: [] });
        await reply('appointments?scope=upcoming', { items: [] });
        await reply('appointments?scope=past', { items: [visit] });
        let reads = 0;
        await page.route('**/v1/client/appointments/th', (r) =>
          ++reads === 1
            ? r.abort()
            : r.fulfill({ json: { ...visit, staff: { ...visit.staff, displayName: 'Ola TH' } } }),
        );
        await reply('appointments/th/photos', { items: [] });
        await reply('appointments/th/review', { canReview: true, review: null });
        await reply('appointments/th/products', {
          reservations: [],
          available: [],
          canChange: false,
        });
        await reply('appointments/th/products/used', list);
        await page.route('**/v1/public/locations/studio/products', (r) =>
          r.fulfill({ json: { ...list, fulfillment: shipping ? ['shipping'] : ['pickup'] } }),
        );
        const answers: unknown[] = [];
        await page.route('**/v1/client/waitlist', (r) =>
          r.fulfill({
            json: {
              items: [
                {
                  id: 'slot',
                  salon,
                  date,
                  serviceName: 'Classic',
                  status: answers.length === 2 ? 'waiting' : 'offered',
                  offer: answers.length === 2 ? null : offer,
                },
              ],
            },
          }),
        );
        await page.route('**/v1/client/waitlist/slot/confirm', (r) => {
          answers.push(r.request().postDataJSON());
          return answers.length === 1
            ? r.abort()
            : r.fulfill({
                status: 410,
                json: { error: { code: 'OFFER_GONE', message: 'expired' } },
              });
        });
        await page.goto(app.url);
        await openClientTab(page, 'visits');
        const tab = (name: string) => page.getByRole('tab', { name, exact: true });
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await enlargeText(page.getByRole('heading', { name: t.visits.title, exact: true }), width);
        for (const name of [t.visits.upcoming, copy.pastTab, copy.ordersTab])
          await target(tab(name));
        await expect(
          page.getByText(fill(words.offerLeft, { min: '15' }), { exact: false }),
        ).toBeVisible();
        await target(button(words.decline));
        const confirm = button(words.confirm);
        await target(confirm);
        await confirm.click();
        const phone = page.getByRole('textbox', { name: t.book.phone });
        await expect(phone).toHaveAttribute('aria-invalid', 'true');
        expect(answers).toHaveLength(0);
        await phone.fill('600 111 222');
        await confirm.click();
        await expect(page.getByText(t.error.network, { exact: true })).toHaveCount(1);
        const retry = button(t.retry + ': ' + words.confirm);
        await target(retry);
        await retry.evaluate((el: HTMLElement) => {
          el.click();
          el.click();
        });
        await expect(page.getByText(words.offerGone)).toBeVisible();
        await expect(confirm).toHaveCount(0);
        await expect(page.getByText(t.error.network, { exact: true })).toHaveCount(0);
        expect(answers).toEqual([{ phone: '+48600111222' }, { phone: '+48600111222' }]);
        await tab(copy.ordersTab).click();
        await expect(page.getByText(t.shipping.empty)).toBeVisible();
        await target(button(t.visits.refresh));
        await tab(copy.pastTab).click();
        const card = button('10:00 Classic, Studio');
        await target(card);
        const terms = page.waitForResponse('**/v1/public/locations/studio/products');
        await card.click();
        await expect(page.getByText(t.error.network, { exact: true })).toHaveCount(1);
        await button(t.retry).evaluate((el: HTMLElement) => {
          el.click();
          el.click();
        });
        await expect(page.getByText('Ola TH', { exact: true })).toBeVisible();
        expect(reads).toBe(2);
        await expect(page.getByText(t.error.network, { exact: true })).toHaveCount(0);
        await (await terms).finished();
        await expect(page.getByRole('heading', { name: products.title })).toBeVisible();
        await target(putAside(page, 'Krem', locale));
        await putAside(page, 'Krem', locale).click();
        await target(button(checkoutCopy[locale].order + ': Krem'));
        await target(button(t.visitProducts.saveForNext + ': Krem'));
        const delivery = button(bookingProductsWords[locale].delivery + ': Krem');
        if (shipping) await target(delivery);
        else await expect(delivery).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
    });
  }

test.describe('Empty visits', () => {
  test.use({ locale: 'ru', viewport: { width: 320, height: 844 }, isMobile: true });
  test('refreshes an empty list once and keeps empty pickup out of the list and details', async ({
    page,
  }) => {
    const t = DICTIONARIES.ru;
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'th-empty'));
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    const reply = (path: string, json: unknown) =>
      page.route('**/v1/client/' + path, (r) => r.fulfill({ json }));
    await reply('me', { email: 'th@example.test', locale: 'ru' });
    await reply('appointments?scope=past', { items: [] });
    await reply('waitlist', { items: [] });
    await reply('appointments/next/products', {
      reservations: [],
      available: [],
      canChange: false,
    });
    const next = {
      id: 'next',
      coupons: [],
      discountGrosze: 0,
      date: '2099-12-10',
      time: '10:00',
      start: '2099-12-10T09:00:00Z',
      end: '2099-12-10T09:30:00Z',
      status: 'confirmed',
      currency: 'PLN',
      timezone: 'Europe/Warsaw',
      salon: { slug: 'studio', name: 'Studio', addressLine: 'Prosta 1', city: 'Warszawa' },
      service: { name: 'Classic', durationMinutes: 30, priceGrosze: 8000 },
      staff: { displayName: 'Ola' },
    };
    await reply('appointments/next', next);
    await reply('appointments/next/photos', { items: [] });
    await reply('appointments/next/coupons', { available: [], applied: [] });
    let reads = 0;
    let booked = false;
    await page.route('**/v1/client/appointments?scope=upcoming', (r) => {
      reads++;
      return r.fulfill({ json: { items: booked ? [next] : [] } });
    });
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await enlargeText(page.getByText(t.visits.emptyUpcoming, { exact: true }));
    const refresh = page.getByRole('button', { name: t.visits.refresh, exact: true });
    await target(refresh);
    booked = true;
    const before = reads;
    await refresh.evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    const row = page.getByRole('button', { name: '10:00 Classic, Studio', exact: true });
    await expect(row).toBeVisible();
    await expect(page.getByRole('button', { name: t.visitProducts.title })).toHaveCount(0);
    const products = page.waitForResponse('**/v1/client/appointments/next/products');
    await row.click();
    expect((await products).ok()).toBe(true);
    await expect(page.getByText(/^Classic · Ola · 30 /)).toBeVisible();
    expect(reads).toBe(before + 1);
    await expect(page.getByText(visitProductsWords.ru.empty, { exact: true })).toHaveCount(0);
    await expect(page.getByText(t.visitProducts.title + ': 0')).toHaveCount(0);
  });
});
