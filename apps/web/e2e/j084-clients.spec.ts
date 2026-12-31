import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../lib/i18n/locales';
import {
  createSalon,
  fillSalon,
  foreignWords,
  problemsAtWidths,
  signInCabinet,
  tabTo,
  WEB_LOCALES,
  type WebSalon,
} from './web-salon';

/** J084: the list of clients and the client card with the awkward cards a salon really has. */
let salon: WebSalon;
const NAMELESS = 'W'.repeat(100);
test.beforeAll(async ({ request }) => {
  salon = await createSalon(request);
  await fillSalon(salon);
  await salon.post(`${salon.org}/customers`, {
    name: 'Everything Filled In',
    phone: '+48600100300',
    email: `${'long.address.'.repeat(4)}${randomUUID().slice(0, 8)}@example.com`,
    note: 'n'.repeat(1000),
    tags: Array.from({ length: 10 }, (_, i) => `${i}${'t'.repeat(29)}`),
    birthday: '02-29',
  });
});
const card = (page: Page) => page.getByRole('dialog').last();

test('J084: the list and the cards fit in four languages', async ({ browser }) => {
  test.setTimeout(420_000);
  const page = await signInCabinet(browser, salon);
  const broken: string[] = [];
  const look = async (label: string, locale: string) => {
    broken.push(...(await problemsAtWidths(page, label)));
    broken.push(...(await foreignWords(page, locale)).map((word) => `${label}: "${word}"`));
  };
  for (const locale of WEB_LOCALES) {
    const t = DICTIONARIES[locale];
    await page.goto(`/${locale}/app/clients`);
    await expect(page.getByText('Everything Filled In')).toBeVisible();
    await look(`j084-${locale}-list`, locale);
    for (const [name, client] of [
      ['full', 'Everything Filled In'],
      ['nameless', NAMELESS],
      ['regular', 'Regular Client'],
    ] as const) {
      await page
        .getByRole('button', { name: new RegExp(client) })
        .first()
        .click();
      await expect(
        card(page).getByRole('button', { name: t.common.save, exact: true }),
      ).toBeVisible();
      await card(page)
        .locator('details')
        .evaluateAll((all) => {
          for (const one of all) (one as HTMLDetailsElement).open = true;
        });
      await look(`j084-${locale}-${name}`, locale);
      await page.keyboard.press('Escape');
    }
    await page.getByRole('button', { name: t.clients.add }).first().click();
    await card(page).getByRole('button', { name: t.common.save, exact: true }).click();
    await expect(card(page).locator('.field-error').first()).toBeVisible();
    await look(`j084-${locale}-new`, locale);
    await page.keyboard.press('Escape');
    await page.getByRole('searchbox').fill('nobody like this ' + 'q'.repeat(60));
    await expect(page.getByText('Everything Filled In')).toHaveCount(0);
    await look(`j084-${locale}-nobody`, locale);
  }
  expect(broken).toEqual([]);
});

test('J084: a note is added with the keyboard to a client who left no phone', async ({
  browser,
}) => {
  const page = await signInCabinet(browser, salon);
  await page.goto('/pl/app/clients');
  const row = page.getByRole('button', { name: new RegExp(NAMELESS) }).first();
  await tabTo(page, row, 120);
  await page.keyboard.press('Enter');
  await tabTo(page, card(page).getByLabel('Notatka'));
  await page.keyboard.type('Allergic to nuts');
  await tabTo(page, card(page).getByRole('button', { name: 'Zapisz', exact: true }));
  await page.keyboard.press('Enter');
  await expect(card(page)).toHaveCount(0);
  await row.click();
  await expect(card(page).getByLabel('Notatka')).toHaveValue('Allergic to nuts');
  // A wrong number typed in is still refused under its field.
  await card(page).locator('input[type="tel"]').fill('12');
  await card(page).getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(card(page).locator('.field-error')).toBeVisible();
});
