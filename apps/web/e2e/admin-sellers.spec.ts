import { expect, test } from '@playwright/test';
import { installAuditSession } from './audit-business';

test('platform admin verifies a seller and blocks with a reason from the phone menu', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  // CI has no platform admin account. Exercise the cabinet with a controlled admin session.
  await installAuditSession(page, 'owner');
  await page.route('**/v1/me', (route) =>
    route.fulfill({
      json: {
        user: { name: 'Jan' },
        organizations: [{ id: 'org', name: 'Salon', role: 'owner' }],
        isPlatformAdmin: true,
      },
    }),
  );
  // N94: the second step is made already.
  await page.route('**/v1/admin/access', (route) =>
    route.fulfill({
      json: {
        state: 'open',
        methods: { passkey: true, app: false },
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        passkeys: [],
        backupCodesLeft: 2,
      },
    }),
  );
  const seller = {
    id: 'shop',
    name: 'Studio',
    organization: { name: 'Salon' },
    status: 'pending',
    version: 2,
    profile: {
      legalName: 'Studio Sp. z o.o.',
      registrationCountry: 'PL',
      registrationNumber: '12345',
    },
  };
  const requests = [
    {
      id: 'wax',
      location: 'North',
      name: 'Wax 50 ml',
      cardName: 'Paste 50 ml',
      ean: '5901234123457',
    },
    {
      id: 'clay',
      location: 'South',
      name: 'Clay 100 ml',
      cardName: 'Gel 100 ml',
      ean: '5060970031966',
    },
  ];
  const reviews: object[] = [];
  await page.route('**/v1/admin/sellers/catalog-requests', (route) =>
    route.fulfill({ json: requests }),
  );
  await page.route('**/v1/admin/sellers/catalog-requests/*', (route) => {
    expect(route.request().method()).toBe('PATCH');
    const body = route.request().postDataJSON();
    reviews.push({ id: route.request().url().split('/').pop(), ...body });
    return route.fulfill({ json: body });
  });
  const writes: object[] = [];
  await page.route('**/v1/admin/sellers', (route) => route.fulfill({ json: [seller] }));
  await page.route('**/v1/admin/sellers/shop/status', (route) => {
    expect(route.request().method()).toBe('PATCH');
    const body = route.request().postDataJSON();
    writes.push(body);
    return route.fulfill({ json: { status: body.status, version: body.version + 1 } });
  });
  await page.route('**/v1/admin/sellers/shop/history', (route) =>
    route.fulfill({
      json: writes
        .map((body, id) => ({ ...body, id, actor: 'Jan', createdAt: '2026-12-23T12:15:00Z' }))
        .reverse(),
    }),
  );

  await page.goto('/pl/app/more');
  await page.getByRole('link', { name: 'Weryfikacja sprzedawców' }).click();
  const names = page.getByRole('region', { name: 'Nazwy produktów do sprawdzenia' });
  await expect(names).toContainText('Paste 50 ml');
  await expect(names).toContainText('Wax 50 ml');
  await page.addStyleTag({
    content:
      '#catalog-requests, section[aria-labelledby="catalog-requests"] * { font-size: 24px; }',
  });
  expect(await names.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await names
    .getByRole('listitem')
    .filter({ hasText: '5901234123457' })
    .getByRole('button', { name: 'Ten sam produkt' })
    .click();
  await expect(names.getByRole('listitem')).toHaveCount(1);
  await names.getByRole('button', { name: 'Inny produkt' }).click();
  await expect(names).toHaveCount(0);
  expect(reviews).toEqual([
    { id: 'wax', status: 'approved' },
    { id: 'clay', status: 'rejected' },
  ]);
  const row = page.getByRole('listitem').filter({ hasText: 'Studio Sp. z o.o.' });
  await expect(row.getByRole('status')).toHaveText('W trakcie');
  await row.getByRole('button', { name: 'Zweryfikowany' }).click();
  await expect(row.getByRole('status')).toHaveText('Zweryfikowany');
  await row.getByRole('button', { name: 'Zablokowany' }).click();
  const reason = row.getByLabel('Powód blokady');
  await reason.fill('  ');
  await row.getByRole('button', { name: 'Zablokuj' }).click();
  await expect(reason).toHaveAccessibleDescription(/Podaj powód blokady/);
  expect(writes).toEqual([{ status: 'verified', version: 2 }]);
  await reason.fill('  Błędny numer  ');
  await row.getByRole('button', { name: 'Zablokuj' }).click();
  await expect(row.getByRole('status')).toHaveText('Zablokowany');
  expect(writes).toEqual([
    { status: 'verified', version: 2 },
    { status: 'blocked', version: 3, reason: 'Błędny numer' },
  ]);
  await row.getByRole('button', { name: 'Dziennik zmian' }).click();
  await expect(row.locator('time')).toHaveCount(2);
  await expect(row.getByRole('list')).toContainText('Jan');
  await expect(row.getByRole('list')).toContainText('Błędny numer');
});
