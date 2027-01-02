import { expect, test, type Page } from '@playwright/test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Stars } from '../components/reviews/Stars';
import { I18nProvider, LOCALES, fill } from '../lib/i18n';
import { DICTIONARIES } from '../lib/i18n/locales';

test.use({ viewport: { width: 320, height: 800 } });

async function open(page: Page, section: string) {
  const routes: Record<string, unknown> = {
    '/v1/auth/refresh': { accessToken: 'test' },
    '/v1/me': {
      user: { id: 'owner', name: 'Owner' },
      organizations: [{ id: 'org', role: 'owner' }],
    },
    '/v1/organizations/org/permissions': {
      me: { role: 'owner', access: 'owner', permissions: {} },
    },
    '/v1/organizations/org/locations': [
      { id: 'loc', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN', country: 'PL' },
    ],
    '/v1/organizations/org/locations/loc/waitlist': { items: [] },
  };
  await page.route('**/v1/**', (route) =>
    route.fulfill({ json: routes[new URL(route.request().url()).pathname] ?? [] }),
  );
  await page.goto('/pl/app/' + section);
  await page.addStyleTag({ content: 'html, body {font-size:32px !important}' });
}

test('saving a service keeps keyboard focus inside the sheet and sends only once', async ({
  page,
}) => {
  await open(page, 'services');
  const opener = page.getByRole('button', { name: '+ Dodaj usługę' }).first();
  await opener.click();
  const sheet = page.getByRole('dialog');
  const save = sheet.getByRole('button', { name: 'Zapisz', exact: true });
  await save.click();
  const name = sheet.locator('#service-field-name');
  await expect(name).toHaveAccessibleDescription('! Uzupełnij to pole.');
  await expect(
    sheet.getByRole('alert').filter({ hasText: 'Uzupełnij to pole.' }).first(),
  ).toBeVisible();
  await name.fill('Test');
  await sheet.locator('#service-field-priceGrosze').fill('50');
  let requests = 0;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/services', async (route) => {
    requests++;
    await pending;
    await route.fulfill({ status: 500, json: {} });
  });
  try {
    await save.click();
    await expect(save).toBeDisabled();
    await page.keyboard.press('Tab');
    await expect(sheet.locator('.sheet-head button')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(sheet.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Tab');
    await expect(sheet.locator('.sheet-head button')).toBeFocused();
    await save.click({ force: true });
    await page.keyboard.press('Space');
    await name.press('Enter');
    await expect.poll(() => requests).toBe(1);
  } finally {
    release();
  }
  await expect(save).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('title help stays within a narrow screen at double text size', async ({ page }) => {
  await open(page, 'waitlist');
  const button = page.locator('[aria-controls="waitlist-help"]');
  await button.click();
  for (const el of [button, page.locator('#waitlist-help p')]) {
    await expect(el).toBeVisible();
    expect
      .soft(
        await el.evaluate(
          (node) =>
            node.getBoundingClientRect().left >= 0 &&
            node.getBoundingClientRect().right <= innerWidth &&
            node.scrollWidth <= node.clientWidth &&
            node.scrollHeight <= node.clientHeight,
        ),
      )
      .toBe(true);
  }
});

test('stars announce the exact local rating', async ({ page }) => {
  for (const locale of LOCALES) {
    for (const value of [0, 4.5, 5]) {
      await page.setContent(
        renderToStaticMarkup(
          createElement(I18nProvider, {
            locale,
            t: DICTIONARIES[locale],
            children: createElement(Stars, { value }),
          }),
        ),
      );
      const n = locale === 'en' ? String(value) : String(value).replace('.', ',');
      expect
        .soft(await page.getByRole('img').getAttribute('aria-label'), locale)
        .toBe(fill(DICTIONARIES[locale].reviews.outOf, { n }));
    }
  }
});
