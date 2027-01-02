import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 320, height: 800 }, timezoneId: 'Asia/Tokyo' });

async function team(page: Page, role = 'owner') {
  await page.clock.setFixedTime(new Date('2026-12-24T22:30:00Z'));
  const staff = {
    id: 's',
    displayName: 'Kasia',
    active: true,
    serviceIds: [],
    languages: ['pl'],
    specialties: [],
    version: 1,
  };
  const overrides: { date: string; intervals: unknown[] }[] = [];
  const data: Record<string, unknown> = {
    refresh: { accessToken: 'test' },
    me: {
      user: { id: 'u', name: 'Anna', email: 'anna@example.com' },
      organizations: [{ id: 'o', name: 'Salon', role }],
    },
    locations: [{ id: 'l', name: 'Salon', timezone: 'Europe/Warsaw', defaultLocale: 'pl' }],
    permissions: {
      me: {
        role,
        access: role === 'staff' ? 'specialist_pro' : role,
        permissions: { manageTeam: true },
      },
      permissions: [],
    },
    staff: [staff],
    'calendar-link': {
      choices: [{ id: 'peer', displayName: 'Kasia', locationName: 'Studio Południe' }],
      linked: null,
      timezone: 'Europe/Warsaw',
      overlaps: [],
    },
    'working-hours': {
      weekly: [{ weekday: 1, intervals: [{ start: '09:00', end: '18:00' }] }],
      overrides,
    },
  };
  await page.route('**/v1/**', (route) => {
    const req = route.request();
    const key = new URL(req.url()).pathname.split('/').pop()!;
    if (req.method() === 'PUT' && req.url().includes('/overrides/'))
      overrides.push({ date: key, ...req.postDataJSON() });
    return route.fulfill({ json: data[key] ?? [] });
  });
  await page.goto('/pl/app/team');
  await page.getByRole('button', { name: /Kasia/ }).click();
  await expect(page.locator('#hours-0-0-start')).toBeVisible();
}

test('the salon can still set today’s hours when it is tomorrow in Tokyo', async ({ page }) => {
  await team(page);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  const date = page.locator('input[name=date]');
  await expect(date).toHaveAttribute('min', '2026-12-24');
  await date.fill('2026-12-24');
  await page.getByText('Zapisz dzień specjalny', { exact: true }).click();
  await expect(page.getByText(/24 grudnia/)).toBeVisible();
});

test('saving a special day preserves pending weekly hours', async ({ page }) => {
  await team(page);
  const start = page.locator('#hours-0-0-start');
  await start.fill('08:00');
  await page.locator('input[name=date]').fill('2026-12-26');
  await page.getByText('Zapisz dzień specjalny', { exact: true }).click();
  await expect(page.getByText(/26 grudnia/)).toBeVisible();
  await expect(start).toHaveValue('08:00');
});

test('overnight and overlapping shifts are rejected before writing the profile', async ({
  page,
}) => {
  await team(page);
  const writes: string[] = [];
  await page.route('**/staff/s', (route) => {
    writes.push(route.request().method());
    return route.fulfill({ status: 409, json: {} });
  });
  const save = page.getByRole('button', { name: 'Zapisz', exact: true });
  const end = page.locator('#hours-0-0-end');
  await end.fill('02:00');
  await save.click();
  await expect(end).toHaveAttribute('aria-invalid', 'true');
  await end.fill('18:00');
  await page.getByText('+ przedział', { exact: true }).first().click();
  await save.click();
  await expect(page.locator('#hours-0-1-start')).toHaveAttribute('aria-invalid', 'true');
  expect(writes).toEqual([]);
  await end.fill('14:00');
  await save.click();
  await expect(page.locator('#staff-save-error')).toBeVisible();
  expect(writes).toEqual(['PATCH']);
});

test('retrying a new specialist after a failed schedule uses the same creation key', async ({
  page,
}) => {
  await team(page);
  await page.keyboard.press('Escape');
  await page.getByText('+ Dodaj specjalistę').click();
  await page.locator('input[maxlength="80"]').first().fill('Ola');
  const keys: string[] = [];
  await page.route('**/locations/l/staff', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    keys.push(route.request().headers()['idempotency-key']!);
    return route.fulfill({ json: { id: 'new' } });
  });
  let attempts = 0;
  await page.route('**/staff/new/working-hours', (route) =>
    route.fulfill({ status: ++attempts === 1 ? 503 : 200, json: {} }),
  );
  const save = page.getByRole('button', { name: 'Zapisz', exact: true });
  await save.click();
  await expect(page.locator('#staff-save-error')).toBeVisible();
  await save.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(attempts).toBe(2);
  expect(keys[0]).toBeTruthy();
  expect(new Set(keys).size).toBe(1);
});

test('manager can correct and revoke an invitation but cannot invite another manager', async ({
  page,
}) => {
  await team(page, 'manager');
  await page.keyboard.press('Escape');
  await page.getByText('Dostęp i uprawnienia').click();
  await expect(page.getByText('+ Nowa kategoria')).toHaveCount(0);
  await page.getByText('+ Zaproś').click();
  await expect(page.getByLabel('Rola', { exact: true })).toHaveCount(0);
  const pending: { id: string; email: string; role: string; status: string }[] = [];
  let sends = 0;
  await page.route('**/invitations**', (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      sends++;
      pending.push({ ...req.postDataJSON(), id: 'i', status: 'pending' });
    }
    if (req.method() === 'DELETE') pending.pop();
    return route.fulfill({ json: pending });
  });
  const send = page.getByRole('button', { name: 'Zaproś', exact: true });
  await page.locator('#invite-email').fill('ola@');
  await page.locator('#invite-phone').fill('+48600100200');
  await send.click();
  await expect(page.locator('#invite-email-error')).toBeVisible();
  expect(sends).toBe(0);
  await page.locator('#invite-email').fill('ola@example.com');
  await send.dblclick();
  const revoke = page.getByRole('button', { name: 'Anuluj', exact: true });
  await expect(revoke).toBeVisible();
  expect(sends).toBe(1);
  expect(pending[0]?.role).toBe('staff');
  await revoke.click();
  await expect(revoke).toHaveCount(0);
  expect(pending).toHaveLength(0);
});

test('a refused deactivation leaves the card open and does not change services or hours', async ({
  page,
}) => {
  await team(page);
  const writes: string[] = [];
  await page.route('**/staff/s**', (route) => {
    const req = route.request();
    writes.push(req.method());
    return route.fulfill({ status: 409, json: { error: { code: 'CONFLICT' } } });
  });
  const active = page.getByLabel('Przyjmuje wizyty');
  await active.uncheck();
  await page.getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(page.locator('#staff-save-error')).toBeVisible();
  await expect(active).not.toBeChecked();
  expect(writes).toEqual(['PATCH']);
});

test('N101: a manager links calendars and can review the existing overlaps', async ({ page }) => {
  await team(page, 'manager');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await page.route('**/staff/s/calendar-link', (route) => {
    expect(route.request().method()).toBe('PUT');
    expect(route.request().postDataJSON()).toEqual({ otherStaffId: 'peer', linked: true });
    return route.fulfill({
      json: {
        choices: [],
        linked: { id: 'peer', displayName: 'Kasia', locationName: 'Studio Południe' },
        timezone: 'Europe/Warsaw',
        overlaps: [{ start: '2027-01-08 10:00', end: '2027-01-08 10:30' }],
      },
    });
  });
  await page.getByText('Pracuje też w:', { exact: true }).click();
  await page.getByRole('radio', { name: 'Studio Południe · Kasia' }).check();
  await page.getByRole('button', { name: 'Połącz kalendarze' }).click();
  await expect(page.getByText('2027-01-08 10:00 – 2027-01-08 10:30')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rozłącz kalendarze' })).toBeVisible();
});
