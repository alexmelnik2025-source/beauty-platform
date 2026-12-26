import { expect, test, type Locator } from '@playwright/test';
import { birthdayText } from '../../mobile-client/src/birthday';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { birthdayWords } from '../../mobile-client/src/screens/birthdayWords';
import { enlargeText } from './app-audit-client-fixture';
import { mockBookingAccount } from './booking-account';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

/**
 * Owner 26.12.2026: "Mój dzień urodzin" — one row in "Moje bonusy" where the client types the
 * day and the month of their birthday (no year).
 * BIRTHDAY_SHOTS=<folder> saves the screenshots shown to the owner (Russian, 390 px).
 */
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function fits(root: Locator) {
  await expect(root).toBeVisible();
  expect(
    await root.evaluate((el) =>
      [el, ...el.querySelectorAll('*')]
        .filter((node) => {
          const box = node.getBoundingClientRect();
          return (
            box.width &&
            (box.left < -1 ||
              box.right > innerWidth + 1 ||
              (node.matches('[role="button"]') && (box.width < 44 || box.height < 44)) ||
              (node.clientWidth &&
                !node.matches('input') &&
                (node.scrollWidth > node.clientWidth + 1 ||
                  node.scrollHeight > node.clientHeight + 1)))
          );
        })
        .map((node) => node.textContent),
    ),
  ).toEqual([]);
}

const salon = (id: string, name: string, coupon: boolean) => ({
  organization: { id, name },
  enabled: true,
  currency: 'PLN',
  balance: 65,
  lifetimeEarned: 65,
  history: [],
  bonuses: [],
  coupons: coupon
    ? [
        {
          id: 'gift',
          code: 'K7M2QX',
          name: 'Twój prezent urodzinowy',
          status: 'active',
          kind: 'discount_percent',
          discountPercent: 15,
          serviceNames: [],
          expiresAt: '2027-01-23T23:00:00Z',
        },
      ]
    : [],
});

for (const locale of ['pl', 'en', 'uk', 'ru', 'tr', 'sq'] as const) {
  const t = DICTIONARIES[locale];
  const words = birthdayWords[locale];
  for (const width of [320, 390]) {
    test.describe(`${locale} · ${width}px · 130%`, () => {
      test.use({ locale, viewport: { width, height: 740 }, isMobile: true });

      test('the client types the day and the month once, for all salons', async ({ page }) => {
        const person = { id: 'booking-client', email: 'anna@example.com', locale };
        let birthday: string | null = null;
        let offline = false;
        const writes: unknown[] = [];
        await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [], total: 0 } }));
        await mockBookingAccount(page, locale);
        await page.route('**/v1/client/me', async (route) => {
          if (route.request().method() === 'PATCH') {
            writes.push(route.request().postDataJSON());
            if (offline) return route.abort('connectionreset');
            birthday = route.request().postDataJSON().birthday;
          }
          await route.fulfill({ json: { ...person, receiveVisitSummary: true, birthday } });
        });
        await page.route('**/v1/client/loyalty', (r) =>
          r.fulfill({
            json: {
              items: [
                salon('gestalt', 'GESTALT Barbershop', true),
                salon('other', 'Studio Aleksandra Kowalska-Wiśniewska', false),
              ],
            },
          }),
        );
        await page.goto(app.url);
        await openClientTab(page, 'profile');
        const panel = page.getByRole('tabpanel');
        await panel.getByRole('tab', { name: t.bonuses.tab, exact: true }).click();

        // Once, after the salons' cards — not one per salon.
        const region = panel.getByRole('region', { name: words.title, exact: true });
        await expect(region).toHaveCount(1);
        await expect(panel.getByRole('region')).toHaveCount(3);
        await expect(panel.getByRole('region').last()).toHaveAccessibleName(words.title);
        const row = (summary: string) =>
          region.getByRole('button', { name: `${words.title}: ${summary}`, exact: true });
        await enlargeText(region.getByText(words.title, { exact: true }), width);
        await expect(row(words.empty)).toHaveAttribute('aria-expanded', 'false');
        await fits(region);

        await row(words.empty).click();
        await expect(row(words.empty)).toHaveAttribute('aria-expanded', 'true');
        const day = region.getByRole('textbox', { name: words.day, exact: true });
        const month = region.getByRole('textbox', { name: words.month, exact: true });
        const save = region.getByRole('button', { name: words.save, exact: true });
        await expect(region.getByText(words.hint, { exact: true })).toBeVisible();
        await expect(region.getByRole('button', { name: words.remove })).toHaveCount(0);
        await fits(region);

        // Errors are at the field; nothing is sent.
        await save.click();
        await expect(day).toHaveAttribute('aria-invalid', 'true');
        await expect(region.getByRole('alert')).toHaveText('! ' + words.badDay);
        await day.fill('30');
        await expect(region.getByRole('alert')).toHaveCount(0);
        await save.click();
        await expect(month).toHaveAttribute('aria-invalid', 'true');
        await expect(region.getByRole('alert')).toHaveText('! ' + words.badMonth);
        await month.fill('2');
        await save.click();
        await expect(day).toHaveAttribute('aria-invalid', 'true');
        await fits(region);
        // Only digits, two at most: a year cannot be typed.
        await day.fill('');
        await day.pressSequentially('1o.0-1990');
        await expect(day).toHaveValue('10');
        await month.fill('13');
        await save.click();
        await expect(month).toHaveAttribute('aria-invalid', 'true');
        expect(writes).toEqual([]);

        // The network fails: the form stays with what was typed.
        await month.fill('1');
        offline = true;
        await save.click();
        await expect(region.getByRole('alert')).toHaveText(t.error.network);
        await expect(day).toHaveValue('10');
        await fits(region);
        offline = false;
        await save.click();
        const date = birthdayText('01-10', locale)!;
        const saved = row(fill(words.set, { date }));
        await expect(saved).toHaveAttribute('aria-expanded', 'false');
        await expect(region.getByRole('status')).toHaveText(words.saved);
        expect(writes).toEqual([{ birthday: '01-10' }, { birthday: '01-10' }]);
        await fits(region);

        // It is the client's, on the server: there again after a reload, and editable.
        await page.reload();
        await openClientTab(page, 'profile');
        await panel.getByRole('tab', { name: t.bonuses.tab, exact: true }).click();
        await expect(saved).toBeVisible();
        await saved.click();
        await expect(day).toHaveValue('10');
        await expect(month).toHaveValue('1');
        await day.fill('29');
        await month.fill('2');
        await save.click();
        await expect(
          row(fill(words.set, { date: birthdayText('02-29', locale)! })),
        ).toHaveAttribute('aria-expanded', 'false');
        expect(writes.at(-1)).toEqual({ birthday: '02-29' });

        // Closing the form drops what was typed and not saved.
        const leap = row(fill(words.set, { date: birthdayText('02-29', locale)! }));
        await leap.click();
        await day.fill('5');
        await leap.click();
        await leap.click();
        await expect(day).toHaveValue('29');
        const remove = region.getByRole('button', { name: words.remove, exact: true });
        await fits(region);
        await remove.click();
        await expect(row(words.empty)).toHaveAttribute('aria-expanded', 'false');
        await expect(region.getByRole('status')).toHaveText(words.removed);
        expect(writes.at(-1)).toEqual({ birthday: null });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
      });
    });
  }
}

const shots = process.env.BIRTHDAY_SHOTS;
if (shots) {
  test.describe('screenshots', () => {
    test.use({
      locale: 'ru-RU',
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
    });

    test('"My bonuses" with the coupon and the birthday row; the entry form', async ({ page }) => {
      const t = DICTIONARIES.ru;
      const words = birthdayWords.ru;
      let birthday: string | null = '01-10';
      await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [], total: 0 } }));
      await mockBookingAccount(page, 'ru');
      await page.route('**/v1/client/me', async (route) => {
        if (route.request().method() === 'PATCH')
          birthday = route.request().postDataJSON().birthday;
        await route.fulfill({
          json: {
            id: 'booking-client',
            email: 'anna@example.com',
            locale: 'ru',
            receiveVisitSummary: true,
            birthday,
          },
        });
      });
      const gift = salon('gestalt', 'GESTALT Barbershop', true);
      gift.coupons[0]!.name = 'Ваша праздничная скидка';
      await page.route('**/v1/client/loyalty', (r) =>
        r.fulfill({ json: { items: [{ ...gift, bookingSlug: 'gestalt' }] } }),
      );
      await page.goto(app.url);
      await openClientTab(page, 'profile');
      const panel = page.getByRole('tabpanel');
      await panel.getByRole('tab', { name: t.bonuses.tab, exact: true }).click();
      const region = panel.getByRole('region', { name: words.title, exact: true });
      const row = region.getByRole('button', { name: new RegExp('^' + words.title) });
      await expect(row).toHaveAccessibleName(`${words.title}: 10 января · год не нужен`);
      await expect(
        panel.getByText(fill(t.bonuses.validUntil, { date: '23 янв. 2027 г.' }), { exact: true }),
      ).toBeVisible();
      await region.evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await page.mouse.wheel(0, 140);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${shots}/dr-client-bonuses.png` });
      await row.click();
      await expect(region.getByRole('textbox', { name: words.day, exact: true })).toHaveValue('10');
      await region.getByRole('button', { name: words.save, exact: true }).scrollIntoViewIfNeeded();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${shots}/dr-client-birthday-form.png` });
    });
  });
}
