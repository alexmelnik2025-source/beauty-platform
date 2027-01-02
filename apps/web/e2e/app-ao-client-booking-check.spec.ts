import { expect, test, type Locator, type Route } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const base = '**/v1/public/locations/studio-nz';
const t = DICTIONARIES.pl;
const b = t.book;

async function fits(element: Locator, width: number) {
  await expect(element).toBeVisible();
  expect(
    await element.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return Math.max(
        -rect.left,
        rect.right - document.documentElement.clientWidth,
        el.scrollWidth - el.clientWidth,
        el.scrollHeight - el.clientHeight,
      );
    }),
  ).toBeLessThanOrEqual(1);
  expect(
    await element.page().evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(width);
}

for (const width of [320, 390]) {
  test.describe(width + 'px at 130%', () => {
    test.use({ viewport: { width, height: 750 } });
    test('no eligible specialist or availability query', async ({ page }) => {
      const { path, service } = await mockBookingSteps(page);
      await page.route(base, (r) =>
        r.fulfill({
          json: {
            slug: 'studio-nz',
            name: 'Studio NZ',
            currency: 'PLN',
            timezone: 'Europe/Warsaw',
            services: [service],
            categories: [],
            staff: [],
          },
        }),
      );
      let requests = 0;
      await page.route(base + '/availability?*', (r) => {
        requests++;
        return r.fallback();
      });
      await page.goto(app.url + path);
      await enlargeText(page.getByRole('heading', { name: b.chooseMaster }), width);
      await fits(page.getByRole('status').filter({ hasText: b.noStaffForService }), width);
      await expect(page.getByText(b.anyMaster, { exact: false })).toHaveCount(0);
      await expect(page.getByRole('button', { name: b.next, exact: true })).toBeDisabled();
      expect(requests).toBe(0);
    });

    test('empty schedule after a network retry', async ({ page }) => {
      const { path } = await mockBookingSteps(page);
      await page.route(base, (r) => r.abort('connectionreset'), { times: 1 });
      await page.route(base + '/availability?*', (r) => r.fulfill({ json: { slots: [] } }));
      await page.goto(app.url + path);
      const error = page.getByRole('alert');
      await expect(error).toHaveText(t.error.network);
      await enlargeText(error, width);
      await fits(error, width);
      await page.getByRole('button', { name: t.retry }).click();
      await page.getByRole('button', { name: /^Dowolny specjalista,/ }).click();
      await fits(page.locator('[aria-live="polite"]').filter({ hasText: b.noSlotsAtAll }), width);
      await expect(page.getByRole('button', { name: b.next, exact: true })).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
    });

    test('numbered steps and one confirmation for two rapid taps', async ({ page }) => {
      const { path, slot, service, staff } = await mockBookingSteps(page, '11:00', {
        mood: false,
        note: false,
        drinks: [],
      });
      const appointments = '**/v1/client/appointments';
      const past = {
        id: 'past',
        start: '2027-01-01T10:00:00Z',
        status: 'completed',
        salon: { slug: 'studio-nz' },
      };
      await page.route(appointments + '?scope=past', (r) => r.fulfill({ json: { items: [past] } }));
      const products = ['Wosk modelujący', 'Olejek'].map((name, id) => ({
        id: String(id),
        name,
        priceGrosze: 4200,
        available: true,
        reservedForNext: false,
      }));
      await page.route(appointments + '/past/products/used', (r) =>
        r.fulfill({ json: { currency: 'PLN', products } }),
      );
      await page.route(base + '/products', (r) =>
        r.fulfill({ json: { currency: 'PLN', products, fulfillment: ['pickup_at_salon'] } }),
      );
      const requests: Route[] = [];
      await page.route('**/v1/client/holds/nz/confirm', (r) => {
        requests.push(r);
      });
      await page.goto(app.url + path);
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      const footer = page.getByTestId('booking-step-footer');
      async function step(n: number, title: string) {
        const current = page.getByText('Krok ' + n + ' z 4', { exact: true });
        await expect(current).toBeVisible();
        await fits(current, width);
        await fits(page.getByRole('heading', { name: title, exact: true }), width);
        await fits(footer, width);
        // The time is chosen only by the client: that step has no button.
        if (n === 2) await expect(footer.getByRole('button')).toHaveCount(0);
        else await expect(footer.getByRole('button')).toBeInViewport();
        await expect(button(t.salon.closePhoto)).toBeVisible();
      }
      await enlargeText(page.getByRole('heading', { name: b.chooseMaster }), width);
      await step(1, b.chooseMaster);
      await button(/^Ola,.*80\s*zł/).click();
      await step(2, b.pickTime);
      await fits(button(slot.time), width);
      expect(
        await button(slot.time)
          .getByText(slot.time, { exact: true })
          .evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getClientRects().length;
          }),
      ).toBe(1);
      await button(slot.time).click();
      await step(3, b.yourVisit);
      await page.getByLabel('Imię i nazwisko', { exact: true }).fill('Anna Nowak');
      await page.getByLabel('Telefon', { exact: true }).fill('600100200');
      await button(b.next).click();
      await step(4, b.summary);
      const product = page.getByRole('group', { name: 'Wosk modelujący' });
      // The products wait behind their row until the client asks for them.
      await expect(product).toHaveCount(0);
      const row = page.getByTestId('summary-products');
      await fits(row, width);
      await row.click();
      await fits(product, width);
      await fits(product.getByText(/^42\s*zł$/), width);
      const add = button(t.visitProducts.reserve + ': Wosk modelujący');
      await add.click();
      await expect(product.getByText('1', { exact: true })).toBeVisible();
      await button('Zmniejsz ilość: Wosk modelujący').click();
      await expect(product.getByText('1', { exact: true })).toHaveCount(0);
      await expect(add).toBeEnabled();
      const reserve = button(b.reserve);
      await reserve.evaluate((el) => {
        (el as HTMLElement).click();
        (el as HTMLElement).click();
      });
      await expect(reserve).toBeDisabled();
      await expect(reserve).toHaveAttribute('aria-busy', 'true');
      await expect.poll(() => requests.length).toBe(1);
      await requests[0]!.fulfill({
        json: {
          manageToken: 'ao',
          appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
        },
      });
      await expect(page.getByRole('heading', { name: b.doneTitle })).toBeVisible();
      expect(requests).toHaveLength(1);
    });
  });
}
