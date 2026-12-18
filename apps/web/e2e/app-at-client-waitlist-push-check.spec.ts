import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { waitlistOfferWords } from '../../mobile-client/src/screens/waitlistOfferWords';
import { waitlistWords } from '../../mobile-client/src/screens/waitlistWords';
import { windowControls } from './waitlist-window-controls';
import { enlargeText } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function fits(item: Locator, min = 0) {
  await expect(item).toBeVisible();
  const problems = await item.evaluate((el, size) => {
    const box = el.getBoundingClientRect();
    const clipped = [el, ...el.querySelectorAll('*')].filter(
      (node) =>
        node.clientWidth &&
        (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1),
    );
    return {
      small: box.width < size || box.height < size,
      outside:
        box.left < -1 ||
        box.right > innerWidth + 1 ||
        document.documentElement.scrollWidth > innerWidth,
      clipped: clipped.map((node) => node.textContent),
    };
  }, min);
  expect(problems, item.toString()).toEqual({ small: false, outside: false, clipped: [] });
}

const date = '2027-01-15';
const salon = { slug: 'studio', name: 'Studio AT', timezone: 'Europe/Warsaw' };
for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  const t = DICTIONARIES[locale];
  const words = waitlistOfferWords[locale];
  for (const width of [320, 390]) {
    test.describe(`AT · ${locale} · ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 740 }, isMobile: true });
      test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date(date + 'T08:00:00Z'));
        await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'at-test'));
        await page.route('**/v1/**', (route) =>
          route.fulfill({
            json: new URL(route.request().url()).pathname.endsWith('/client/me')
              ? { id: 'at', email: 'at@example.test', locale }
              : { items: [], openNowCount: 0 },
          }),
        );
      });
      test('links the server error to the start time at 130%', async ({ page }) => {
        const service = {
          id: '00000000-0000-4000-8000-000000000001',
          name: 'Strzyżenie',
          priceGrosze: 7000,
          priceFromGrosze: 7000,
          priceToGrosze: 7000,
          durationMinutes: 30,
        };
        const staff = {
          id: 'ola',
          displayName: 'Ola',
          serviceIds: [service.id],
          languages: [],
          prices: [],
        };
        const base = '**/v1/public/locations/studio';
        await page.route(base, (route) =>
          route.fulfill({
            json: {
              name: 'Studio',
              slug: 'studio',
              currency: 'PLN',
              timezone: 'Europe/Warsaw',
              services: [service],
              staff: [staff],
            },
          }),
        );
        await page.route(base + '/availability?*', (route) =>
          route.fulfill({
            json: {
              durationMinutes: 45,
              slots: [],
            },
          }),
        );

        await page.route('**/v1/client/waitlist/locations/studio', (route) =>
          route.fulfill({
            status: 400,
            json: { error: { code: 'VALIDATION_ERROR', details: [{ path: 'windowFrom' }] } },
          }),
        );
        await page.goto(app.url + '/' + locale + '/b/studio?service=' + service.id);
        await page.getByRole('button', { name: t.waitlist.open }).click();
        const panel = page.getByRole('region', { name: t.waitlist.title });
        const lead = panel.getByText(waitlistWords[locale].lead);
        await enlargeText(lead, width);
        await fits(lead);
        const hours = windowControls(panel, locale);
        await fits(hours.toggle, 44);
        await hours.toggle.check();
        await fits(hours.from, 44);
        await fits(hours.to, 44);
        const name = panel.getByRole('textbox', { name: t.book.name });
        const day = panel
          .getByRole('button', { name: new RegExp('^' + t.waitlist.wait + ':') })
          .first();
        await fits(day, 44);
        await day.click();
        await expect(name).toHaveAccessibleDescription('! ' + t.waitlist.nameNeeded);
        await name.fill('Anna');
        await day.click();
        await expect(hours.from).toHaveAccessibleDescription(hours.error);
        await expect(hours.from).toBeFocused();
        await expect(hours.to).toHaveAttribute('aria-invalid', 'false');
        await fits(panel.getByRole('alert'));
      });
      test('keeps the phone after a network error and expires the offer at 30 minutes at 130%', async ({
        page,
      }) => {
        const offer = {
          date,
          time: '12:00',
          expiresAt: date + 'T08:30:00Z',
          durationMinutes: 30,
          staffName: 'Ola',
          needsPhone: true,
        };
        await page.route('**/v1/client/waitlist', (route) =>
          route.fulfill({
            json: {
              items: [
                {
                  id: 'slot',
                  date,
                  salon,
                  serviceName: 'Cut',
                  staffName: null,
                  status: 'offered',
                  offer,
                },
              ],
            },
          }),
        );
        const writes: unknown[] = [];
        await page.route('**/v1/client/waitlist/slot/confirm', (route) => {
          writes.push(route.request().postDataJSON());
          return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } });
        });
        await page.goto(app.url);
        await openClientTab(page, 'visits');
        const timer = page.getByText(fill(words.offerLeft, { min: '30' }));
        await enlargeText(timer, width);
        await fits(timer);
        await fits(page.getByText(t.visits.emptyUpcoming));
        await fits(page.getByText(words.offerCard.split('{day}')[0]!, { exact: false }));
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const phone = page.getByRole('textbox', { name: t.book.phone });
        await fits(phone, 44);
        await fits(button(words.confirm), 44);
        await fits(button(words.decline), 44);
        await button(words.confirm).click();
        await expect(phone).toHaveAccessibleDescription('! ' + t.book.badPhone);
        await expect(phone).toBeFocused();
        await phone.fill('600 111 222');
        await button(words.confirm).click();
        await fits(page.getByText(t.error.network));
        await expect(phone).toHaveValue('600 111 222');
        const retry = button(t.retry + ': ' + words.confirm);
        await fits(retry, 44);
        await retry.click();
        await expect(retry).toBeEnabled();
        await page.clock.setFixedTime(new Date(offer.expiresAt));
        await fits(page.getByText(words.offerGone));
        await expect(phone).toHaveCount(0);
        await expect(button(words.decline)).toHaveCount(0);
        expect(writes).toEqual([{ phone: '+48600111222' }, { phone: '+48600111222' }]);
      });
    });
  }
}
