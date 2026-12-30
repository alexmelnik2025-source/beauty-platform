import { expect, test, type Route, type Locator } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { cartText, marketText } from '../../mobile-client/src/shop';
import {
  mockCartSchedule,
  mockMarketSalon,
  recentMarketSalons,
  salonStock,
} from './market-fixture';
import { serveApp } from './mobile-app';

test.use({
  viewport: { width: 320, height: 720 },
  locale: 'pl-PL',
  isMobile: true,
  hasTouch: true,
});
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

test('pickup and the last removal remain readable at 320px with double text', async ({ page }) => {
  const salon = { name: 'Studio', slug: 'studio' };
  await recentMarketSalons(page, salon);
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await mockMarketSalon(page, salon);
  await mockCartSchedule(page, salon.slug);
  await page.route('**/v1/public/locations/studio/products', (r) =>
    r.fulfill({
      json: {
        ...salonStock([
          { id: 'oil', name: 'Serum', category: 'hair_care', available: true, priceGrosze: 3500 },
        ]),
        fulfillment: ['pickup_at_salon', 'shipping'],
        shippingPriceGrosze: 1500,
      },
    }),
  );
  await page.goto(app.url);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  await button(pl.shop.all).click();
  await button('Dodaj do koszyka: Serum, Studio').click();
  const open = button('Koszyk, 1');
  const close = button(cartText.pl.close);
  const stock = '**/v1/public/locations/studio/products';
  let receive!: (route: Route) => void;
  const pending = new Promise<Route>((resolve) => {
    receive = resolve;
  });
  await page.route(stock, receive, { times: 1 });
  await open.click();
  const late = await pending;
  await close.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await late.fulfill({ json: salonStock([]) });
  await open.click();
  const sheet = page.getByRole('dialog');
  const pickup = button(cartText.pl.pickup);
  await expect(pickup).toBeVisible();
  await page.addStyleTag({
    content: 'html {font-size: 200% !important} * {-webkit-text-size-adjust: 200% !important}',
  });
  await expect(pickup).toHaveAttribute('aria-pressed', 'true');
  await pickup.dblclick();
  await expect(sheet.getByText('35 zł', { exact: true }).first()).toBeVisible();
  const empty = sheet.getByRole('status').filter({ hasText: marketText.pl.empty });
  const remove = button(marketText.pl.remove + ': Serum, Studio');
  async function checkLayout(control: Locator) {
    await expect(control).toBeVisible();
    await control.scrollIntoViewIfNeeded();
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    if (control !== empty) expect(box.height).toBeGreaterThanOrEqual(44);
    expect(
      await control.evaluate(
        (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
      ),
    ).toBe(true);
  }
  for (const control of [pickup, close, remove]) await checkLayout(control);
  await remove.click();
  await checkLayout(empty);
  await expect(pickup).toHaveCount(0);
  await close.click();
  await expect(sheet).toHaveCount(0);
});
