import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';
import { waitForEmail } from './mailpit';

/**
 * Phone check 08.12.2026 (owner's salon cabinet in a phone browser, pl, 320 and 390 px):
 * W1 — the calendar fits the screen: no sideways page scroll, the whole week strip ("niedz. 13",
 * "›") and the bottom bar inside, the short date ("8 gru") not cut;
 * W2 — the hours fit their rail, "Podsumowanie dnia" has its margin, the grid starts at the first
 * working hour (no empty grey hour on top);
 * W3 — "Powiadomienia" stays on one line, its count on the label's corner;
 * W4 — the "Więcej" rows are not underlined and use the page's font.
 * Screenshots phone-check-*.
 */

type Salon = { email: string; organizationId: string; locationId: string };

const test = base.extend<{ salon: Salon }>({
  salon: async ({ page }, use) => {
    const salon: Salon = JSON.parse(
      execFileSync(process.execPath, [resolve('../api/scripts/demo-gestalt/index.mjs'), '--e2e'], {
        encoding: 'utf8',
      }),
    );
    await page.goto('/pl/login');
    await page.getByRole('link', { name: 'Zaloguj się kodem z e-maila' }).click();
    await page.getByLabel('E-mail', { exact: true }).fill(salon.email);
    await page.getByRole('button', { name: 'Wyślij kod' }).click();
    const mail = await waitForEmail(salon.email, /Kod logowania do aplikacji salonu/);
    await page.getByLabel('Kod z e-maila').fill(/Kod: (\d{6})/.exec(mail.text)![1]!);
    const [login] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/auth/code/verify')),
      page.getByRole('button', { name: 'Zaloguj się', exact: true }).click(),
    ]);
    expect(login.ok()).toBe(true);
    const { accessToken } = await login.json();
    try {
      await page.waitForURL(/\/pl\/app\/calendar/);
      await use(salon);
    } finally {
      // Keep isolated demo salons out of public discovery for the rest of the suite.
      await expect(
        await page.request.patch(
          `/v1/organizations/${salon.organizationId}/locations/${salon.locationId}`,
          {
            headers: { Authorization: 'Bearer ' + accessToken },
            data: { version: 1, onlineBookingEnabled: false },
          },
        ),
      ).toBeOK();
    }
  },
});

const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

/** Every element of `selector` ends inside the screen. */
async function expectInside(page: Page, selector: string, width: number) {
  const rights = await page
    .locator(selector)
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right));
  expect(rights.length).toBeGreaterThan(0);
  for (const right of rights) expect(right).toBeLessThanOrEqual(width + 0.5);
}

/** Text that fits its box (no "…", nothing under the next element). */
const fits = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluateAll((els) => els.map((el) => el.scrollWidth <= el.clientWidth + 1));

test('the owner cabinet fits a phone: calendar, bottom bar and "Więcej" (phone check W1–W4)', async ({
  page,
  salon,
}) => {
  expect(salon.email).toBeTruthy();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 760 });
    await page.goto('/pl/app/calendar');
    const grid = page.getByTestId('calendar-day');
    await expect(grid).toBeVisible();
    const summary = page.getByRole('button', { name: 'Podsumowanie dnia' });
    await expect(summary).toBeVisible();

    // W1: nothing makes the page wider than the phone.
    expect(await pageWidth(page)).toBeLessThanOrEqual(width);
    await expectInside(page, '.week-strip button', width);
    await expect(page.locator('.week-strip button')).toHaveCount(9);
    await expect(page.locator('.week-strip button').nth(7)).toContainText('niedz.');
    await expectInside(page, '.bottom-nav a', width);
    // The short date and the toolbar's buttons are whole.
    expect(await fits(page, '[data-testid="cal-date-short"]')).toEqual([true]);
    expect(await fits(page, '.week-strip button > span')).not.toContain(false);

    // W2: the hours fit the rail; the first one is the grid's top, labelled.
    const hours = page.locator('.rail div');
    expect(await fits(page, '.rail div')).not.toContain(false);
    await expect(hours.first()).toHaveText(/^\d{2}:00$/);
    const firstWork = await grid
      .locator('.work')
      .evaluateAll((els) => Math.min(...els.map((el) => (el as HTMLElement).offsetTop)));
    expect(firstWork).toBe(0);
    // "Podsumowanie dnia" keeps the page's margin.
    expect((await summary.boundingBox())!.x).toBeGreaterThanOrEqual(12);

    // W3: "Powiadomienia" on one line; its count (when there is one) on the label's corner.
    const bell = page.locator('.bottom-nav a', { hasText: 'Powiadomienia' });
    const label = bell.locator(':scope > span');
    const box = (await label.boundingBox())!;
    expect(box.height).toBeLessThan(24);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    const badge = bell.locator('.badge');
    if (await badge.count()) {
      const b = (await badge.boundingBox())!;
      expect(b.y + b.height).toBeLessThanOrEqual(box.y + 1);
      expect(b.x + b.width).toBeLessThanOrEqual(width);
    }
    await page.screenshot({ path: `e2e/screenshots/phone-check-calendar-${width}.png` });

    // W4: "Więcej" — rows, not underlined links; one font, the page's.
    await page.goto('/pl/app/more');
    const rows = page.locator('.more-list a.list-row');
    await expect(rows.first()).toBeVisible();
    const looks = await rows.evaluateAll((els) =>
      els.map((el) => {
        const own = getComputedStyle(el);
        return {
          line: own.textDecorationLine,
          font: own.fontFamily,
          body: getComputedStyle(document.body).fontFamily,
        };
      }),
    );
    for (const look of looks) {
      expect(look.line).toBe('none');
      expect(look.font).toBe(look.body);
    }
    expect(await pageWidth(page)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `e2e/screenshots/phone-check-more-${width}.png` });
  }
});
