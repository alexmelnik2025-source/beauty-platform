import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { mockBookingAccount } from './booking-account';
import { serveApp } from './mobile-app';

const services = [
  'Koloryzacja z modelowaniem',
  'Grzywka',
  'Mycie',
  'Stylizacja',
  'Regeneracja włosów',
].map((name, i) => ({
  id: String(i),
  name,
  durationMinutes: 45,
  priceGrosze: 8000,
  priceFromGrosze: 8000,
  priceToGrosze: i === 0 ? 12000 : 8000,
}));
const staff = ['Anna Kowalska', 'Julia Nowak'].map((displayName, i) => ({
  id: String(i),
  displayName,
  languages: [],
  specialties: ['hairdresser'],
  serviceIds: services.map((s) => s.id),
  prices: i === 0 ? [] : [{ serviceId: '0', priceGrosze: 12000, durationMinutes: 45 }],
}));
const salon = {
  slug: 'studio-sr',
  name: 'Studio przy placu Zamkowym',
  addressLine: 'Polna 2',
  city: 'Warszawa',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  languages: [],
  categories: [],
  photos: [],
  openingHours: [],
  services,
  staff,
};

async function readable(element: Locator) {
  await expect(element).toBeInViewport({ ratio: 0.99 });
  const clipped = await element.evaluate((root) =>
    [root, ...root.querySelectorAll('*')].some(
      (el) =>
        el.clientWidth > 0 &&
        (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1),
    ),
  );
  expect(clipped).toBe(false);
}

async function control(element: Locator) {
  await readable(element);
  await expect(element).toHaveAccessibleName(/\S/);
  const box = (await element.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const locale of ['pl', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(`${locale} at ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 844 }, isMobile: true });
      for (const signedIn of [false, true]) {
        test(`salon at 130% as ${signedIn ? 'client' : 'guest'}`, async ({ page }) => {
          const t = DICTIONARIES[locale];
          await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
          const reply = (path: string, json: unknown) =>
            page.route('**/v1/' + path, (route) => route.fulfill({ json }));
          const detail = 'public/locations/' + salon.slug;
          await reply('public/locations?*', {
            items: [],
            total: 0,
            page: 1,
            pageCount: 1,
            specialtyCounts: {},
            languageCounts: {},
          });
          await reply(detail, salon);
          await reply(detail + '/free-today', { staffIds: [] });
          await reply(detail + '/reviews*', {
            enabled: true,
            count: 0,
            average: null,
            stars: [0, 0, 0, 0, 0],
            staff: [],
            items: [],
            nextBefore: null,
          });
          if (signedIn) {
            await mockBookingAccount(page, locale);
            await reply('client/favorites', { items: [] });
          }
          await page.goto(app.url + '/' + locale + '/b/' + salon.slug);
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          const heading = page.getByRole('heading', { name: salon.name });
          await enlargeText(heading, width);
          await readable(heading);
          await control(button(t.salon.back));
          await control(button(t.salon.shareSalon));
          if (signedIn) await control(button(t.favorites.add));
          else await expect(button(t.favorites.add)).toHaveCount(0);

          const reserve = button(t.salon.book);
          await expect(reserve).toHaveText(t.salon.book);
          await control(reserve);
          const select = async (name: string) => {
            const tab = page.getByRole('tab', { name, exact: true });
            await tab.click();
            await expect(tab).toHaveAttribute('aria-selected', 'true');
            await control(tab);
          };
          await select(t.salon.servicesTab);
          const first = services[0]!;
          await control(button(first.name));
          await expect(button(first.name)).toContainText(locale === 'pl' ? 'od 80 zł' : 'от 80 zł');
          await expect(page.getByText(t.salon.specialistPrices)).toHaveCount(0);
          await expect(button(t.salon.specialistPrices + ', ' + first.name)).toHaveCount(0);
          await expect(page.getByText(/120\s*zł/)).toHaveCount(0);
          const last = button(services.at(-1)!.name);
          await last.scrollIntoViewIfNeeded();
          await control(last);
          await last.click({ trial: true });
          await control(reserve);
          const footer = reserve.locator('..');
          expect(
            await last.evaluate((el) => el.getBoundingClientRect().bottom),
          ).toBeLessThanOrEqual((await footer.boundingBox())!.y + 1);
          await select(t.salon.teamTab);
          for (const person of staff) await control(button(person.displayName));
          await select(t.salonReviews.title);
          await readable(page.getByText(t.salonReviews.empty, { exact: true }));
          await select(t.salon.about);
          // The address is said under the salon's name too; this is the section's own line.
          const address = page.getByText(salon.addressLine, { exact: false });
          await expect(address).toHaveCount(2);
          await readable(address.last());
          await expect(page.locator('body')).not.toContainText(/undefined|NaN/);

          await select(t.salon.servicesTab);
          if (!signedIn) {
            await mockBookingAccount(page, locale);
            await page.reload();
            await enlargeText(heading, width);
          }
          await button(first.name).click();
          await expect(page.getByRole('heading', { name: t.book.chooseMaster })).toBeVisible();
          for (const [i, person] of staff.entries()) {
            const row = page.getByRole('button', {
              name: new RegExp('^' + person.displayName + ','),
            });
            await expect(row).toContainText(i === 0 ? '80 zł' : '120 zł');
            await row.scrollIntoViewIfNeeded();
            await control(row);
          }
        });
      }
    });
  }
}
