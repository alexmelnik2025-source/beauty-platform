import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { bookingProductsWords } from '../../mobile-client/src/screens/bookingProductsWords';
import { visitProductsWords } from '../../mobile-client/src/screens/visitProductsWords';
import { enlargeText } from './app-audit-client-fixture';
import { expectAuditTextFits } from './audit-business';
import { mockBookingSteps } from './booking-steps-fixture';
import { openClientTab, putAside } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const salon = {
  slug: 'studio-nz',
  name: 'Studio NZ',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  addressLine: 'Jasna 2',
  city: 'Warszawa',
};
const base = '**/v1/public/locations/studio-nz';
const reply = (page: Page, path: string, json: unknown) =>
  page.route(path, (r) => r.fulfill({ json }));

for (const locale of ['pl', 'ru'] as const) {
  const t = DICTIONARIES[locale];
  const words = bookingProductsWords[locale];
  test.describe(locale, () => {
    test.use({ locale: locale === 'ru' ? 'ru-RU' : 'pl-PL', isMobile: true });
    for (const width of [320, 390]) {
      test(`salon tier and sticky tabs at ${width}px, 130%`, async ({ page }) => {
        await page.setViewportSize({ width, height: 720 });
        const { staff } = await mockBookingSteps(page);
        await reply(page, '**/v1/client/me', {
          id: 'booking-client',
          email: 'anna@example.com',
          locale,
        });
        await reply(page, base, {
          ...salon,
          loyaltyEnabled: true,
          photos: [],
          languages: [],
          categories: [],
          services: [],
          openingHours: [],
          staff: Array.from({ length: 10 }, (_, i) => ({
            ...staff,
            id: String(i),
            displayName: 'Ola ' + i,
          })),
        });
        await reply(page, base + '/reviews*', {
          enabled: true,
          count: 0,
          average: null,
          items: [],
          staff: [],
          stars: [0, 0, 0, 0, 0],
          nextBefore: null,
        });
        const name = 'Studio Premium Platinum Plus';
        await reply(page, '**/v1/client/loyalty', {
          items: [
            {
              enabled: true,
              bookingSlug: salon.slug,
              tier: { basis: 'visits', current: { name, discountPercent: 5 }, next: null },
            },
          ],
        });
        await page.goto(app.url + '/' + locale + '/b/' + salon.slug);
        const label = fill(t.bonuses.tier, { name });
        const row = page.getByRole('button', { name: label, exact: true });
        const title = row.getByText(label, { exact: true });
        await enlargeText(title, width);
        await expectAuditTextFits(title);
        await expectAuditTextFits(row.getByText(t.bonuses.tierTop));
        const bar = page
          .getByRole('tablist')
          .filter({ has: page.getByRole('tab', { name: t.salon.servicesTab, exact: true }) });
        const tabs = bar.getByRole('tab');
        await expect(tabs).toHaveText([
          t.salon.servicesTab,
          t.salon.teamTab,
          t.salonReviews.title,
          t.salon.about,
        ]);
        for (const index of [1, 2, 3, 0]) {
          const tab = tabs.nth(index);
          await tab.click();
          await expect(tab).toHaveAttribute('aria-selected', 'true');
          await expect(bar.getByRole('tab', { selected: true })).toHaveCount(1);
          await expect(tab).toBeInViewport({ ratio: 0.99 });
          await expectAuditTextFits(tab);
        }
        await page.mouse.move(width / 2, 360);
        await page.mouse.wheel(0, 2500);
        await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
        await expect(bar).toBeInViewport({ ratio: 0.99 });
        await expectAuditTextFits(page.getByText(t.salon.voucherHint));
      });
      test(`booking and past visit product actions at ${width}px, 130%`, async ({ page }) => {
        await page.setViewportSize({ width, height: 720 });
        const { path, staff, service } = await mockBookingSteps(page, '11:00', {
          note: false,
          mood: false,
          drinks: [],
        });
        await reply(page, '**/v1/client/me', {
          id: 'booking-client',
          email: 'anna@example.com',
          locale,
        });
        const past = {
          id: 'past',
          status: 'completed',
          salon,
          currency: 'PLN',
          timezone: salon.timezone,
          date: '2026-01-03',
          time: '10:00',
          start: '2026-01-03T09:00:00Z',
          end: '2026-01-03T09:30:00Z',
          service,
          staff,
          coupons: [],
          discountGrosze: 0,
        };
        const appointments = '**/v1/client/appointments';
        const visit = appointments + '/past';
        const name = 'Studio Professional Hair Styling Wax';
        const products = [
          {
            name,
            id: 'wax',
            priceGrosze: 4200,
            available: true,
            reservedForNext: false,
            photoId: null,
          },
        ];
        await reply(page, appointments + '?scope=past', { items: [past] });
        await reply(page, visit + '/products/used', {
          currency: 'PLN',
          products,
          nextVisit: null,
          rebook: { serviceId: service.id, staffId: staff.id },
        });
        await reply(page, base + '/products', {
          currency: 'PLN',
          products,
          fulfillment: ['pickup_at_salon'],
        });
        await page.goto(app.url + path.replace('/pl/', '/' + locale + '/'));
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await enlargeText(
          page.getByRole('heading', { name: t.book.chooseMaster, exact: true }),
          width,
        );
        await button(t.book.next).click();
        await button('11:00').click();
        await page.getByLabel(t.book.name, { exact: true }).fill('Anna Nowak');
        await page.getByLabel(t.book.phone, { exact: true }).fill('600100200');
        await button(t.book.next).click();
        const productsRow = page.getByTestId('summary-products');
        await expectAuditTextFits(productsRow);
        await productsRow.click();
        await expectAuditTextFits(page.getByRole('heading', { name: words.heading, exact: true }));
        await expectAuditTextFits(page.getByRole('heading', { name: words.previous, exact: true }));
        const row = page.getByRole('group', { name });
        await expectAuditTextFits(row.getByText(name));
        const add = button(t.visitProducts.reserve + ': ' + name);
        const remove = button(
          (locale === 'pl' ? 'Zmniejsz ilość' : 'Уменьшить количество') + ': ' + name,
        );
        await expectAuditTextFits(add);
        await add.click();
        await expectAuditTextFits(remove);
        await expectAuditTextFits(row.getByText('1', { exact: true }));
        await remove.click();
        await expect(remove).toHaveCount(0);
        await expect(add).toBeEnabled();

        await reply(page, visit, past);
        await reply(page, visit + '/photos', { items: [] });
        await reply(page, visit + '/review', { canReview: false, review: null });
        await reply(page, visit + '/products', {
          currency: 'PLN',
          reservations: [],
          available: [],
          totalGrosze: 0,
          canChange: false,
        });
        await reply(page, '**/v1/client/shop/orders', { orders: [] });
        await reply(page, base + '/products', {
          currency: 'PLN',
          products,
          fulfillment: ['shipping', 'pickup_at_salon'],
          shippingPriceGrosze: 1200,
        });
        await page.goto(app.url);
        await openClientTab(page, 'visits');
        await page.getByRole('tab', { name: visitCopy[locale].pastTab }).click();
        await page.getByRole('button', { name: /Strzyżenie, Studio NZ/ }).click();
        const region = page.getByRole('region', { name: t.visitProducts.usedTitle });
        const heading = region.getByRole('heading', { name: visitProductsWords[locale].title });
        await enlargeText(heading, width);
        await expectAuditTextFits(heading);
        await putAside(region, name, locale).click();
        const delivery = region.getByRole('button', {
          name: words.delivery + ': ' + name,
          exact: true,
        });
        await expectAuditTextFits(delivery);
        await delivery.click({ trial: true });
      });
    }
  });
}
