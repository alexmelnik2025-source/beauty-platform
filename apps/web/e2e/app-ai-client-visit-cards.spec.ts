import { expect, test, type Locator, type Page } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { visitCardWords } from '../../mobile-client/src/screens/visitCardWords';
import { enlargeText } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const base = '**/v1/client/appointments/ai';
const empty = {
  currency: 'PLN',
  canChange: false,
  reservations: [],
  available: [],
  totalGrosze: 0,
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openVisit(page: Page, width: number, cancelled: boolean) {
  await page.setViewportSize({ width, height: 844 });
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ai'));
  const date = cancelled ? '2025-12-10' : '2099-12-10';
  const visit = {
    id: 'ai',
    date,
    time: '10:00',
    start: date + 'T09:00:00Z',
    end: date + 'T09:30:00Z',
    status: cancelled ? 'cancelled' : 'confirmed',
    canChange: false,
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    salon: { name: 'Salon AI', slug: 'ai', addressLine: 'Prosta 1', city: 'Warszawa' },
    staff: { id: 'ola', displayName: 'Aleksandra'.repeat(6) },
    service: { id: 'cut', name: 'Strzyżenie', priceGrosze: 6000, durationMinutes: 30 },
    bookAgain: { slug: 'ai', serviceId: 'cut', staffId: 'ola' },
    coupons: [],
    discountGrosze: 0,
  };
  const reply = (path: string, json: unknown) =>
    page.route('**/v1/client/' + path, (route) => route.fulfill({ json }));
  await reply('me', { email: 'ai@example.test', locale: 'pl' });
  await reply('me/summary', { completed: 0, salons: 0, firstVisitAt: null, spent: [] });
  await reply('me/contact', { name: null, phone: null });
  await reply('waitlist', { items: [] });
  await reply('appointments?scope=upcoming', { items: cancelled ? [] : [visit] });
  await reply('appointments?scope=past', { items: cancelled ? [visit] : [] });
  await reply('appointments/ai', visit);
  await reply('appointments/ai/photos', { items: [] });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await enlargeText(page.getByRole('heading', { name: pl.visits.title, exact: true }), width);
  if (cancelled) await page.getByRole('tab', { name: 'Minione', exact: true }).click();
  await button(page, '10:00 Strzyżenie, Salon AI').click();
  await fits(
    cancelled
      ? page.getByText(visit.staff.displayName, { exact: true })
      : page.getByText(new RegExp(`· ${visit.staff.displayName} ·`)),
  );
}

async function fits(target: Locator) {
  await expect(target).toBeVisible();
  expect(
    await target.evaluate((el) => {
      const { left, right } = el.getBoundingClientRect();
      const root = document.documentElement;
      return (
        left >= -1 &&
        right <= root.clientWidth + 1 &&
        root.scrollWidth === root.clientWidth &&
        [el, ...el.querySelectorAll('*')].every(
          (node) =>
            !node.clientWidth ||
            (node.scrollWidth <= node.clientWidth + 1 &&
              node.scrollHeight <= node.clientHeight + 1),
        )
      );
    }),
  ).toBe(true);
}

async function twice(target: Locator) {
  await expect(target).toBeEnabled();
  await target.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
}

for (const width of [320, 390]) {
  test(`calendar retries a failed or empty link once at ${width}px / 130%`, async ({ page }) => {
    let calls = 0;
    await page.route(base + '/products', (route) => route.fulfill({ json: empty }));
    await page.route(base + '/calendar-link', (route) => {
      calls++;
      if (calls === 1) return route.abort('internetdisconnected');
      return route.fulfill({ json: { url: calls === 2 ? '  ' : app.url + '/visit.ics' } });
    });
    await openVisit(page, width, false);
    await page.evaluate(() => {
      window.open = (url) => {
        document.documentElement.dataset.opened = String(url);
        return window;
      };
    });
    const calendar = button(page, visitCardWords.pl.calendar);
    const alert = page.getByRole('alert');
    for (const message of [pl.error.network, 'Link do kalendarza jest niedostępny.']) {
      await twice(calendar);
      await expect(alert).toHaveText(message);
      await fits(calendar);
      await fits(alert);
      expect(await page.locator('html').getAttribute('data-opened')).toBeNull();
    }
    await twice(calendar);
    await expect(page.locator('html')).toHaveAttribute('data-opened', app.url + '/visit.ics');
    await expect(alert).toHaveCount(0);
    await fits(page.getByRole('status'));
    expect(calls).toBe(3);
  });

  for (const hasProducts of [true, false]) {
    test(`cancelled visit with products=${hasProducts} at ${width}px / 130%`, async ({ page }) => {
      const name = 'OdżywkaRegenerująca'.repeat(5);
      const product = {
        id: 'row',
        productId: 'oil',
        name,
        quantity: 2,
        status: 'reserved',
        totalGrosze: 123456,
      };
      let reads = 0;
      await page.route(base + '/products', (route) =>
        ++reads === 1
          ? route.abort('internetdisconnected')
          : route.fulfill({
              json: hasProducts
                ? { ...empty, reservations: [product], totalGrosze: product.totalGrosze }
                : empty,
            }),
      );
      await openVisit(page, width, true);
      const regular = button(page, pl.visit.bookAgain);
      await expect(page.getByRole('alert')).toHaveText(pl.error.network);
      await expect(regular).toHaveCount(0);
      await twice(button(page, pl.retry));
      const card = page.getByRole('region', { name: pl.visitProducts.moveTitle });
      if (hasProducts) {
        await expect(card).toContainText(name + ' × 2');
        await fits(card);
        await fits(button(page, pl.visitProducts.moveBook));
        await expect(regular).toHaveCount(0);
      } else {
        await fits(regular);
        await expect(page.getByText(pl.visitProducts.title)).toHaveCount(0);
        await expect(card).toHaveCount(0);
      }
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(reads).toBe(2);
    });
  }
}
