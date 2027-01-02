import { mockBookingAccount } from './booking-account';
import { expect, test, type Route } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { formatDay } from '../../mobile-client/src/format';
import { serveApp } from './mobile-app';

const service = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Strzyżenie',
  durationMinutes: 30,
  priceGrosze: 9000,
  priceFromGrosze: 9000,
  priceToGrosze: 9000,
};
const specialist = '00000000-0000-4000-8000-000000000002';
const salon = {
  slug: 'studio-me',
  name: 'Studio ME',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  services: [service],
  categories: [],
  staff: [specialist, '00000000-0000-4000-8000-000000000003'].map((id, i) => ({
    id,
    displayName: i ? 'Jan' : 'Ola',
    serviceIds: [service.id],
    prices: [],
    languages: [],
    specialties: [],
  })),
  wishQuestions: {
    mood: true,
    drinks: [],
    drinkMenu: [{ id: 'latte', name: 'Latte', photoUrl: null }],
    note: true,
  },
};
const base = '**/v1/public/locations/studio-me';
const today = '2027-01-12';
const date = '2027-01-13';
const slot = (time: string) => ({
  date,
  time,
  start: date + 'T' + time + ':00Z',
  staffIds: [specialist],
});
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page, locale }) => {
  await mockBookingAccount(page, locale?.split('-')[0]);
  await page.clock.setFixedTime(new Date(today + 'T12:00:00Z'));
  await page.route(base + '/products', (r) =>
    r.fulfill({ json: { currency: 'PLN', fulfillment: ['pickup_at_salon'], products: [] } }),
  );
  await page.route(base, (r) => r.fulfill({ json: salon }));
});
for (const width of [320, 1280]) {
  test(
    'a signed-in client recovers and confirms one visit at ' + width + 'px',
    async ({ page }) => {
      const t = DICTIONARIES.pl;
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      await page.setViewportSize({ width, height: 800 });
      await page.route(base, (r) => r.abort('connectionreset'), { times: 1 });
      let openRange!: () => void;
      const rangeReady = new Promise<void>((resolve) => {
        openRange = resolve;
      });
      let taken = false;
      await page.route(base + '/availability?*', async (r) => {
        const query = new URL(r.request().url()).searchParams;
        await rangeReady;
        const slots = (taken ? [slot('11:00')] : [slot('10:00'), slot('11:00')]).filter(
          (s) => s.date >= query.get('from')! && s.date <= query.get('to')!,
        );
        await r.fulfill({ json: { slots } });
      });
      await page.route(base + '/holds', (r) => {
        const body = r.request().postDataJSON();
        expect(body.serviceId).toBe(service.id);
        if (width === 1280) expect(body.staffId).toBe(specialist);
        else expect(body.staffId).toBeUndefined();
        if (body.start === slot('10:00').start) {
          taken = true;
          return r.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } });
        }
        return r.fulfill({
          json: {
            ...slot('11:00'),
            holdId: 'me',
            holdToken: 'test',
            expiresAt: today + 'T12:10:00Z',
            serviceName: service.name,
            staffName: 'Ola',
            currency: 'PLN',
            priceGrosze: 9000,
          },
        });
      });
      const held = '**/v1/client/holds/me';
      const confirmations: Route[] = [];
      await page.route(held + '/confirm', (r) => {
        confirmations.push(r);
      });
      const preset =
        width === 1280
          ? service.id + '&staff=' + specialist
          : '00000000-0000-4000-8000-000000000000';
      await page.goto(app.url + '/pl/b/studio-me?service=' + preset);
      await expect(page.getByRole('alert')).toHaveText(t.error.network);
      const heading = page.getByRole('heading').first();
      const before = await heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      await page.evaluate(() => {
        for (const sheet of document.styleSheets)
          for (const rule of sheet.cssRules) {
            if (!(rule instanceof CSSStyleRule)) continue;
            for (const property of ['font-size', 'line-height']) {
              const size = rule.style.getPropertyValue(property);
              if (size.endsWith('px'))
                rule.style.setProperty(property, parseFloat(size) * 1.3 + 'px');
            }
          }
      });
      expect(await heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(
        before * 1.3,
        1,
      );
      await button(t.retry).click();
      try {
        if (width === 320) {
          await button(/^Strzyżenie,/).click();
          await button(/^Dowolny specjalista,/).click();
        }
        await button(formatDay(today, 'pl')).click();
      } finally {
        openRange();
      }
      await expect(page.getByText(t.book.noSlotsDay, { exact: true })).toBeVisible();
      await button(formatDay(date, 'pl')).click();
      await button('10:00').click();
      await expect(page.getByRole('alert')).toHaveText(t.visit.slotTaken);
      await expect(button('10:00')).toHaveCount(0);
      await expect(button(formatDay(date, 'pl'))).toHaveAttribute('aria-pressed', 'true');
      await button('11:00').click();
      await button(t.book.next).click();
      await expect(field(t.book.name)).toHaveAttribute('aria-invalid', 'true');
      await expect(field(t.book.name).locator('..').getByRole('alert')).toBeVisible();
      await field(t.book.name).fill('Anna Nowak');
      await field(t.book.phone).fill('600 100 200');
      await button(t.book.next).click();
      // The wishes are a row of the summary, not a step before it.
      const wishes = page.getByTestId('summary-wishes');
      await wishes.click();
      const latte = button(/Latte/);
      const box = await latte.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      await latte.click();
      const note = field(t.wishStep.noteQ);
      await note.fill('Bez cukru');
      await button(t.book.next).click();
      await button(t.book.reserve).evaluate((el) => {
        (el as HTMLElement).click();
        (el as HTMLElement).click();
      });
      await expect(button(t.book.back)).toBeDisabled();
      await expect(wishes).toContainText('Bez cukru');
      await expect.poll(() => confirmations.length).toBe(1);
      const first = confirmations[0]!;
      expect(first.request().postDataJSON()).toMatchObject({
        name: 'Anna Nowak',
        phone: '+48600100200',
        wishes: { drinkId: 'latte', note: 'Bez cukru' },
      });
      await first.abort('connectionreset');
      await expect(wishes).toContainText('Latte');
      await expect(wishes).toContainText('Bez cukru');
      await expect(button(t.book.back)).toBeEnabled();
      await button(t.retry).click();
      await expect.poll(() => confirmations.length).toBe(2);
      const retry = confirmations[1]!;
      expect(retry.request().postDataJSON()).toEqual(first.request().postDataJSON());
      expect(retry.request().headers()['idempotency-key']).toBe(
        first.request().headers()['idempotency-key'],
      );
      await retry.fulfill({
        json: {
          manageToken: 'me',
          appointment: {
            id: 'visit',
            status: 'confirmed',
            date,
            time: '11:00',
            service,
            staff: salon.staff[0],
          },
        },
      });
      await expect(page.getByRole('heading', { name: t.book.doneTitle })).toBeVisible();
      expect(confirmations).toHaveLength(2);
    },
  );
}
for (const locale of ['en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('localized booking link', async ({ page }) => {
      const t = DICTIONARIES[locale];
      await page.route(base + '/availability?*', (r) => r.fulfill({ json: { slots: [] } }));
      await page.goto(
        app.url + '/' + locale + '/b/studio-me?service=' + service.id + '&staff=' + specialist,
      );
      await expect(page.getByRole('heading', { name: t.book.pickTime })).toBeVisible();
      await expect(page.getByText(t.book.noSlotsAtAll, { exact: true })).toBeVisible();
    });
  });
}
