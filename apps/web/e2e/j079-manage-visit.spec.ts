import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { freshAddress } from './addresses';
import {
  bookOnline,
  createSalon,
  failFirst,
  fillSalon,
  foreignWords,
  json,
  problemsAtWidths,
  signInClient,
  tabTo,
  warsawDay,
  WEB_LOCALES,
  type WebSalon,
} from './web-salon';
import { formatDay } from '../lib/time';

/** J079: the visit's link, its move and cancellation, the review and the waiting list link. */
let salon: WebSalon;
let data: Awaited<ReturnType<typeof fillSalon>>;
test.beforeAll(async ({ request }) => {
  salon = await createSalon(request);
  data = await fillSalon(salon);
});
test.beforeEach(({ page }) => page.setExtraHTTPHeaders(freshAddress()));

const address = () => `j079-${randomUUID()}@example.com`;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' });

test('J079: the visit link fits in every mode and language, before and after cancelling', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const { manageToken } = await bookOnline(request, salon, {
    serviceId: data.dear.id,
    staffId: data.long.id,
    start: warsawDay(3) + 'T10:00:00Z',
    email: address(),
  });
  const broken: string[] = [];
  const look = async (label: string, locale: string) => {
    broken.push(...(await problemsAtWidths(page, label)));
    broken.push(...(await foreignWords(page, locale)).map((word) => `${label}: "${word}"`));
  };
  for (const locale of WEB_LOCALES) {
    await page.goto(`/${locale}/m/${manageToken}`);
    await expect(page.locator('.btn--danger')).toBeVisible();
    await look(`j079-${locale}-view`, locale);
    await page.locator('.btn--danger').click();
    await look(`j079-${locale}-cancel`, locale);
    await page.goto(`/${locale}/m/${manageToken}?action=move`);
    await page.locator('.times button').first().click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await look(`j079-${locale}-move`, locale);
  }
  await json(
    await request.post(`/v1/public/appointments/${manageToken}/cancel`, {
      headers: freshAddress(),
      data: {},
    }),
  );
  for (const locale of WEB_LOCALES) {
    await page.goto(`/${locale}/m/${manageToken}`);
    await expect(page.locator('.summary')).toBeVisible();
    await expect(page.locator('.btn--danger')).toHaveCount(0);
    await look(`j079-${locale}-cancelled`, locale);
  }
  expect(broken).toEqual([]);
});

test('J079: the visit is moved and cancelled with the keyboard at 320 px', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const { manageToken } = await bookOnline(request, salon, {
    serviceId: data.free.id,
    staffId: data.anna.id,
    start: warsawDay(3) + 'T10:00:00Z',
    email: address(),
  });
  await failFirst(page, /\/availability\?/);
  await page.goto(`/pl/m/${manageToken}`);
  await tabTo(page, button(page, 'Zmień termin'));
  await page.keyboard.press('Enter');
  // The free times fail once: said there, with a way on.
  await tabTo(page, button(page, 'Spróbuj ponownie'));
  await expect(page.locator('main .spinner')).toHaveCount(0);
  await page.keyboard.press('Enter');
  // A whole free day: about forty times.
  await tabTo(page, button(page, formatDay(warsawDay(2), 'pl-PL')));
  await page.keyboard.press('Enter');
  await tabTo(page, page.locator('.times button').first());
  await page.keyboard.press('Enter');
  // The question is on the screen, not somewhere under forty free times.
  await expect(page.getByRole('alertdialog')).toBeInViewport({ ratio: 0.9 });
  await tabTo(page, button(page, 'Tak, przenieś'), 6);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Termin zmieniony.')).toBeVisible();

  await tabTo(page, button(page, 'Odwołaj wizytę'));
  await page.keyboard.press('Enter');
  await tabTo(page, page.getByRole('textbox'));
  await page.keyboard.type('Ż'.repeat(310));
  await expect(page.getByRole('textbox')).toHaveValue('Ż'.repeat(300));
  await tabTo(page, button(page, 'Tak, odwołaj'));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Wizyta odwołana.').first()).toBeVisible();
  await expect(button(page, 'Odwołaj wizytę')).toHaveCount(0);
});

test('J079: too late to change a visit of a salon without a phone', async ({ page, request }) => {
  const strict = await createSalon(request, { clientCancelDeadlineMinutes: 10_080 });
  const { cut, anna } = await fillSalon(strict);
  const { manageToken } = await bookOnline(request, strict, {
    serviceId: cut.id,
    staffId: anna.id,
    start: warsawDay(3) + 'T10:00:00Z',
    email: address(),
  });
  await page.goto(`/pl/m/${manageToken}?action=cancel`);
  await expect(page.locator('.summary')).toContainText('Haircut · Anna');
  await expect(button(page, 'Odwołaj wizytę')).toHaveCount(0);
  await expect(page.locator('a[href^="tel:"]')).toHaveCount(0);
  expect(await problemsAtWidths(page, 'j079-pl-late')).toEqual([]);
});

test('J079: a review of a past visit with 1000 characters without a space', async ({
  page,
  request,
}) => {
  const email = address();
  await json(
    await request.put(`${salon.base}/review-settings`, {
      headers: salon.auth,
      data: { version: 0, enabled: true, requestHours: 2 },
    }),
  );
  const client = await salon.post(
    `${salon.org}/customers`,
    {
      name: 'Review Client',
      phone: '+48600100333',
      email,
    },
    request,
  );
  const visit = await salon.post(
    `${salon.base}/appointments`,
    {
      staffId: data.long.id,
      serviceId: data.cut.id,
      start: warsawDay(-1) + 'T11:00:00Z',
      alreadyHappened: true,
      customerId: client.id,
    },
    request,
  );
  await signInClient(page, email);
  await page.goto(`/pl/c/${visit.id}#review`);
  await expect(page.getByRole('radio').first()).toBeVisible();
  await button(page, 'Wyślij opinię').click();
  await expect(page.getByRole('radio').first()).toBeFocused();
  await tabTo(page, page.getByRole('radio').nth(3), 6);
  await page.keyboard.press('Space');
  await page.locator('.review-form textarea').fill('a'.repeat(1000));
  expect(await problemsAtWidths(page, 'j079-pl-review-form')).toEqual([]);
  await button(page, 'Wyślij opinię').click();
  await expect(page.locator('.review-text')).toHaveText('a'.repeat(1000));
  expect(await problemsAtWidths(page, 'j079-pl-review-sent')).toEqual([]);
  // Everyone sees it on the salon's page now.
  await page.goto(`/pl/b/${salon.slug}`);
  await page.locator('summary', { hasText: /opini/i }).first().click();
  await expect(page.getByText('a'.repeat(1000))).toBeVisible();
  expect(await problemsAtWidths(page, 'j079-pl-review-public')).toEqual([]);
});

test('J079: a busy server is not "not found" on the waiting list links', async ({ page }) => {
  for (const [path, api] of [
    ['w', 'waitlist'],
    ['wo', 'waitlist-offers'],
  ] as const) {
    await failFirst(page, new RegExp(`/v1/public/${api}/`));
    await page.goto(`/pl/${path}/${'x'.repeat(43)}`);
    await expect(button(page, 'Spróbuj ponownie')).toBeVisible();
    await expect(page.getByText('Nie znaleziono.')).toHaveCount(0);
    await button(page, 'Spróbuj ponownie').click();
    await expect(page.getByText('Nie znaleziono.')).toBeVisible();
    await expect(button(page, 'Spróbuj ponownie')).toHaveCount(0);
  }
});
