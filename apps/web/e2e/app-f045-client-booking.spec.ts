import { expect, test, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function checkLines(hint: Locator) {
  await expect(hint).toHaveCSS('font-size', '28px');
  const overlap = await hint.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);

    const lines = Array.from(range.getClientRects());
    return lines.some(
      (line, i) => i > 0 && line.top !== lines[i - 1]!.top && line.top < lines[i - 1]!.bottom - 1,
    );
  });
  expect(overlap).toBe(false);
}

for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 750 }, isMobile: true, locale: 'pl-PL' });
    test('empty calendar allows going back and closing a later hold', async ({ page }) => {
      const { path, slot } = await mockBookingSteps(page);
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      let empty = true;
      await page.route('**/locations/studio-nz/availability?*', (r) =>
        empty ? r.fulfill({ json: { slots: [] } }) : r.fallback(),
      );
      let releases = 0;
      await page.route('**/public/holds/nz/release', (r) => {
        releases++;
        return r.fulfill({ status: 204 });
      });
      await page.goto(app.url + path);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      await button(/^Jan,/).click();
      const message = page.getByText(t.book.noSlotsAtAll, { exact: true });
      await expect(message).toBeVisible();
      await checkLines(message);
      await button(t.book.back).click();
      empty = false;
      await button(/^Ola,/).click();
      await button(slot.time).click();
      await expect(page.getByLabel(t.book.phone, { exact: true })).toBeVisible();
      await button(t.salon.closePhoto).click();
      await expect(page.getByTestId('booking-step-footer')).toHaveCount(0);
      await expect.poll(() => releases).toBe(1);
    });
    test('booking at 200% survives a taken slot and a lost confirmation', async ({ page }) => {
      const { path, slot, staff, service } = await mockBookingSteps(page, '11:00', {
        note: false,
        mood: false,
        drinks: [],
      });
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      const base = '**/v1/public/locations/studio-nz';
      await page.route(base, (r) =>
        r.fulfill({
          json: {
            name: 'Studio NZ',
            slug: 'studio-nz',
            timezone: 'Europe/Warsaw',
            currency: 'PLN',
            city: 'Warszawa',
            categories: [],
            services: [service],
            photos: [],
            openingHours: [],
            languages: [],
            staff: [staff, { ...staff, id: 'Jan', displayName: 'Jan' }],
            wishQuestions: { note: false, mood: false, drinks: [] },
          },
        }),
      );
      let taken = false;
      await page.route(base + '/availability?*', (r) =>
        r.fulfill({
          json: {
            slots: taken
              ? [slot]
              : [{ ...slot, time: '10:00', start: slot.start.replace('11:00', '10:00') }, slot],
          },
        }),
      );
      await page.route(base + '/holds', (r) => {
        if (taken) return r.fallback();
        taken = true;
        return r.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } });
      });
      const keys: string[] = [];
      await page.route('**/client/holds/nz/confirm', (r) => {
        keys.push(r.request().headers()['idempotency-key']!);
        return keys.length === 1
          ? r.abort()
          : r.fulfill({
              json: {
                appointment: { id: 'visit', status: 'confirmed', ...slot, staff, service },
                manageToken: 'f045',
              },
            });
      });
      await page.goto(app.url + path.split('?')[0]);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      await button(service.name).click();
      const hint = page.getByText(t.book.earliest, { exact: true });
      await expect(hint).toBeVisible();
      await checkLines(hint);
      await button(/^Ola,/).click();
      await expect
        .poll(() =>
          button('10:00')
            .getByText('10:00')
            .evaluate((el) => {
              const range = document.createRange();
              range.selectNodeContents(el);
              return range.getClientRects().length;
            }),
        )
        .toBe(1);
      await button('10:00').click();
      await expect(page.getByRole('alert')).toHaveText(t.visit.slotTaken);
      await expect(button('10:00')).toHaveCount(0);
      await button(slot.time).click();
      await page.getByLabel(t.book.name, { exact: true }).fill('Anna Nowak');
      const phone = page.getByLabel(t.book.phone, { exact: true });
      await phone.fill('600100200');
      await page.setViewportSize({ width, height: 420 });
      await expect(phone).toBeInViewport({ ratio: 1 });
      await page.setViewportSize({ width, height: 750 });
      await button(t.book.next).click();
      await button(t.book.back).click();
      await expect(phone).toHaveValue('600100200');
      await button(t.book.next).click();
      await button(t.book.reserve).click();
      await button(t.retry).click();
      await expect(page.getByRole('heading', { name: t.book.doneTitle })).toBeVisible();
      expect(keys[0]).toBeTruthy();
      expect(keys).toEqual([keys[0], keys[0]]);
    });
  });
}
