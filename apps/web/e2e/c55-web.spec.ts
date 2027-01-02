import { expect, test, type Page } from '@playwright/test';
import { companyNumberWords } from '../components/settings/companyNumberWords';
import { pl } from '../lib/i18n/pl';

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
async function open(
  page: Page,
  section: string,
  changes: Record<string, unknown> = {},
  company: Record<string, unknown> = {},
) {
  const onboarding = section === 'onboarding';
  const routes: Record<string, unknown> = {
    '/v1/auth/refresh': { accessToken: 'test' },
    '/v1/me': {
      user: { id: 'owner', name: 'Owner', email: 'owner@example.com' },
      organizations: onboarding ? [] : [{ id: 'org', role: 'owner' }],
    },
    '/v1/organizations/org': {
      id: 'org',
      name: 'GESTALT',
      address: 'Firmowa 2, 00-002 Warszawa',
      nip: '5223285019',
      registryNumber: null,
      country: 'PL',
      ...company,
    },
    [base + '/legal-templates']: {
      bookingTerms: '# Base terms',
      privacyPolicy: '# Base policy',
      missing: [],
    },
    '/v1/organizations/org/permissions': {
      me: { role: 'owner', access: 'owner', permissions: {} },
    },
    '/v1/organizations/org/locations': [salon],
    '/v1/organizations/location-countries': markets,
    '/v1/me/push-subscriptions/public-key': { publicKey: 'test' },
    [base]: {
      ...salon,
      ...changes,
      askDrink: true,
      drinkMenu: [{ id: 'tea', name: 'Tea', photoUrl: null }],
    },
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
  // Outside Poland: the salon writes its own texts, with the template to start from.
  await open(page, 'legal', { country: 'TR' });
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

test('a Polish salon uses the base texts until it writes its own, and can go back', async ({
  page,
}) => {
  await open(page, 'legal', { legalReady: true });
  const terms = page.getByRole('group', { name: 'Regulamin rezerwacji', exact: true });
  const save = page.locator('.unsaved-bar .btn').last();
  await expect(terms.getByText('✓ Tekst podstawowy')).toBeVisible();
  await terms.getByText('Przeczytaj').click();
  await expect(terms.getByRole('heading', { name: 'Base terms' })).toBeVisible();
  // Opened and saved unchanged: still the base text, which follows the salon's rules.
  await terms.getByRole('button', { name: 'Zmień tekst' }).click();
  await expect(terms.getByRole('textbox')).toHaveValue('# Base terms');
  let patch = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith(base));
  await save.click();
  expect((await patch).postDataJSON()).not.toHaveProperty('bookingTerms');
  await expect(page.locator('.unsaved-bar')).toBeHidden();
  // Its own text, emptied while writing, stays a field.
  await page.reload();
  await terms.getByRole('button', { name: 'Zmień tekst' }).click();
  await terms.getByRole('textbox').fill('');
  await expect(terms.getByRole('textbox')).toBeVisible();
  await terms.getByRole('textbox').fill('My terms');
  page.once('dialog', (dialog) => void dialog.dismiss());
  await terms.getByRole('button', { name: 'Przywróć tekst podstawowy' }).click();
  await expect(terms.getByRole('textbox')).toHaveValue('My terms');
  patch = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith(base));
  await save.click();
  const sent = (await patch).postDataJSON();
  expect(sent).toMatchObject({ bookingTerms: 'My terms' });
  // The salon's own old list of languages is left alone.
  expect(sent).not.toHaveProperty('languages');
  expect(sent).not.toHaveProperty('privacyPolicy');
});

test('going back to the base text removes the own one; company details are checked and saved first', async ({
  page,
}) => {
  await open(page, 'legal', { bookingTerms: 'Own terms', privacyPolicy: 'Own policy' });
  const terms = page.getByRole('group', { name: 'Regulamin rezerwacji', exact: true });
  page.once('dialog', (dialog) => void dialog.accept());
  await terms.getByRole('button', { name: 'Przywróć tekst podstawowy' }).click();
  await expect(terms.getByText('✓ Tekst podstawowy')).toBeVisible();
  await page.getByLabel(/^KRS/).fill('12');
  const save = page.locator('.unsaved-bar .btn').last();
  await save.click();
  await expect(page.getByLabel(/^KRS/)).toBeFocused();
  await expect(page.getByText('Wpisz 10 cyfr.')).toBeVisible();
  await page.getByLabel(/^KRS/).fill('0001081890');
  const sent: [string, unknown][] = [];
  page.on('request', (r) => {
    if (r.method() === 'PATCH') sent.push([new URL(r.url()).pathname, r.postDataJSON()]);
  });
  await save.click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[0]).toEqual(['/v1/organizations/org', { registryNumber: '0001081890' }]);
  expect(sent[1]).toEqual([base, expect.objectContaining({ bookingTerms: '' })]);
});

test('the salon languages are those of its bookable specialists', async ({ page }) => {
  await open(page, 'salon');
  await page.route('**' + base + '/staff', (route) =>
    route.fulfill({
      json: [
        { id: '1', displayName: 'Ola', active: true, serviceIds: ['s'], languages: ['pl', 'vi'] },
        { id: '2', displayName: 'Jan', active: true, serviceIds: ['s'], languages: ['pl'] },
        { id: '3', displayName: 'Recepcja', active: true, serviceIds: [], languages: ['de'] },
        { id: '4', displayName: 'Była', active: false, serviceIds: ['s'], languages: ['fr'] },
      ],
    }),
  );
  await page.reload();
  await expect(page.getByTestId('salon-languages').getByRole('listitem')).toHaveText([
    'polski Ola, Jan',
    'wietnamski Ola',
  ]);
});

test('a rare language of a specialist is found by typing, without letter marks', async ({
  page,
}) => {
  await open(page, 'salon');
  await page.goto('/pl/app/team');
  await page.getByRole('button', { name: '+ Dodaj specjalistę' }).click();
  const chosen = page.getByRole('group', { name: 'Języki', exact: true }).last();
  await expect(chosen.getByRole('button')).toHaveCount(6);
  await chosen.getByRole('button', { name: '+ Dodaj język' }).click();
  const search = page.getByLabel('Szukaj języka');
  await search.fill('qqq');
  await expect(page.getByText('Nie ma takiego języka.')).toBeVisible();
  await search.fill('WLO');
  await page.getByRole('button', { name: 'IT włoski' }).click();
  await expect(chosen.getByRole('button', { name: 'IT włoski' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // Taken off, it goes back to the search.
  await chosen.getByRole('button', { name: 'IT włoski' }).click();
  await expect(chosen.getByRole('button')).toHaveCount(6);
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

test('a company in the USA has one optional EIN and no Social Security number', async ({
  page,
}) => {
  await open(
    page,
    'legal',
    { country: 'US', state: 'TX', postalCode: '78701' },
    { country: 'US', nip: null },
  );
  const w = companyNumberWords.pl;
  const ein = page.getByLabel(w.ein);
  await expect(page.getByText(w.einHint)).toBeVisible();
  await expect(page.getByLabel(/KRS|NIP/)).toHaveCount(0);
  await ein.fill('123-45-6789');
  await page.locator('.unsaved-bar .btn').last().click();
  await expect(ein).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#company-nip-error')).toContainText(w.einHint);
  await ein.fill('123456789');
  const sent = page.waitForRequest(
    (r) => r.method() === 'PATCH' && r.url().endsWith('/v1/organizations/org'),
  );
  await page.locator('.unsaved-bar .btn').last().click();
  expect((await sent).postDataJSON()).toEqual({ nip: '123456789' });
});

test('an EU company has a VAT number with its own prefix and a free register number', async ({
  page,
}) => {
  await open(page, 'legal', { country: 'DE' }, { country: 'DE', nip: 'DE123456789' });
  const w = companyNumberWords.pl;
  await page.getByLabel(w.vat).fill('FR123456789');
  await page.locator('.unsaved-bar .btn').last().click();
  await expect(page.locator('#company-nip-error')).toContainText(
    w.badVat.replace('{prefix}', 'DE'),
  );
  await page.getByLabel(w.vat).fill('');
  await page.getByLabel(w.register).fill('HRB 12345 B');
  const sent = page.waitForRequest(
    (r) => r.method() === 'PATCH' && r.url().endsWith('/v1/organizations/org'),
  );
  await page.locator('.unsaved-bar .btn').last().click();
  expect((await sent).postDataJSON()).toEqual({ nip: '', registryNumber: 'HRB 12345 B' });
});

const american = {
  country: 'US',
  state: 'TX',
  postalCode: '78701',
  timezone: 'America/Chicago',
  currency: 'USD',
};

test('a salon in the USA writes its own legal texts, one in Germany may start from the template', async ({
  page,
}) => {
  const polish = page.getByText(pl.salonCountry.polishText);
  await open(page, 'legal', { country: 'DE', timezone: 'Europe/Berlin', currency: 'EUR' });
  await expect(polish).toBeVisible();
  await expect(page.getByRole('button', { name: 'Wstaw szablon' }).first()).toBeVisible();
  await page.unrouteAll();
  await open(page, 'legal', american);
  await expect(page.locator('textarea').first()).toBeVisible();
  await expect(polish).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Wstaw szablon' })).toHaveCount(0);
});

test('BLIK is offered for a gift card in Poland and not in the USA', async ({ page }) => {
  await open(page, 'salon');
  for (const [salonChanges, offered] of [
    [{}, 1],
    [american, 0],
  ] as const) {
    await page.route('**/v1/organizations/org/locations', (route) =>
      route.fulfill({ json: [{ ...salon, ...salonChanges }] }),
    );
    await page.route('**/vouchers', (route) => {
      if (route.request().resourceType() === 'document') return route.fallback();
      return route.fulfill({
        json: {
          vouchers: [],
          activeBalanceGrosze: 0,
          expiringSoon: { until: '2099-01-01', count: 0, balanceGrosze: 0 },
        },
      });
    });
    await page.goto('/pl/app/vouchers');
    await expect(page.locator('option', { hasText: 'Gotówka' })).not.toHaveCount(0);
    await expect(page.locator('option', { hasText: 'BLIK' })).toHaveCount(offered);
  }
});
