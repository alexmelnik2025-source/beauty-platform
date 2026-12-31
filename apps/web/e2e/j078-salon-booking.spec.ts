import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import {
  createSalon,
  emailCode,
  failFirst,
  fillSalon,
  foreignWords,
  LONG_WORD,
  problemsAtWidths,
  tabTo,
  warsawDay,
  WEB_LOCALES,
  type WebSalon,
} from './web-salon';
import { formatDay } from '../lib/time';

/** J078: the salon's page and online booking on the real server, with awkward but possible data. */
let salon: WebSalon;
let data: Awaited<ReturnType<typeof fillSalon>>;
test.beforeAll(async ({ request }) => {
  salon = await createSalon(request);
  data = await fillSalon(salon);
});
test.beforeEach(({ page }) => page.setExtraHTTPHeaders(freshAddress()));

const DAY = formatDay(warsawDay(2), 'pl-PL');

test('J078: every booking step fits and speaks one language', async ({ page }) => {
  test.setTimeout(240_000);
  const broken: string[] = [];
  const look = async (label: string, locale: string) => {
    broken.push(...(await problemsAtWidths(page, label)));
    broken.push(...(await foreignWords(page, locale)).map((word) => `${label}: "${word}"`));
  };
  for (const [i, locale] of WEB_LOCALES.entries()) {
    // The time of the previous language is still held.
    const time = ['10:00', '12:00', '14:00', '16:00'][i]!;
    // "Wolne dziś" is there only until the salon closes: the page is judged once it is known.
    const freeToday = page.waitForResponse(/\/free-today$/);
    await page.goto(`/${locale}/b/${salon.slug}`);
    await expect(page.getByText('Free consultation')).toBeVisible();
    // Hidden from clients, although it has a visit in the calendar.
    await expect(page.getByText('Retired service')).toHaveCount(0);
    const { staffIds } = (await (await freeToday).json()) as { staffIds: string[] };
    await expect(page.locator('.free-today')).toHaveCount(staffIds.length > 0 ? 1 : 0);
    await page.locator('.salon-more > summary').click();
    await look(`j078-${locale}-services`, locale);

    await page.goto(`/${locale}/b/${salon.slug}?service=${data.dear.id}`);
    await expect(page.getByRole('button', { name: new RegExp(LONG_WORD) })).toBeVisible();
    await expect(page.locator('.c-free').first()).toBeVisible();
    await look(`j078-${locale}-staff`, locale);

    await page.goto(`/${locale}/b/${salon.slug}?service=${data.dear.id}&staff=${data.long.id}`);
    await page.locator('.day-strip button').nth(2).click();
    const slot = page.getByRole('button', { name: time, exact: true });
    await slot.waitFor();
    await look(`j078-${locale}-times`, locale);
    await slot.click();
    await page.locator('#booking-name').waitFor();
    // Every message of the form at once.
    await page.locator('form .btn--block').click();
    await expect(page.locator('#terms-error')).toBeVisible();
    await look(`j078-${locale}-details`, locale);
  }
  expect(broken).toEqual([]);
});

test('J078: a free service is booked with the keyboard only at 320 px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const email = `j078-${randomUUID()}@example.com`;
  await page.goto(`/pl/b/${salon.slug}`);
  const press = async (name: string | RegExp) => {
    await tabTo(page, page.getByRole('button', { name, exact: typeof name === 'string' }).first());
    await page.keyboard.press('Enter');
  };
  const type = async (label: string, text: string) => {
    await tabTo(page, page.getByLabel(label));
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(text);
  };
  await press(/^Free consultation/);
  await press(/^Anna/);
  await press(DAY);
  await press('10:00');
  await type('Imię i nazwisko', 'Anna Maria');
  await type('Telefon', '+48600100300');
  await type('E-mail', email);
  await tabTo(page, page.getByLabel(/Akceptuję regulamin/));
  await page.keyboard.press('Space');
  await press('Wyślij kod');
  await type('Kod z e-maila', await emailCode(email, /Kod potwierdzenia/));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
  await expect(page.locator('.summary')).toContainText('Free consultation · Anna');
  expect(await problemsAtWidths(page, 'j078-pl-done')).toEqual([]);
});

test('J078: a busy server is not "the salon takes no bookings"', async ({ page }) => {
  const salonFailed = await failFirst(page, new RegExp(`/v1/public/locations/${salon.slug}$`));
  await page.goto(`/pl/b/${salon.slug}?service=${data.cut.id}&staff=${data.anna.id}`);
  const retry = page.getByRole('button', { name: 'Spróbuj ponownie' });
  await expect(retry).toBeVisible();
  expect(salonFailed()).toBe(1);
  await expect(page.getByText('Ten salon nie przyjmuje teraz rezerwacji online.')).toHaveCount(0);

  // The salon loads now, its free times fail once: an error with a way on, not an endless wheel.
  await failFirst(page, /\/availability\?/);
  await retry.click();
  await expect(page.getByRole('heading', { name: 'Haircut' })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible();
  await expect(page.locator('main .spinner')).toHaveCount(0);
  await retry.click();
  await expect(page.getByRole('button', { name: DAY })).toBeVisible();
  await expect(retry).toHaveCount(0);

  await page.goto('/pl/b/no-such-salon-j078');
  await expect(page.getByText('Ten salon nie przyjmuje teraz rezerwacji online.')).toBeVisible();
});
