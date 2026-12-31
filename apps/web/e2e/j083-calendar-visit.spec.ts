import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../lib/i18n/locales';
import {
  createSalon,
  failFirst,
  fillSalon,
  foreignWords,
  layoutProblems,
  problemsAtWidths,
  signInCabinet,
  tabTo,
  warsawDay,
  WEB_LOCALES,
  type WebSalon,
} from './web-salon';

/** J083: the calendar and the visit, with a 100-letter client, long names and top prices. */
let salon: WebSalon;
let data: Awaited<ReturnType<typeof fillSalon>>;
test.beforeAll(async ({ request }) => {
  salon = await createSalon(request);
  data = await fillSalon(salon);
  await salon.post(`${salon.base}/time-blocks`, {
    staffId: data.anna.id,
    start: warsawDay(1) + 'T14:00:00Z',
    end: warsawDay(1) + 'T15:00:00Z',
    reason: 'Reserved for a long training day '.repeat(3),
  });
});
const sheet = (page: Page) => page.getByRole('dialog').last();
const visit = (page: Page, service: string | RegExp) =>
  page.locator('.event').filter({ hasText: service });

test('J083: the day, the week and every sheet of a visit fit in four languages', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const page = await signInCabinet(browser, salon);
  const broken: string[] = [];
  const look = async (label: string, locale: string) => {
    broken.push(...(await problemsAtWidths(page, label)));
    broken.push(...(await foreignWords(page, locale)).map((word) => `${label}: "${word}"`));
  };
  for (const locale of WEB_LOCALES) {
    const t = DICTIONARIES[locale];
    await page.goto(`/${locale}/app/calendar?date=${warsawDay(1)}`);
    await expect(visit(page, /^.*Premium long/)).toBeVisible();
    await look(`j083-${locale}-day`, locale);
    await page.getByRole('button', { name: t.calendar.weekView, exact: true }).click();
    await expect(page.getByTestId('calendar-week')).toBeVisible();
    await page.setViewportSize({ width: 320, height: 740 });
    const add = page.getByRole('button', { name: t.calendar.newAppointment, exact: true });
    await expect(add).toBeInViewport({ ratio: 1 });
    await look(`j083-${locale}-week`, locale);

    await page.goto(`/${locale}/app/calendar?visit=${data.expensive.id}`);
    await expect(sheet(page).getByRole('button', { name: t.appointment.reschedule })).toBeVisible();
    await look(`j083-${locale}-visit`, locale);
    await sheet(page).getByRole('button', { name: t.appointment.reschedule }).click();
    await look(`j083-${locale}-move`, locale);
    await page.goto(`/${locale}/app/calendar?visit=${data.expensive.id}`);
    await sheet(page).getByRole('button', { name: t.appointment.cancelVisit, exact: true }).click();
    await look(`j083-${locale}-cancel`, locale);

    // Came yesterday, not paid: the payment step.
    await page.goto(`/${locale}/app/calendar?visit=${data.nameless.id}`);
    await expect(sheet(page)).toContainText('WWW');
    // No phone was given: nobody hides it from the owner.
    await expect(sheet(page)).not.toContainText(t.appointment.contactsHidden);
    await look(`j083-${locale}-came`, locale);
    await sheet(page).getByRole('button', { name: t.daySummary.checkout }).click();
    await look(`j083-${locale}-checkout`, locale);

    await page.goto(`/${locale}/app/calendar?date=${warsawDay(-1)}`);
    await page.getByRole('button', { name: t.daySummary.title }).click();
    await expect(sheet(page)).toBeVisible();
    await look(`j083-${locale}-summary`, locale);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: t.calendar.newAppointment, exact: true }).click();
    // Every "fill this in" in turn is under its field; here the first one.
    await sheet(page).getByRole('button', { name: t.appointment.create, exact: true }).click();
    await expect(sheet(page).locator('.field-error').first()).toBeVisible();
    await look(`j083-${locale}-new`, locale);
    await sheet(page).getByRole('button', { name: t.calendar.blockTime, exact: true }).click();
    await look(`j083-${locale}-block`, locale);
  }
  expect(broken).toEqual([]);
});

test('J083: a very long specialist name does not push the others off a computer screen', async ({
  browser,
}) => {
  const page = await signInCabinet(browser, salon);
  await page.goto(`/pl/app/calendar?date=${warsawDay(1)}`);
  await expect(page.locator('.staff-head')).toHaveCount(3);
  for (const head of await page.locator('.staff-head').all()) {
    await expect(head).toBeInViewport({ ratio: 0.99 });
  }
  expect(await layoutProblems(page)).toEqual([]);
});

test('J083: a visit is opened, moved and closed with the keyboard', async ({ browser }) => {
  const page = await signInCabinet(browser, salon);
  await page.goto(`/pl/app/calendar?date=${warsawDay(1)}`);
  const free = visit(page, 'Free consultation');
  await tabTo(page, free, 150);
  await page.keyboard.press('Enter');
  await expect(sheet(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  await expect(free).toBeFocused();
  await page.keyboard.press('Enter');
  await tabTo(page, sheet(page).getByRole('button', { name: 'Przenieś' }));
  await page.keyboard.press('Enter');
  await tabTo(page, sheet(page).getByLabel('Godzina'));
  // 18:15, whatever clock this browser writes.
  await sheet(page).getByLabel('Godzina').fill('18:15');
  await tabTo(page, sheet(page).getByRole('button', { name: 'Przenieś wizytę' }));
  await page.keyboard.press('Enter');
  await expect(sheet(page)).toContainText('18:15');
  await page.keyboard.press('Escape');
  await expect(free).toContainText('18:15');
});

test('J083: a busy server when the calendar opens is not a salon without services', async ({
  browser,
}) => {
  const page = await signInCabinet(browser, salon);
  await page.clock.install();
  await failFirst(page, /\/services$/);
  let busy = true;
  await page.route(/\/v1\/.*\/calendar\?/, (route) =>
    busy
      ? route.fulfill({ status: 503, json: { error: { code: 'INTERNAL_ERROR', message: 'busy' } } })
      : route.fallback(),
  );
  await page.goto(`/pl/app/calendar?date=${warsawDay(1)}`);
  await expect(page.getByRole('alert').filter({ hasText: /\S/ }).first()).toBeVisible();
  await expect(page.locator('main .spinner')).toHaveCount(0);
  busy = false;
  await page.clock.fastForward(35_000);
  await expect(visit(page, 'Free consultation')).toBeVisible();
  await page.getByRole('button', { name: 'Nowa wizyta', exact: true }).click();
  await expect(sheet(page).getByRole('option', { name: /^Haircut/ })).toBeAttached();
});
