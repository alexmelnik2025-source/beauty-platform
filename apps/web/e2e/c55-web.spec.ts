import { expect, test, type Page } from '@playwright/test';

const salon = {
  id: 'loc',
  slug: 'salon-test',
  version: 1,
  name: 'Salon',
  addressLine: 'Street 1',
  city: 'Warszawa',
  postalCode: '00-001',
  country: 'PL',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  languages: ['pl'],
  latitude: null,
  longitude: null,
  minLeadMinutes: 0,
  bookingHorizonDays: 30,
  clientCancelDeadlineMinutes: 60,
  reminderDaysBefore: 3,
  reminderHoursBefore: 0,
  rebookReminderDays: 0,
};
const base = '/v1/organizations/org/locations/loc';
const markets = [
  {
    country: 'PL',
    currency: 'PLN',
    timezone: 'Europe/Warsaw',
    postalCodePattern: '^[0-9]{2}-[0-9]{3}$',
  },
  { country: 'TR', currency: 'TRY', timezone: 'Europe/Istanbul', postalCodePattern: '^[0-9]{5}$' },
];

test.use({ viewport: { width: 320, height: 800 } });
async function open(page: Page, section: string) {
  const onboarding = section === 'onboarding';
  const routes: Record<string, unknown> = {
    '/v1/auth/refresh': { accessToken: 'test' },
    '/v1/me': {
      user: { id: 'owner', name: 'Owner', email: 'owner@example.com' },
      organizations: onboarding ? [] : [{ id: 'org', role: 'owner' }],
    },
    '/v1/organizations/org/permissions': {
      me: { role: 'owner', access: 'owner', permissions: {} },
    },
    '/v1/organizations/org/locations': [salon],
    '/v1/organizations/location-countries': markets,
    '/v1/me/push-subscriptions/public-key': { publicKey: 'test' },
    [base]: { ...salon, askDrink: true, drinkMenu: [{ id: 'tea', name: 'Tea', photoUrl: null }] },
    [base + '/photos']: [
      { id: 'a', url: '/a.jpg' },
      { id: 'b', url: '/b.jpg' },
    ],
  };
  await page.route('**/v1/**', (route) =>
    route.fulfill({ json: routes[new URL(route.request().url()).pathname] ?? [] }),
  );
  await page.goto(
    '/pl/app/' + (onboarding || section === 'more' ? section : 'settings?s=' + section),
  );
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
}

test('changing country updates the suggested zone and local phone prefix', async ({ page }) => {
  await open(page, 'salon');
  await page.locator('#salon-country').selectOption('TR');
  await page.locator('input[type=tel]').fill('05321234567');
  await page.getByLabel('Kod pocztowy').fill('34710');
  const patch = page.waitForRequest((r) => r.method() === 'PATCH');
  await page.locator('.unsaved-bar .btn').last().click();
  expect((await patch).postDataJSON()).toMatchObject({
    country: 'TR',
    currency: 'TRY',
    timezone: 'Europe/Istanbul',
    phone: '+905321234567',
  });
});

test('typing during save keeps later edits pending', async ({ page }) => {
  await open(page, 'salon');
  const address = page.locator('#salon-address');
  await address.fill('Street 2');
  const pending = gate();
  await page.route('**' + base, async (route) => {
    await pending.promise;
    await route.fulfill({ json: { ...salon, addressLine: 'Street 2', version: 2 } });
  });
  const sent = page.waitForRequest((r) => r.method() === 'PATCH');
  await page.locator('.unsaved-bar .btn').last().click();
  await sent;
  await address.fill('Street 3');
  const reload = page.waitForRequest('**/v1/me');
  pending.resolve();
  await reload;
  await expect(address).toHaveValue('Street 3', { timeout: 2000 });
  await expect(page.locator('.unsaved-bar')).toBeVisible();
  const retry = page.waitForRequest((r) => r.method() === 'PATCH');
  await page.locator('.unsaved-bar .btn').last().click();
  expect((await retry).postDataJSON()).toMatchObject({ addressLine: 'Street 3', version: 2 });
});

test('loading terms preserves the privacy text typed in the meantime', async ({ page }) => {
  await open(page, 'legal');
  const pending = gate();
  await page.route('**/legal-templates', async (route) => {
    await pending.promise;
    await route.fulfill({ json: { bookingTerms: 'Terms' } });
  });
  const sent = page.waitForRequest('**/legal-templates');
  await page.locator('[aria-labelledby=legal-title] button').first().click();
  await sent;
  const texts = page.locator('[aria-labelledby=legal-title] textarea');
  await texts.last().fill('My policy');
  pending.resolve();
  await expect(texts.first()).toHaveValue('Terms');
  await expect(texts.last()).toHaveValue('My policy', { timeout: 2000 });
});

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

for (const section of ['share', 'booking']) {
  test(
    section + ' selects the link for manual copying when clipboard access is denied',
    async ({ page }) => {
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async () => {
              throw new DOMException('Denied', 'NotAllowedError');
            },
          },
        }),
      );
      await open(page, section);
      const input = page.locator('.copy-field input').first();
      if (section === 'share') {
        await expect(input).toHaveValue(/\/s\/salon-test$/);
        await expect(page.locator('.qr-print svg title').first()).toHaveText(
          /\/s\/salon-test\?utm_source=qr$/,
        );
        await expect(page.locator('.copy-field textarea')).toHaveValue(
          /data-salon="salon-test" data-lang="pl"/,
        );
      } else await expect(input).toHaveValue(/\/pl\/b\/salon-test$/);
      const button = page.locator('.copy-field button').first();
      await button.click();
      await expect(button).toHaveText('Kopiuj', { timeout: 1500 });
      await expect(input).toBeFocused();
      expect(
        await input.evaluate((el: HTMLInputElement) =>
          el.value.slice(el.selectionStart!, el.selectionEnd!),
        ),
      ).toBe(await input.inputValue());
    },
  );
}

test('a stale tab sends its own version and keeps its draft on conflict', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await open(page, 'salon');
  await open(other, 'salon');
  for (const tab of [page, other])
    await tab.locator('#salon-address').fill(tab === page ? 'First' : 'Second');
  await page.route('**' + base, (route) =>
    route.fulfill({ json: { ...salon, addressLine: 'First', version: 2 } }),
  );
  await page.locator('.unsaved-bar .btn').last().click();
  await expect(page.locator('.unsaved-bar')).toHaveCount(0);
  await other.route('**' + base, (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } }),
  );
  const patch = other.waitForRequest((r) => r.method() === 'PATCH');
  await other.locator('.unsaved-bar .btn').last().click();
  expect((await patch).postDataJSON().version).toBe(1);
  await expect(other.locator('#settings-save-error')).toBeVisible();
  await expect(other.locator('#salon-address')).toHaveValue('Second');
});

test('double click during setup submits one organization and one salon', async ({ page }) => {
  await open(page, 'onboarding');
  await page.locator('#company-country').selectOption('PL');
  await page.locator('#salon-country').selectOption('TR');
  for (const [name, value] of Object.entries({
    orgName: 'Salon',
    city: 'Istanbul',
    postalCode: '34710',
    addressLine: 'Street 1',
  }))
    await page.locator('input[name=' + name + ']').fill(value);
  let orgs = 0;
  const locations: unknown[] = [];
  const pending = gate();
  await page.route('**/v1/organizations', (route) => {
    orgs++;
    return route.fulfill({ json: { id: 'org' } });
  });
  await page.route('**/v1/organizations/org/locations', async (route) => {
    await pending.promise;
    locations.push(route.request().postDataJSON());
    return route.fulfill({ status: 503, json: { error: { code: 'INTERNAL_ERROR' } } });
  });
  await page.getByRole('button', { name: 'Utwórz salon' }).dblclick();
  pending.resolve();
  await expect(page.locator('#onboarding-submit-error')).toBeVisible();
  expect(orgs).toBe(1);
  expect(locations).toEqual([
    expect.objectContaining({ timezone: 'Europe/Istanbul', currency: 'TRY', country: 'TR' }),
  ]);
});

test('denied browser notifications show instructions', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(Notification, 'permission', { value: 'denied' }),
  );
  await open(page, 'more');
  await expect(page.getByText(/Powiadomienia są zablokowane/)).toBeVisible();
});

test('photo order locks removal until the request finishes', async ({ page }) => {
  await open(page, 'salon');
  const pending = gate();
  await page.route('**/photos/order', async (route) => {
    await pending.promise;
    await route.fulfill({ status: 204 });
  });
  await page.locator('.salon-photo-actions').first().getByRole('button').click();
  const remove = page.locator('.photo-remove').first();
  await expect(remove).toBeDisabled();
  pending.resolve();
  await expect(remove).toBeEnabled();
  await expect(page.locator('.salon-photo-frame img').first()).toHaveAttribute('src', '/b.jpg');
});

test('unreadable photos and interrupted uploads allow retry after resizing', async ({ page }) => {
  await open(page, 'salon');
  const input = page.locator('#salon-photos input');
  await expect(input).toBeEnabled();
  for (const mimeType of ['image/heic', 'text/plain']) {
    await input.setInputFiles({
      name: mimeType === 'image/heic' ? 'broken.heic' : 'bad.txt',
      mimeType,
      buffer: Buffer.from('bad'),
    });
    await expect(page.locator('#salon-photos-add-error')).toBeVisible();
    await expect(input).toHaveValue('');
  }
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 5000;
    canvas.height = 2000;
    return canvas.toDataURL().split(',')[1]!;
  });
  const file = { name: 'large.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') };
  await page.route('**/loc/photos', (route) => route.abort(), { times: 1 });
  const failed = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/loc/photos'));
  await input.setInputFiles(file);
  await failed;
  await expect(input).toHaveValue('');
  await expect(page.locator('#salon-photos-add-error')).toBeVisible();
  await page.route('**/loc/photos', (route) => route.fulfill({ json: { id: 'c', url: '/c.jpg' } }));
  const upload = page.waitForRequest(
    (r) => r.method() === 'POST' && r.url().endsWith('/loc/photos'),
  );
  await input.setInputFiles(file);
  const body = (await upload).postDataBuffer()!;
  expect(body.length).toBeLessThanOrEqual(3 * 1024 * 1024);
  expect(
    await page.evaluate(async (data) => {
      const image = await createImageBitmap(
        new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]),
      );
      return image.width;
    }, body.toString('base64')),
  ).toBe(1600);
  await expect(page.locator('.photo-remove')).toHaveCount(3);
  await expect(page.locator('#salon-photos-add-error')).toHaveCount(0);
});

test('a refused drink deletion can be discarded to restore the saved menu', async ({ page }) => {
  await open(page, 'wishes');
  await page.locator('#wishes-title').waitFor();
  await page.locator('fieldset').getByRole('button', { name: 'Usuń', exact: true }).click();
  await page.route('**' + base, (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } }),
  );
  const patch = page.waitForRequest((r) => r.method() === 'PATCH');
  await page.locator('.unsaved-bar .btn').last().click();
  expect((await patch).postDataJSON().drinkMenu).toEqual([]);
  await expect(page.locator('#settings-save-error')).toBeVisible();
  await page.locator('.unsaved-bar .btn').first().click();
  await expect(page.locator('fieldset input[required]')).toHaveValue('Tea');
});
