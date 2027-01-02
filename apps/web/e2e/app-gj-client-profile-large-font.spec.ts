import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) =>
    r.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
  );
});
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function doubleText(sample: Locator) {
  await expect(sample).toBeVisible();
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await sample.page().addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expect.poll(size).toBeCloseTo(normal * 2, 1);
}

async function fits(item: Locator) {
  await item.scrollIntoViewIfNeeded();
  await expect(item).toBeInViewport({ ratio: 1 });
  const issue = await item.evaluate((el) => {
    const box = el.getBoundingClientRect();
    if (
      innerWidth !== 320 ||
      document.documentElement.scrollWidth !== 320 ||
      box.left < -1 ||
      box.right > 321
    )
      return 'page width';
    if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      return 'clipped content';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const lines: DOMRect[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (
          line.left < box.left - 1 ||
          line.right > box.right + 1 ||
          line.top < box.top - 1 ||
          line.bottom > box.bottom + 1 ||
          lines.some(
            (other) =>
              other.left < line.right - 1 &&
              other.right > line.left + 1 &&
              other.top < line.bottom - 1 &&
              other.bottom > line.top + 1,
          )
        )
          return node.textContent;
        lines.push(line);
      }
    }
    return null;
  });
  expect(issue, item.toString()).toBeNull();
}
async function tap(item: Locator) {
  await fits(item);
  const box = (await item.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await item.click();
}

const salon = {
  slug: 'studio',
  name: 'Studio Aleksandry Kowalskiej',
  addressLine: 'Aleja Niepodległości 123',
  city: 'Warszawa',
  postalCode: '00-001',
};
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'gj'));
  const reply = (path: string, json: unknown) =>
    page.route('**/v1/client/' + path, (r) => r.fulfill({ json }));
  await reply('me', {
    id: 'gj',
    email: 'gj@example.test',
    locale: 'pl',
    receiveVisitSummary: true,
  });
  await reply('market', {
    countries: [
      {
        country: 'PL',
        currency: 'PLN',
        name: 'Polska',
        phonePrefix: '+48',
        addressFields: ['street', 'postalCode', 'city'],
      },
    ],
    selection: null,
  });
  await reply('favorites', { items: [salon] });
  await reply('loyalty', {
    items: [
      {
        organization: { id: 'gj', name: salon.name },
        balance: 120,
        enabled: true,
        coupons: [],
        history: [],
        bonuses: [],
        tier: { current: { name: 'Platyna' }, next: null },
      },
    ],
  });
  await reply('shop/orders', {
    orders: [
      {
        id: 'gj123456',
        salonName: salon.name,
        status: 'accepted',
        currency: 'PLN',
        totalGrosze: 3500,
        items: [{ name: 'Serum nawilżające', quantity: 1, unitPriceGrosze: 3500 }],
      },
    ],
  });
  await page.goto(app.url);
});
test('settings and Market address at 200%', async ({ page }) => {
  await openClientTab(page, 'profile');
  await doubleText(page.getByText(t.language, { exact: true }));
  await fits(button(page, t.language));
  await tap(button(page, t.discovery.settings));
  await fits(page.getByText(t.visits.downloadDataHint));
  await tap(button(page, 'Wybierz kraj'));
  await tap(button(page, 'Polska'));
  await tap(button(page, 'Adres'));
  const street = page.getByRole('textbox', { name: t.shipping.street, exact: true });
  await street.fill('Polna 12');
  await fits(street);
  await fits(button(page, 'Zapisz'));
});
for (const section of [t.bonuses, t.favorites]) {
  test(section.tab + ' at 200%', async ({ page }) => {
    await openClientTab(page, 'profile');
    await page.getByRole('tab', { name: section.tab }).click();
    await doubleText(page.getByRole('heading', { name: salon.name }));
    await fits(page.getByRole('heading', { name: salon.name }));
    if (section === t.bonuses) {
      await fits(page.getByText(t.bonuses.appOnly));
      const level = page.getByText('★ Platyna');
      await expect(level).toHaveCSS('white-space', /^pre-(line|wrap)$/);
      await fits(level);
    } else {
      await fits(page.getByText(/Aleja Niepodległości/));
      await tap(button(page, t.catalog.more));
    }
  });
}
test('Market order and products at 200%', async ({ page }) => {
  await openClientTab(page, 'market');
  // The Market home has one line that opens the orders.
  const tab = page.getByRole('button', { name: 'Zamówienia (1)', exact: true });
  // Switching from grid to list remounts the catalog header, including the orders line.
  await doubleText(page.getByRole('heading', { name: 'Market', exact: true }));
  await expect(page.getByLabel(t.shop.search, { exact: true })).toHaveCSS('flex-basis', '80%');
  await tap(tab);
  await tap(page.getByRole('button', { name: new RegExp(salon.name) }));
  await tap(page.getByRole('button', { name: /35/ }));
  await fits(page.getByText('Serum nawilżające'));
});
test('empty favorites link opens the catalog at 200%', async ({ page }) => {
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
  await openClientTab(page, 'profile');
  await page.getByRole('tab', { name: t.favorites.tab }).click();
  const empty = page.getByText(t.favorites.empty, { exact: true });
  await doubleText(empty);
  await fits(empty);
  await tap(button(page, t.catalog.title));
  await expect(empty).toBeHidden();
});
