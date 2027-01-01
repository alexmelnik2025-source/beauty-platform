import { openClientTab } from './client-tabs';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { mockBookingAccount } from './booking-account';
import { expect, test, type Route } from '@playwright/test';
import type { ClientAppointment } from '../../mobile-client/src/api';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

const salon = {
  slug: 'studio',
  name: 'Studio GR',
  addressLine: 'Prosta 1',
  city: 'Warszawa',
  postalCode: '00-001',
  state: null,
  phone: null,
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
};
const service = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Strzyżenie',
  durationMinutes: 30,
  priceGrosze: 7000,
};
const staff = { id: '00000000-0000-4000-8000-000000000002', displayName: 'Ola' };
const visit: ClientAppointment = {
  id: 'visit',
  salon,
  service,
  staff,
  timezone: salon.timezone,
  currency: salon.currency,
  status: 'completed',
  date: '2026-12-02',
  time: '10:00',
  start: '2026-12-02T09:00:00Z',
  end: '2026-12-02T09:30:00Z',
  changeableUntil: '2026-12-01T09:00:00Z',
  canChange: false,
  wishQuestions: { mood: false, drinks: [], note: false },
  wishes: { mood: null, drink: null, note: null },
  coupons: [],
  canRate: false,
  discountGrosze: 0,
  awaitingApproval: false,
  bookAgain: null,
  canChangeWishes: false,
};

test.use({ viewport: { width: 320, height: 844 }, isMobile: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const locale of ['pl', 'en'] as const) {
  const t = DICTIONARIES[locale];
  test(`review field descriptions and retry after a server error (${locale})`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'gr'));
    const base = '**/v1/client/appointments/visit';
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    for (const [path, json] of Object.entries({
      '**/v1/client/me': { email: 'gr@example.com', locale },
      '**/v1/client/appointments?scope=upcoming': { items: [] },
      '**/v1/client/appointments?scope=past': { items: [visit] },
      '**/v1/client/waitlist': { items: [] },
      '**/v1/client/me/summary': { completed: 1, salons: 1, spent: [] },
      [base]: visit,
      [base + '/photos']: { items: [] },
      [base + '/products/used']: { products: [] },
    }))
      await page.route(path, (r) => r.fulfill({ json }));
    const writes: Route[] = [];
    let saved: { rating: number; text: string } | null = null;
    await page.route(base + '/review', (r) => {
      if (r.request().method() === 'PUT') {
        writes.push(r);
        return;
      }
      return r.fulfill({ json: { canReview: true, review: saved } });
    });
    async function openReview() {
      await page.goto(app.url);
      await openClientTab(page, 'visits');
      await page.getByRole('tab', { name: visitCopy[locale].pastTab }).click();
      await page
        .getByRole('button', { name: new RegExp(service.name + ', ' + salon.name + '$') })
        .click();
    }
    await openReview();
    const review = page.getByRole('region', { name: t.review.title });
    await enlargeText(review.getByRole('heading'));
    const send = review.getByRole('button', { name: t.review.send });
    const field = review.getByRole('textbox', { name: t.review.text });
    await send.click();
    await expect(review.getByRole('radiogroup')).toHaveAccessibleDescription(
      '! ' + t.review.badRating,
    );
    const star = review.getByRole('radio', { name: fill(t.review.outOf, { n: '4' }) });
    for (const radio of await review.getByRole('radio').all()) {
      const box = await radio.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    await star.click();
    const words = 'a'.repeat(1000);
    await field.fill(words + 'b');
    await send.click();
    await expect(field).toHaveAccessibleDescription('! ' + t.review.badText);
    await expectFits(review.getByRole('alert'));
    expect(writes).toHaveLength(0);
    await field.fill(words);
    await send.click();
    await expect.poll(() => writes.length).toBe(1);
    await writes[0]!.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR' } } });
    await expect(review.getByRole('alert')).toHaveText(t.error.generic);
    await expect(field).toHaveValue(words);
    await expect(star).toBeChecked();
    await review.getByRole('button', { name: t.retry }).click();
    await expect.poll(() => writes.length).toBe(2);
    saved = { rating: 4, text: words };
    expect(writes[1]!.request().postDataJSON()).toEqual(saved);
    await writes[1]!.fulfill({ json: { canReview: true, review: saved } });
    await expect(field).toHaveCount(0);
    await openReview();
    await expect(review.getByText(words)).toBeVisible();
    await expect(send).toHaveCount(0);
  });
}

for (const locale of ['pl', 'en'] as const) {
  test.describe('discounted booking time ' + locale, () => {
    test.use({ locale });
    test('fits a long service name with a discounted time and explains empty availability', async ({
      page,
    }) => {
      const t = DICTIONARIES[locale];
      const base = '**/v1/public/locations/' + salon.slug;
      const name = 'Konsultacja ze specjalistą i indywidualnie dobrana pielęgnacja włosów';
      const time = '14:00';
      const date = '2027-01-13';
      const slot = {
        date,
        time,
        start: date + 'T13:00:00Z',
        staffIds: [staff.id],
        discountPercent: 20,
      };
      let slots = [slot];
      await page.clock.setFixedTime(new Date('2027-01-12T10:00:00Z'));
      await page.route(base, (r) =>
        r.fulfill({
          json: {
            ...salon,
            categories: [],
            services: [{ ...service, name, priceFromGrosze: 7000, priceToGrosze: 7000 }],
            staff: [
              {
                ...staff,
                serviceIds: [service.id],
                prices: [],
                languages: [],
                specialties: [],
                rating: null,
                reviewCount: 0,
              },
            ],
          },
        }),
      );
      await page.route(base + '/availability?*', (r) => r.fulfill({ json: { slots } }));
      await mockBookingAccount(page, locale);
      await page.goto(app.url + '/b/' + salon.slug + '?service=' + service.id);
      const heading = page.getByRole('heading', { name: t.book.pickTime, exact: true });
      await enlargeText(heading);
      const button = page.getByRole('button', { name: new RegExp(t.visit.discount + ' −20%') });
      await expectFits(page.getByText(name, { exact: true }));
      await expectFits(button);
      await expectFits(button.getByText(time + ' · −20%', { exact: true }));
      slots = [];
      await page.reload();
      await enlargeText(heading);
      await expectFits(page.getByText(t.book.noSlotsAtAll, { exact: true }));
      await expect(button).toHaveCount(0);
    });
  });
}
