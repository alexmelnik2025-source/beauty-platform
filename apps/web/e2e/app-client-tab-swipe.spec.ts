import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { expect, test, type CDPSession, type Page, type Route } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { enlargeText } from './app-audit-client-fixture';
import { closeWallet, openClientTab } from './client-tabs';
import { mockEmptyBasket, recentMarketSalons, salonStock } from './market-fixture';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const salon = { name: 'Salon HM', slug: 'salon-hm' };
const selected = (page: Page, name: string) =>
  expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');

async function drag(session: CDPSession, x: number, y: number, dx: number, dy = 0) {
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await move(session, x, y, dx, dy);
}
async function move(session: CDPSession, x: number, y: number, dx: number, dy = 0) {
  for (let i = 1; i <= 6; i++) {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x + (dx * i) / 6, y: y + (dy * i) / 6 }],
    });
  }
}
async function release(session: CDPSession) {
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function swipe(session: CDPSession, dx: number) {
  await drag(session, dx < 0 ? 290 : 50, 520, dx);
  await release(session);
}

test.beforeEach(async ({ page }) => {
  await recentMarketSalons(page, salon);
  await page.route('**/v1/**', (route) =>
    route.fulfill({ json: { items: [], orders: [], completed: 0 } }),
  );
  await mockEmptyBasket(page);
  await page.route('**/v1/public/locations/**/products', (route) =>
    route.fulfill({
      json: salonStock([
        { id: 'cream', name: 'Krem HM', available: true, priceGrosze: 1000, photoId: null },
      ]),
    }),
  );
});

test('a finger slides between roots, leaves the lens selected until release and skips Market details', async ({
  page,
}) => {
  const touch = await page.context().newCDPSession(page);
  await page.goto(app.url);
  await selected(page, pl.navigation.home);
  const search = page.getByRole('button', { name: homeWords('pl').search, exact: true });
  const { x: start, y, height } = (await search.boundingBox())!;
  const searchY = y + height / 2;
  await drag(touch, 290, searchY, -32);
  await release(touch);
  await selected(page, pl.navigation.home);
  await expect.poll(async () => (await search.boundingBox())!.x).toBeCloseTo(start, 0);
  await drag(touch, 290, searchY, -160);
  await expect.poll(async () => (await search.boundingBox())!.x).toBeLessThan(start - 90);
  await selected(page, pl.navigation.home);
  await release(touch);
  await selected(page, pl.navigation.market);
  await page.getByRole('button', { name: /^Krem HM,/ }).click();
  const back = page.getByRole('button', { name: pl.shop.backToShop, exact: true });
  await swipe(touch, -190);
  await selected(page, pl.navigation.market);
  await expect(back).toBeVisible();
  await back.click();
  await page.getByRole('button', { name: /^Koszyk$/ }).click();
  await swipe(touch, 190);
  await selected(page, pl.navigation.market);
  await page.getByRole('button', { name: 'Zamknij koszyk' }).click();
  await swipe(touch, -190);
  await selected(page, pl.appTitle);
  await swipe(touch, -190);
  await selected(page, pl.visits.profile);
  await swipe(touch, 190);
  await selected(page, pl.appTitle);
  await page.getByRole('button', { name: pl.signIn.confirm, exact: true }).click();
  const login = page.getByRole('tabpanel', { name: pl.appTitle, exact: true });
  await login.getByRole('textbox', { name: pl.signIn.email }).fill('draft@example.test');
  await openClientTab(page, 'profile');
  await expect(
    page
      .getByRole('tabpanel', { name: pl.visits.profile })
      .getByRole('textbox', { name: pl.signIn.email }),
  ).toHaveValue('draft@example.test');
});

test('a category rail and a vertical list keep their own gestures and scroll positions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 480 });
  await page.goto(app.url);
  const touch = await page.context().newCDPSession(page);
  const category = page.getByRole('button', { name: pl.specialty.barber, exact: true });
  const first = (await category.boundingBox())!;
  await drag(touch, 290, first.y + first.height / 2, -190);
  await release(touch);
  await expect.poll(async () => (await category.boundingBox())!.x).toBeLessThan(first.x - 20);
  await selected(page, pl.navigation.home);

  const search = page.getByRole('button', { name: homeWords('pl').search, exact: true });
  const top = (await search.boundingBox())!.y;
  await drag(touch, 190, 350, 8, -210);
  await release(touch);
  await expect.poll(async () => (await search.boundingBox())!.y).toBeLessThan(top - 60);
  await selected(page, pl.navigation.home);
  await openClientTab(page, 'market');
  await openClientTab(page, 'home');
  await expect.poll(async () => (await search.boundingBox())!.y).toBeLessThan(top - 60);
  expect((await category.boundingBox())!.x).toBeLessThan(first.x - 20);
});

for (const width of [320, 390]) {
  test.describe('sections at ' + width + ' px', () => {
    test.use({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
    test('swipes change only the root while tapped sections keep their selections', async ({
      page,
    }) => {
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'hm-session'));
      await page.route('**/v1/client/me', (route) =>
        route.fulfill({ json: { id: 'hm', email: 'hm@example.test', locale: 'pl' } }),
      );
      await page.goto(app.url);
      const touch = await page.context().newCDPSession(page);
      const search = page.getByRole('button', { name: homeWords('pl').search, exact: true });
      const { x, y, height } = (await search.boundingBox())!;
      await drag(touch, 290, y + height / 2, -190);
      expect((await search.boundingBox())!.x).toBe(x);
      await release(touch);
      await selected(page, pl.navigation.market);
      await openClientTab(page, 'visits');
      await enlargeText(page.getByRole('heading', { name: pl.visits.title, exact: true }), width);
      await selected(page, pl.visits.upcoming);
      const upcoming = page.getByRole('tab', { name: pl.visits.upcoming, exact: true });
      const box = (await upcoming.boundingBox())!;
      await drag(touch, box.x + box.width / 2, box.y + box.height / 2, 140);
      await release(touch);
      await selected(page, pl.navigation.market);
      await swipe(touch, -190);
      await selected(page, pl.visits.upcoming);
      await swipe(touch, -190);
      await selected(page, pl.visits.profile);
      await expect(page.getByRole('tab', { name: pl.bonuses.tab, exact: true })).toHaveAttribute(
        'aria-selected',
        'false',
      );
      await swipe(touch, 190);
      await selected(page, pl.appTitle);
      await selected(page, pl.visits.upcoming);
      await page.getByRole('tab', { name: visitCopy.pl.pastTab, exact: true }).click();
      await selected(page, visitCopy.pl.pastTab);
      await page.getByRole('tab', { name: visitCopy.pl.ordersTab, exact: true }).click();
      await selected(page, visitCopy.pl.ordersTab);
      await swipe(touch, -190);
      await selected(page, pl.visits.profile);
      await page.getByRole('tab', { name: pl.bonuses.tab, exact: true }).click();
      await selected(page, walletWords.pl.bonuses);
      await swipe(touch, -190);
      await selected(page, pl.visits.profile);
      await selected(page, walletWords.pl.bonuses);
      await closeWallet(page, 'pl');
      // At 320 px the swipe starts on a loading card. Replace it before the first move.
      let hold!: (route: Route) => void;
      const favorites = new Promise<Route>((resolve) => {
        hold = resolve;
      });
      await page.route('**/v1/client/favorites', hold, { times: 1 });
      await page.getByRole('tab', { name: pl.favorites.tab, exact: true }).click();
      await selected(page, pl.favorites.tab);
      await expect(page.getByRole('progressbar', { name: pl.loading })).toBeVisible();
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: 50, y: 520 }],
      });
      await (await favorites).fulfill({ json: { items: [] } });
      await expect(page.getByText(pl.favorites.empty, { exact: true })).toBeVisible();
      await move(touch, 50, 520, 190);
      await release(touch);
      await selected(page, pl.appTitle);
      await selected(page, visitCopy.pl.ordersTab);
      await swipe(touch, 190);
      await selected(page, pl.navigation.market);
    });
  });
}
