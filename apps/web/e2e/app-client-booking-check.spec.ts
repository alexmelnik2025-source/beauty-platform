import { expect, test, type Locator, type Page } from '@playwright/test';
import { LOCALE_TAGS } from '../../mobile-client/src/format';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { expectAuditTextFits } from './audit-business';
import { mockBookingAccount } from './booking-account';
import { serveApp } from './mobile-app';
import { windowControls } from './waitlist-window-controls';

const date = '2027-01-12';
const fullDay = '2027-01-13';
const master = 'Aleksandra Katarzyna Kowalska Nowak';
const service = {
  id: 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaaa',
  name: 'Koloryzacja wielotonowa z regeneracją i modelowaniem włosów',
  durationMinutes: 45,
  priceGrosze: 8000,
  priceFromGrosze: 8000,
  priceToGrosze: 8000,
};

async function mockBooking(page: Page, locale: string) {
  await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
  await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [], salons: [] } }));
  await mockBookingAccount(page, locale);
  const base = '**/v1/public/locations/studio-sv';
  const staff = ['Ola', master].map((displayName, i) => ({
    id: String(i),
    displayName,
    serviceIds: [service.id],
    prices: [],
    languages: [],
    specialties: [],
  }));
  await page.route(base, (r) =>
    r.fulfill({
      json: {
        slug: 'studio-sv',
        name: 'Studio SV',
        addressLine: 'Polna 2',
        city: 'Warszawa',
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        staff,
        services: [service],
        categories: [],
        wishQuestions: { mood: false, note: false, drinks: [] },
      },
    }),
  );
  const slot = { date, time: '11:00', start: date + 'T10:00:00Z', staffIds: ['1'] };
  await page.route(base + '/availability?*', (r) => {
    const params = new URL(r.request().url()).searchParams;
    const available =
      params.get('from')! <= date && date <= params.get('to')! && params.get('staffId') !== '0';
    return r.fulfill({ json: { slots: available ? [slot] : [] } });
  });
  await page.route(base + '/holds', (r) =>
    r.fulfill({
      json: {
        ...slot,
        holdId: 'sv',
        holdToken: 'token',
        expiresAt: date + 'T07:10:00Z',
        serviceName: service.name,
        staffName: master,
        currency: 'PLN',
        priceGrosze: service.priceGrosze,
      },
    }),
  );
}

async function control(button: Locator) {
  await expect(button).toHaveAccessibleName(/\S/);
  await expectAuditTextFits(button);
  const box = (await button.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
}

async function wrapped(text: Locator) {
  await expectAuditTextFits(text);
  const lines = await text.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((rect) => rect.top)).size;
  });
  expect(lines).toBeGreaterThan(1);
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const locale of ['pl', 'ru', 'uk', 'en', 'tr', 'sq'] as const) {
  for (const width of [320, 390]) {
    test.describe(`${locale} at ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 750 }, isMobile: true });
      test('signed-in booking and waitlist at 130%', async ({ page }) => {
        const { book: b, waitlist: w } = DICTIONARIES[locale];
        await mockBooking(page, locale);
        await page.goto(app.url + '/' + locale + '/b/studio-sv?service=' + service.id);
        const heading = (name: string) => page.getByRole('heading', { name, exact: true });
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const footer = page.getByTestId('booking-step-footer');
        await enlargeText(heading(b.chooseMaster), width);

        async function step(n: number, title: string) {
          await expect(heading(title)).toBeInViewport({ ratio: 0.99 });
          const progress = page.getByText(fill(b.progress, { n: String(n), total: '4' }), {
            exact: true,
          });
          await expect(progress).toBeInViewport({ ratio: 0.99 });
          await expectAuditTextFits(progress);
          await expectAuditTextFits(heading(title));
          await expect(footer).toBeInViewport({ ratio: 0.99 });
          // The time is chosen only by the client: that step has no button.
          if (n === 2) await expect(footer.getByRole('button')).toHaveCount(0);
          else
            await control(
              footer.getByRole('button', { name: n === 4 ? b.reserve : b.next, exact: true }),
            );
          const summary = n >= 3 ? page.getByText(service.name + ' · ' + master) : footer;
          await expect(footer).toContainText(/80\s*zł/);
          if (n > 2) await expect(summary).toContainText(master);
          if (n < 3) await wrapped(footer.getByText(service.name, { exact: true }));
          if (n === 4) await wrapped(summary);
          await expectAuditTextFits(summary);
          await expect(page.locator('body')).not.toContainText(/undefined|NaN/);
        }

        async function aboveFooter(last: Locator) {
          await last.scrollIntoViewIfNeeded();
          await expect(last).toBeInViewport({ ratio: 0.99 });
          await expect(footer).toBeInViewport({ ratio: 0.99 });
          const box = (await last.boundingBox())!;
          expect(box.y + box.height).toBeLessThanOrEqual((await footer.boundingBox())!.y + 1);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        }

        await step(1, b.chooseMaster);
        await control(button(b.back));
        await control(button(DICTIONARIES[locale].salon.closePhoto));
        const card = page.getByRole('button', { name: new RegExp('^' + master + ',') });
        await aboveFooter(card);
        await control(card);
        await wrapped(card.getByText(master, { exact: true }));
        await card.click();
        await step(2, b.pickTime);
        await control(button('11:00'));
        await aboveFooter(button(w.open));
        await control(button(w.open));
        await button(w.open).click();
        const panel = page.getByRole('region', { name: w.title });
        const hours = windowControls(panel, locale);
        // Chromium and Node can ship different date patterns for Albanian.
        const [fullLabel, availableLabel] = await page.evaluate(
          ({ tag, dates }) => {
            const formatter = new Intl.DateTimeFormat(tag, {
              timeZone: 'UTC',
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            });
            return dates.map((value) => formatter.format(new Date(value)));
          },
          { tag: LOCALE_TAGS[locale], dates: [fullDay, date] },
        );
        const day = button(w.wait + ': ' + fullLabel);
        await expect(day).toBeVisible();
        await expect(button(w.wait + ': ' + availableLabel)).toHaveCount(0);
        await hours.toggle.check();
        await control(hours.from);
        await control(hours.to);
        await panel.getByRole('textbox', { name: b.name }).fill('Anna Nowak');
        await hours.pick('to', '12:00');
        await aboveFooter(day);
        await control(day);
        await day.click();
        await expect(hours.to).toHaveAttribute('aria-invalid', 'true');
        await expect(hours.to).toHaveAccessibleDescription(hours.error);
        await expect(hours.to).toBeFocused();
        await expectAuditTextFits(panel.getByRole('alert'));
        await expect(panel).not.toContainText(/undefined|NaN/);
        await hours.pick('to', '13:00');
        await expect(panel.getByRole('alert')).toHaveCount(0);
        await button('11:00').click();
        await step(3, b.yourVisit);
        await page.getByLabel(b.name, { exact: true }).fill('Anna Nowak');
        await page.getByLabel(b.phone, { exact: true }).fill('600100200');
        await aboveFooter(page.getByText(b.marketing, { exact: true }));
        await button(b.next).click();
        await step(4, b.summary);
        await expect(page.getByText(/^11:00 ·/)).toBeVisible();
        const price = footer.getByText(/80\s*zł/);
        const payment = footer.getByText(b.salonPayment, { exact: true });
        await expectAuditTextFits(footer);
        await expect(footer).not.toContainText(/11:00|Koloryzacja|Aleksandra|45 min/);
        const reserveBox = (await button(b.reserve).boundingBox())!;
        const priceBox = (await price.boundingBox())!;
        const hintBox = (await payment.boundingBox())!;
        expect(priceBox.x + priceBox.width).toBeLessThanOrEqual(reserveBox.x);
        expect(priceBox.y + priceBox.height).toBeLessThanOrEqual(hintBox.y);
        expect(reserveBox.y).toBeLessThan(hintBox.y + hintBox.height);
        expect(reserveBox.y + reserveBox.height).toBeGreaterThan(priceBox.y);
        await expect(page.getByText(b.whoIsComing, { exact: true })).toHaveCount(0);
        // One row with the client: a tap on it opens the details.
        const contact = page.getByTestId('summary-contact');
        for (const text of ['Anna Nowak', '600100200'])
          await expectAuditTextFits(contact.getByText(text, { exact: true }));
        await expect(contact).toHaveAccessibleName(
          [b.editContact, 'Anna Nowak', '600100200', 'anna@example.com'].join(', '),
        );
        await control(contact);
        await aboveFooter(page.getByText(b.agreementLead, { exact: false }));
        await contact.click();
        await expect(heading(b.yourVisit)).toBeInViewport({ ratio: 0.99 });
        await control(footer.getByRole('button', { name: b.next, exact: true }));
        await expect(page.getByLabel(b.name, { exact: true })).toHaveValue('Anna Nowak');
        await expect(page.getByLabel(b.phone, { exact: true })).toHaveValue('600100200');
      });
    });
  }
}
