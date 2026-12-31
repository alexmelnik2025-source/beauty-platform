import { expect, test } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';
import { waitlistOfferWords } from '../../mobile-client/src/screens/waitlistOfferWords';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
const words = waitlistOfferWords.pl;
for (const width of [320, 390]) {
  test.describe(`Wizyty / ${width}px`, () => {
    test.use({ locale: 'pl-PL', viewport: { width, height: 844 }, isMobile: true });
    test('answers offers at 130% text and refreshes the visits and waiting list', async ({
      page,
    }) => {
      await page.clock.setFixedTime(new Date('2027-01-15T08:00:00Z'));
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'rj-test'));
      const salon = {
        slug: 'studio',
        name: 'Studio RJ',
        timezone: 'Europe/Warsaw',
        addressLine: '',
        postalCode: '',
        city: '',
        phone: null,
      };
      const date = '2027-01-15';
      const offer = {
        date,
        time: '12:00',
        expiresAt: '2027-01-15T08:15:00Z',
        durationMinutes: 30,
        staffName: 'Ola',
        needsPhone: true,
      };
      const ids = ['confirm', 'decline', 'expired'];
      const resolved = new Set<string>();
      const visit = {
        id: 'booked',
        date,
        time: '12:00',
        start: date + 'T11:00:00Z',
        end: date + 'T11:30:00Z',
        timezone: salon.timezone,
        salon,
        service: { id: 'cut', name: 'Strzyżenie', priceGrosze: 6000, durationMinutes: 30 },
        staff: { id: 'ola', displayName: 'Ola' },
        status: 'confirmed',
        currency: 'PLN',
        coupons: [],
        wishes: {},
        wishQuestions: { drinks: [] },
      };
      await page.route('**/v1/client/appointments/booked/products', (route) =>
        route.fulfill({
          json: {
            currency: 'PLN',
            canChange: false,
            reservations: [],
            available: [],
            totalGrosze: 0,
          },
        }),
      );
      await page.route('**/v1/client/me', (route) =>
        route.fulfill({ json: { id: 'rj', email: 'rj@example.test', locale: 'pl' } }),
      );
      await page.route('**/v1/public/locations?*', (route) =>
        route.fulfill({ json: { items: [], openNowCount: 0 } }),
      );
      await page.route('**/v1/client/appointments?scope=*', (route) =>
        route.fulfill({
          json: {
            items:
              resolved.has('confirm') && route.request().url().endsWith('upcoming') ? [visit] : [],
          },
        }),
      );
      await page.route('**/v1/client/waitlist', (route) =>
        route.fulfill({
          json: {
            items: ids
              .filter((id) => id !== 'confirm' || !resolved.has(id))
              .map((id) => ({
                id,
                date,
                salon,
                serviceName: id,
                staffName: null,
                windowFrom: id === 'confirm' ? '12:00' : null,
                windowTo: id === 'confirm' ? '19:00' : null,
                status: resolved.has(id) ? 'waiting' : 'offered',
                offer: resolved.has(id) ? null : { ...offer, needsPhone: id === 'confirm' },
              })),
          },
        }),
      );
      await page.route('**/v1/client/waitlist/*/*', async (route) => {
        const [id, action] = new URL(route.request().url()).pathname.split('/').slice(-2);
        expect(route.request().method()).toBe('POST');
        expect(action).toBe(id === 'decline' ? 'decline' : 'confirm');
        expect(route.request().postDataJSON()).toEqual(
          id === 'confirm' ? { phone: '+48600111222' } : {},
        );
        resolved.add(id!);
        await route.fulfill(
          id === 'expired'
            ? { status: 410, json: { error: { code: 'OFFER_GONE', message: 'expired' } } }
            : { json: { id, status: id === 'decline' ? 'waiting' : 'booked', offer: null } },
        );
      });
      await page.goto(app.url);
      await openClientTab(page, 'visits');
      const title = page.getByText(/^Zwolnił się termin/).first();
      await enlargeText(title, width);
      await expect(title).toContainText('12:00 — potwierdź do 09:15');
      await expect
        .poll(() =>
          title.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth + 1 &&
              el.getBoundingClientRect().right <= document.documentElement.clientWidth,
          ),
        )
        .toBe(true);
      await expect(page.getByText(/Zostało 15 min/)).toHaveCount(3);
      await expect(page.getByText(/12:00–19:00/)).toHaveCount(1);
      await expect(page.getByText(/cały dzień/)).toHaveCount(2);
      const confirm = page.getByRole('button', { name: words.confirm, exact: true });
      await confirm.first().click();
      const phone = page.getByRole('textbox');
      await expect(phone).toHaveAttribute('aria-invalid', 'true');
      await phone.fill('600 111 222');
      await confirm.first().click();
      await expect(page.getByRole('button', { name: '12:00 Strzyżenie, Studio RJ' })).toBeVisible();
      await page.getByRole('button', { name: words.decline, exact: true }).first().click();
      await expect(page.getByText(words.declinedStay)).toBeVisible();
      await confirm.click();
      await expect(page.getByText(words.offerGone)).toBeVisible();
      await expect(page.getByText(/Zostało 15 min/)).toHaveCount(0);
    });
  });
}
