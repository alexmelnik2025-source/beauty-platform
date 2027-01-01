import { mockBookingAccount } from './booking-account';
import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { bookVisit } from './booking-done-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

const service = 'Strzyżenie długich włosów z konsultacją i modelowaniem';
const specialist = 'Aleksandra Konstantynopolitańczykowianeczka';
const salon = {
  slug: 'studio-ap',
  name: 'Studio AP',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  categories: [],
  services: [
    {
      id: 'cut',
      name: service,
      categoryId: null,
      durationMinutes: 45,
      priceGrosze: 9000,
      priceFromGrosze: 9000,
      priceToGrosze: 11000,
    },
  ],
  staff: [specialist, 'Marek'].map((displayName, i) => ({
    id: String(i),
    displayName,
    rating: null,
    reviewCount: 0,
    serviceIds: ['cut'],
    specialties: [],
    languages: [],
    prices: [{ serviceId: 'cut', priceGrosze: i === 0 ? 9000 : 11000 }],
  })),
};

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => {
  app?.server.close();
});

// Expo web emits pixel values. Scale text and its line spacing without changing the 320px layout.
async function enlargeText(page: Page) {
  await page.evaluate(() => {
    for (const sheet of document.styleSheets) {
      for (const rule of sheet.cssRules) {
        if (!(rule instanceof CSSStyleRule)) continue;
        for (const property of ['font-size', 'line-height']) {
          const value = rule.style.getPropertyValue(property);
          if (value.endsWith('px'))
            rule.style.setProperty(property, `${parseFloat(value) * 1.3}px`);
        }
      }
    }
  });
}

async function checkLayout(page: Page) {
  const problems = await page.evaluate(() => {
    const errors: string[] = [];
    const width = document.documentElement.clientWidth;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement!;
      if (!node.textContent?.trim() || !parent.checkVisibility()) continue;
      const range = document.createRange();
      const bounds = parent.getBoundingClientRect();
      // Wrapped trailing spaces can hang outside the line. Measure the visible words.
      for (const word of node.textContent.matchAll(/\S+/g)) {
        range.setStart(node, word.index!);
        range.setEnd(node, word.index! + word[0].length);
        const line = range.getBoundingClientRect();
        if (
          line.left < Math.max(0, bounds.left) - 1 ||
          line.right > Math.min(width, bounds.right) + 1 ||
          line.top < bounds.top - 1 ||
          line.bottom > bounds.bottom + 1
        ) {
          errors.push(node.textContent);
          break;
        }
      }
    }
    for (const control of document.querySelectorAll(
      'button, [role="button"], [role="checkbox"], input',
    )) {
      if (!control.checkVisibility()) continue;
      const box = control.getBoundingClientRect();
      if (box.width < 44 || box.height < 44 || box.left < -1 || box.right > width + 1)
        errors.push(control.getAttribute('aria-label') ?? control.tagName);
    }
    return errors;
  });
  expect(problems).toEqual([]);
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 700 }, isMobile: true });
    test('booking choices, discount and touch targets at 130% text size', async ({ page }) => {
      const t = DICTIONARIES[locale];
      await mockBookingAccount(page, locale);
      const base = '**/v1/public/locations/studio-ap';
      await page.route(base, (route) => route.fulfill({ json: salon }));
      await page.route(base, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
      const date = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
      await page.route(base + '/availability?*', (route) =>
        route.fulfill({
          json: {
            slots: ['10:00', '11:00'].map((time, index) => ({
              date,
              time,
              start: `${date}T${time}:00Z`,
              staffIds: ['0'],
              discountPercent: index ? null : 20,
            })),
          },
        }),
      );
      await page.route(base + '/holds', (route) =>
        route.fulfill({
          json: {
            holdId: 'hold-ap',
            holdToken: 'test',
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            date,
            time: '10:00',
            serviceName: service,
            staffName: specialist,
            currency: 'PLN',
            listPriceGrosze: 9000,
            priceGrosze: 7200,
            happyHourPercent: 20,
          },
        }),
      );

      // A stale service link opens the booking loader, then lets the client choose another service.
      await page.goto(
        `${app.url}/${locale}/b/studio-ap?service=00000000-0000-4000-8000-000000000000`,
      );
      const retry = page.getByRole('button', { name: t.retry });
      await expect(retry).toBeVisible();
      const title = page.getByRole('heading', { name: t.book.title, exact: true });
      const initialSize = await title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      await enlargeText(page);
      await expect(title).toHaveCSS('font-size', `${(initialSize * 1.3).toFixed(1)}px`);
      await checkLayout(page);
      await retry.click();

      const choice = page.getByRole('button', { name: new RegExp('^' + service + ',.*45.*90') });
      await expect(choice).toBeVisible();
      await expect(choice).toHaveAccessibleName(
        new RegExp('^' + service + ',.*45.*' + t.book.priceFrom.replace('{price}', '90.*zł') + '$'),
      );
      await expect(choice.getByText(t.salon.bookService, { exact: true })).toBeVisible();
      await expect(page.getByText(specialist)).toHaveCount(0);
      await expect(page.getByText('Marek')).toHaveCount(0);
      await checkLayout(page);
      await choice.click();
      const person = page.getByRole('button', {
        name: new RegExp('^' + specialist + ',.*10:00.*90'),
      });
      await expect(person).toBeVisible();
      await checkLayout(page);
      await person.click();

      const slot = page.getByRole('button', {
        name: new RegExp('^10:00 .*' + t.visit.price + ' .*90.*' + t.visit.discount + ' −20%$'),
      });
      await expect(slot).toBeVisible();
      await expect(slot.getByText(/90/)).toHaveCSS('text-decoration-line', 'line-through');
      await expect(page.getByRole('button', { name: '11:00', exact: true })).toBeVisible();
      await checkLayout(page);
      await slot.click();
      await expect(
        page.getByRole('group', {
          name: new RegExp(
            t.visit.price + ' .*90.*' + t.visit.discount + ' −20%.*' + t.visit.toPay + ' .*72',
          ),
        }),
      ).toBeVisible();
      await checkLayout(page);
    });
  });
}

test('the focus goes to the heading of the booked visit', async ({ page }) => {
  await bookVisit(page, app.url);
  await expect(page.getByRole('heading', { name: DICTIONARIES.pl.book.doneTitle })).toBeFocused();
});

for (const answer of ['extended', 'refused'] as const) {
  test(`"2 minutes left. Extend?" in the booking: ${answer}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const b = DICTIONARIES.pl.book;
    const { path, slot } = await mockBookingSteps(page);
    const start = Date.parse('2027-01-12T07:00:00Z');
    let now = start;
    const at = async (minutes: number) => {
      now = start + minutes * 60_000;
      await page.clock.setFixedTime(now);
    };
    await at(0);
    let requests = 0;
    await page.route('**/v1/public/holds/nz/extend', (route) => {
      requests += 1;
      return answer === 'refused'
        ? route.fulfill({ status: 409, json: { error: { code: 'HOLD_NOT_EXTENDABLE' } } })
        : route.fulfill({
            json: { expiresAt: new Date(now + 600_000).toISOString(), extensionsLeft: 9 },
          });
    });
    await page.goto(app.url + path);
    await page.getByRole('button', { name: /^Ola,/ }).click();
    await page.getByRole('button', { name: slot.time, exact: true }).click();
    await page.getByTestId('booking-step-footer').getByRole('button', { name: b.next }).click();
    const name = page.getByLabel(b.name, { exact: true });
    await name.fill('Anna');
    const strip = page.getByTestId('hold-extend');
    const extend = strip.getByRole('button', { name: b.extendHold, exact: true });
    await at(7.5);
    await page.waitForTimeout(1200);
    await expect(strip).toHaveCount(0);
    await at(8.1);
    await expect(strip).toContainText(b.extendAsk);
    await expect(extend).toBeInViewport({ ratio: 1 });
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('Anna');
    const status = page.getByRole('status').filter({ hasText: b.extendAsk });
    await expect(status).toHaveCount(1);
    await at(9.2);
    await expect(strip).toContainText(b.extendAskLess);
    await expect(status).toHaveCount(1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    await extend.press('Enter');
    await expect(extend).toHaveCount(0);
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('Anna');
    expect(requests).toBe(1);
    if (answer === 'refused') {
      await expect(strip).toContainText(b.extendRefused);
      return;
    }
    await expect(strip).toHaveCount(0);
    await at(11);
    await page.waitForTimeout(1200);
    await expect(page.getByText(b.HOLD_EXPIRED)).toHaveCount(0);
    await at(17.5);
    await expect(extend).toBeVisible();
  });
}

test('the same time that cannot be held anew stays held, and the client is told', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  const { path, slot } = await mockBookingSteps(page);
  await page.route('**/v1/public/locations/studio-nz/holds', (route) =>
    route.request().postDataJSON().releaseHoldToken
      ? route.fulfill({
          status: 409,
          json: {
            error: {
              code: 'SLOT_TAKEN',
              message: 'no longer',
              details: [{ path: 'releaseHoldToken', message: 'HOLD_NOT_EXTENDABLE' }],
            },
          },
        })
      : route.fallback(),
  );
  // The app holds nothing anew for the same start; 15 minutes later is the same time as well.
  const later = { ...slot, time: '11:15', start: slot.start.replace('T11:00', 'T11:15') };
  await page.route('**/v1/public/locations/studio-nz/availability?*', (route) =>
    route.fulfill({ json: { slots: [slot, later] } }),
  );
  await page.goto(app.url + path);
  await page.getByRole('button', { name: /^Ola,/ }).click();
  const time = page.getByRole('button', { name: slot.time, exact: true });
  await time.click();
  const next = page.getByTestId('booking-step-footer').getByRole('button', { name: t.book.next });
  await next.click();
  await page.getByRole('button', { name: t.visit.move, exact: true }).click();
  await page.getByRole('button', { name: later.time, exact: true }).click();
  await expect(page.getByTestId('booking-selection')).toContainText(slot.time);
  await expect(page.getByText(t.book.extendRefused)).toBeVisible();
  await expect(page.getByLabel(t.book.name, { exact: true })).toBeVisible();
  await expect(next).toBeEnabled();
});
