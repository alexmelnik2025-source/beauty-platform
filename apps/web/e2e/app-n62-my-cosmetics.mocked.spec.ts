import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-client/src/i18n';
import { pl } from '../../mobile-client/src/locales/pl';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { buyAgainReminderWords } from '../../mobile-client/src/screens/buyAgainWords';
import { marketHomeWords } from '../../mobile-client/src/screens/marketHomeWords';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { usedLabels } from '../../mobile-client/src/screens/usedLabels';
import { enlargeText } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { mockClientMarket, mockStoredBasket, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

const w = marketHomeWords.pl;
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 390, height: 900 }, isMobile: true, hasTouch: true });

const salon = { slug: 'studio', name: 'Studio L', city: 'Warszawa' };
const offer = (n: number, name: string, price: number) => ({
  productId: 'offer-' + n,
  marketOfferId: 'market-' + n,
  catalogProductId: 'card-' + n,
  name,
  brand: 'Gestalt',
  variantLabel: '100 ml',
  photoId: null,
  priceGrosze: price,
  currency: 'PLN',
  salon,
});
const paste = offer(1, 'Pasta matowa', 3995);
const shampoo = offer(2, 'Szampon', 4990);
const oil = offer(3, 'Olejek do brody', 4490);
const line = (o: ReturnType<typeof offer>, more = {}) => ({
  name: o.name,
  brand: o.brand,
  variantLabel: o.variantLabel,
  photoId: null,
  salon,
  at: '2026-12-04T12:00:00.000Z',
  timezone: 'Europe/Warsaw',
  offer: o,
  ...more,
});
const fromVisit = { appointmentId: 'past', staff: 'Nazar' };
const cosmetics = {
  used: [line(paste, fromVisit)],
  recommended: [line(shampoo, fromVisit), line(oil, { ...fromVisit, offer: null })],
  bought: [line(oil, { at: '2026-11-02T12:00:00.000Z' })],
  reminders: true,
};
const visit = {
  id: 'past',
  salon: { ...salon, addressLine: 'Prosta 1', postalCode: '00-001', state: null, phone: null },
  service: { id: 'cut', name: 'Strzyżenie', durationMinutes: 45, priceGrosze: 8000 },
  staff: { id: 'nazar', displayName: 'Nazar' },
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  status: 'completed',
  date: '2026-12-04',
  time: '13:00',
  start: '2026-12-04T12:00:00Z',
  end: '2026-12-04T12:45:00Z',
  changeableUntil: '2026-12-03T12:00:00Z',
  canChange: false,
  awaitingApproval: false,
  wishQuestions: { mood: false, drinks: [], note: false },
  canChangeWishes: false,
  wishes: { mood: null, drink: null, note: null },
  bookAgain: { slug: 'studio', serviceId: 'cut', staffId: 'nazar' },
  coupons: [],
  discountGrosze: 0,
  canRate: false,
};
const next = {
  ...visit,
  id: 'next',
  status: 'confirmed',
  date: '2099-01-09',
  start: '2099-01-09T14:30:00Z',
  end: '2099-01-09T15:15:00Z',
};

async function open(page: Page, upcoming: object[] = [], orders: object[] = []) {
  const reserved: string[] = [];
  const server = { soldOut: '', reserved };
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'n62'));
  await mockClientMarket(page, 'n62');
  await mockStoredBasket(page, [paste, shampoo, oil]);
  const reply = (path: string, json: object) =>
    page.route('**/v1/client/' + path, (r) => r.fulfill({ json }));
  await reply('me', { id: 'client', email: 'client@example.test', locale: 'pl' });
  await reply('me/contact', { name: 'Jan', phone: null });
  await reply('me/summary', { completed: 1, salons: 1, firstVisitAt: null, spent: [] });
  await reply('favorites', { items: [] });
  await reply('waitlist', { items: [] });
  await reply('market/favorites', { ids: [] });
  await reply('shop/orders', { orders });
  await reply('appointments?scope=upcoming*', { items: upcoming });
  await reply('appointments?scope=past*', { items: [visit] });
  await reply('appointments/past', visit);
  await reply('appointments/past/products/used', {
    currency: 'PLN',
    products: [],
    nextVisit: null,
    rebook: { serviceId: 'cut', staffId: 'nazar' },
  });
  await reply('cosmetics*', cosmetics);
  await reply('appointments/past/products/picks', {
    selection: {
      id: 'rec-1',
      staff: 'Nazar',
      slug: 'studio',
      country: 'PL',
      currency: 'PLN',
      items: [shampoo, paste, oil].map(({ salon: at, ...p }) => ({
        ...p,
        seller: 'Studio L',
        salon: at.name,
        city: at.city,
        comparisons: [],
      })),
    },
  });
  await page.route('**/v1/client/appointments/next/products', (r) => {
    const { productId } = r.request().postDataJSON() as { productId: string };
    if (productId === server.soldOut)
      return r.fulfill({ status: 409, json: { error: { code: 'OUT_OF_STOCK' } } });
    reserved.push(productId);
    return r.fulfill({
      json: { reservations: reserved.map((id) => ({ productId: id, status: 'reserved' })) },
    });
  });
  await page.route('**/v1/public/shop/products?*', (r) =>
    r.fulfill({ json: { products: [], total: 0, page: 1, pageSize: 24 } }),
  );
  await page.goto(app.url);
  return server;
}
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, ...(typeof name === 'string' && { exact: true }) });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test('used, recommended and bought are apart, and nothing is suggested', async ({ page }, info) => {
  await open(page);
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  await button(page, w.mine).click();
  await expect(heading(page, usedLabels.pl.title)).toBeVisible();
  await expect(page.getByText('100 ml · Nazar · wizyta 4 grudnia')).toBeVisible();
  const advice = heading(page, fill(w.picks, { staff: 'Nazar' }));
  await expect(advice).toBeVisible();
  await expect(page.getByText(w.earns)).toBeVisible();
  // Not on sale: it stays in the list, without a price and without a button.
  await expect(page.getByText(new RegExp(pl.shop.soldOut))).toBeVisible();
  await expect(button(page, w.add + ': Olejek do brody')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('mine.png') });

  await button(page, w.add + ': Szampon').click();
  await expect(button(page, marketWords.pl.added + ': Szampon')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  await enlargeText(advice);
  expect(await fits(page)).toBe(true);

  await button(page, w.bought).click();
  await expect(page.getByText('100 ml · kupione 2 listopada · Studio L')).toBeVisible();
  await expect(page.getByText('Pasta matowa')).toHaveCount(0);
  await button(page, w.saved).click();
  await expect(button(page, marketWords.pl.saved)).toHaveAttribute('aria-pressed', 'true');
});

async function openPicks(page: Page) {
  await openClientTab(page, 'visits');
  await page.getByRole('tab', { name: visitCopy.pl.pastTab, exact: true }).click();
  await button(page, '13:00 Strzyżenie, Studio L').click();
  const card = page.getByTestId('master-picks');
  await card.scrollIntoViewIfNeeded();
  return card;
}

test('the advice of a visit is put aside for the next one, only what is checked', async ({
  page,
}, info) => {
  const server = await open(page, [next]);
  const card = await openPicks(page);
  await expect(card.getByText(w.earns)).toBeVisible();
  for (const box of await card.getByRole('checkbox').all()) await expect(box).not.toBeChecked();
  await expect(card.getByRole('button', { name: /^Odłóż/ })).toHaveCount(0);
  await card.getByRole('checkbox', { name: /Szampon/ }).click();
  await card.getByRole('checkbox', { name: /Pasta/ }).click();
  const put = card.getByRole('button', { name: /^Odłóż na wizytę \(2\) · 89,85/ });
  await expect(put).toBeVisible();
  await page.screenshot({ path: info.outputPath('picks.png') });

  // The second one has just been sold: the first stays put aside, the second can be tried again.
  server.soldOut = 'offer-1';
  await put.click();
  await expect(card.getByText(/Szampon.*Odłożone na wizytę/)).toBeVisible();
  await expect(card.getByRole('alert')).toBeVisible();
  await expect(card.getByRole('checkbox', { name: /Pasta/ })).toBeChecked();
  server.soldOut = '';
  await card.getByRole('button', { name: /^Odłóż na wizytę \(1\)/ }).click();
  await expect(card.getByText(/Pasta.*Odłożone na wizytę/)).toBeVisible();
  expect(server.reserved).toEqual(['offer-2', 'offer-1']);
  await page.setViewportSize({ width: 320, height: 800 });
  await enlargeText(card.getByText(w.earns));
  expect(await fits(page)).toBe(true);
  await card.getByRole('button', { name: pl.visits.pushLater }).click();
  await expect(card).toHaveCount(0);
});

test('without a next visit the advice goes to the basket', async ({ page }) => {
  await open(page);
  const card = await openPicks(page);
  await card.getByRole('checkbox', { name: /Szampon/ }).click();
  await card.getByRole('button', { name: /^Do koszyka \(1\) · 49,90/ }).click();
  const basket = page.getByRole('dialog');
  await expect(basket).toContainText('Szampon');
  await expect(basket).not.toContainText('Pasta matowa');
});

test('the reminder to buy again is turned off where the purchases are', async ({ page }, info) => {
  await open(page);
  const asked: unknown[] = [];
  let fail = true;
  await page.route('**/v1/client/cosmetics/reminders', (r) => {
    const body = r.request().postDataJSON();
    asked.push(body);
    return fail ? r.fulfill({ status: 503, json: {} }) : r.fulfill({ json: body });
  });
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  await button(page, w.mine).click();
  await button(page, w.bought).click();
  const reminder = page.getByRole('switch', { name: buyAgainReminderWords.pl.remind });
  await expect(reminder).toBeChecked();
  await page.screenshot({ path: info.outputPath('reminder.png') });
  await reminder.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(reminder).toBeChecked();
  fail = false;
  await reminder.click();
  await expect(reminder).not.toBeChecked();
  expect(asked).toEqual([{ reminders: false }, { reminders: false }]);
  await page.setViewportSize({ width: 320, height: 800 });
  await enlargeText(page.getByText(buyAgainReminderWords.pl.hint));
  expect(await fits(page)).toBe(true);
});

test('a finished Market order is bought again at today’s price, into the basket only', async ({
  page,
}, info) => {
  const item = { name: 'Szampon', quantity: 2, unitPriceGrosze: 3000 };
  const order = {
    id: '0f0f0f0f-0000-4000-8000-000000000065',
    salonName: 'Studio L',
    salonSlug: 'studio',
    salonAddress: 'Prosta 1, Warszawa',
    status: 'delivered',
    paymentMethod: 'at_salon',
    pickupAt: '2026-12-04T12:00:00Z',
    pickupTimezone: 'Europe/Warsaw',
    currency: 'PLN',
    items: [
      { ...item, productId: shampoo.productId },
      { ...item, name: 'Wosk', quantity: 1, productId: 'gone' },
    ],
    totalGrosze: 9000,
    shippingGrosze: 0,
    createdAt: '2026-12-01T12:00:00Z',
  };
  await open(page, [], [order]);
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /orders|shop/.test(r.url())) writes.push(r.url());
  });
  await page.route('**/v1/public/locations/studio/products*', (r) =>
    r.fulfill({
      json: salonStock([
        {
          id: shampoo.productId,
          marketOfferId: shampoo.marketOfferId,
          name: shampoo.name,
          brand: shampoo.brand,
          category: 'hair_care',
          available: true,
          priceGrosze: shampoo.priceGrosze,
        },
      ]),
    }),
  );
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  await button(page, /^Zamówienia/).click();
  await button(page, /0F0F0F0F|Szampon|Studio L/)
    .first()
    .click();
  const again = button(page, /^Kup ponownie/);
  await again.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('order-again.png') });
  await again.click();
  const basket = page.getByRole('dialog');
  await expect(basket).toContainText('Szampon');
  await expect(basket).toContainText(/49,90/);
  await expect(basket).toContainText('Nie ma już w sprzedaży: Wosk.');
  expect(writes).toEqual([]);
});
