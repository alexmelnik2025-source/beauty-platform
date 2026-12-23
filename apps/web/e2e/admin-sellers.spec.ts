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
