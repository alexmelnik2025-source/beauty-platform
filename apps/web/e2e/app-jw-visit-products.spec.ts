import { openClientTab } from './client-tabs';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { test, expect, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const base = '**/v1/client/appointments';
const card = base + '/visit';
const name = 'Profesjonalna intensywnie regenerująca maska do włosów';
const hidden = 'Ukryty olejek';
const expired = 'Wygasła rezerwacja';
const reservation = {
  id: 'old',
  name: expired,
  quantity: 1,
  productId: 'old',
  totalGrosze: 500,
  status: 'expired',
};
const empty = {
  currency: 'PLN',
  reservations: [],
  canChange: false,
  available: [],
  totalGrosze: 0,
};
const rebook = { slug: 'jw', serviceId: 'cut', staffId: 'ola' };
const reply = (page: Page, path: string, json: unknown) =>
  page.route(path, (route) => route.fulfill({ json }));

async function history(
  page: Page,
  status: 'cancelled' | 'completed',
  locale: keyof typeof DICTIONARIES,
) {
  const visit = {
    id: 'visit',
    status,
    start: '2026-01-03T09:00:00Z',
    date: '2026-01-03',
    time: '10:00',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    salon: { name: 'Salon JW', slug: 'jw', city: 'Warszawa', addressLine: '' },
    service: { id: 'cut', name: 'Cięcie', durationMinutes: 30, priceGrosze: 5000 },
    staff: { id: 'ola', displayName: 'Ola' },
    coupons: [],
    discountGrosze: 0,
    bookAgain: rebook,
  };
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'jw-client'));
  await reply(page, '**/v1/client/me', { email: 'jw@example.test', locale });
  await reply(page, '**/v1/client/me/summary', {
    completed: 1,
    salons: 1,
    spent: [],
    firstVisitAt: null,
  });
  await reply(page, '**/v1/client/waitlist', { items: [] });
  await reply(page, base + '?scope=upcoming', { items: [] });
  await reply(page, base + '?scope=past', { items: [visit] });
  await reply(page, card, visit);
  await reply(page, card + '/photos', { items: [] });
  await reply(page, card + '/review', { canReview: false, review: null });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.getByRole('tab', { name: visitCopy[locale].pastTab }).click();
  return page.getByRole('button', { name: /Cięcie, Salon JW/ });
}

for (const width of [320, 1280]) {
  test(
    'used products refresh an empty visit and retry the selected pickup at ' + width,
    async ({ page }) => {
      // Scale Expo text at a fixed width before resizing to the test viewport.
      await page.setViewportSize({ width: 320, height: 844 });
      const t = DICTIONARIES.pl;
      const s = t.visitProducts;
      await reply(page, card + '/products', { ...empty, reservations: [reservation] });
      let items = false;
      let ordered = false;
      const product = {
        id: 'mask',
        name,
        priceGrosze: 4200,
        available: true,
        reservedForNext: false,
      };
      const used = () => ({
        rebook,
        currency: 'PLN',
        nextVisit: null,
        products: items
          ? [
              { ...product, ...(ordered && { pickupStatus: 'reserved' }) },
              { ...product, id: 'hidden', name: hidden, available: false },
            ]
          : [],
      });
      await page.route(card + '/products/used', (r) => r.fulfill({ json: used() }));
      let posts = 0;
      await page.route(card + '/products/pickup', (r) => {
        expect(r.request().postDataJSON()).toEqual({ productId: 'mask', quantity: 1 });
        if (++posts === 1) return r.abort('connectionreset');
        ordered = true;
        return r.fulfill({ json: used() });
      });
      const open = await history(page, 'completed', 'pl');
      await enlargeText(open.getByText('Cięcie', { exact: true }));
      await page.setViewportSize({ width, height: 844 });
      const read = page.waitForResponse(card + '/products/used');
      await open.click();
      await (await read).finished();
      const usedCard = page.getByRole('region', { name: s.usedTitle });
      await expect(usedCard).toHaveCount(0);
      await expect(page.getByTestId('visit-products')).toContainText(s.statusExpired);
      await page.getByRole('button', { name: t.visit.back }).click();
      items = true;
      await open.click();
      await expect(usedCard.getByRole('button', { name: s.buy + ': ' + hidden })).toHaveCount(0);
      await expect(
        usedCard.getByRole('button', { name: s.saveForNext + ': ' + hidden }),
      ).toBeDisabled();
      const buy = usedCard.getByRole('button', { name: s.buy + ': ' + name });
      await buy.click();
      const pickup = usedCard.getByRole('button', { name: s.orderForPickup + ': ' + name });
      const box = (await pickup.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(
        await usedCard.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await pickup.click();
      await expect(usedCard.getByRole('alert')).toHaveText(t.error.network);
      await usedCard
        .getByRole('button', { name: t.retry + ': ' + s.orderForPickup + ': ' + name })
        .click();
      await expect(usedCard.getByRole('status').filter({ hasText: s.pickupOrdered })).toBeVisible();
      expect(posts).toBe(2);
    },
  );
}

for (const locale of ['pl', 'en', 'ru', 'uk', 'tr', 'sq'] as const) {
  test('cancelled visit offers the distinct active rows in ' + locale, async ({ page }) => {
    const s = DICTIONARIES[locale].visitProducts;
    const active = {
      ...reservation,
      id: 'one',
      productId: 'mask',
      name,
      quantity: 2,
      status: 'reserved',
    };
    await reply(page, card + '/products', {
      ...empty,
      reservations: [reservation, active, active, { ...active, id: 'two', quantity: 1 }],
    });
    const open = await history(page, 'cancelled', locale);
    await open.click();
    const move = page.getByRole('region', { name: s.moveTitle });
    await expect(move.getByText(name + ' × 2', { exact: true })).toHaveCount(1);
    await expect(move.getByText(name, { exact: true })).toBeVisible();
    await expect(move).not.toContainText(expired);
    await expect(move.getByRole('button', { name: s.moveBook })).toBeEnabled();
  });
}
