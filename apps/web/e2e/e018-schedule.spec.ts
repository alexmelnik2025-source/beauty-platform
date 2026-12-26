import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 320, height: 800 }, timezoneId: 'Asia/Tokyo' });

async function team(page: Page) {
  const role = 'manager';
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
        access: role,
        permissions: { manageTeam: true, viewAllAppointments: true },
      },
      permissions: [],
    },
    staff: [staff],
    'working-hours': {
      weekly: [{ weekday: 1, intervals: [{ start: '09:00', end: '18:00' }] }],
      overrides: [],
    },
  };
  await page.route('**/v1/**', (route) => {
    const req = route.request();
    const key = new URL(req.url()).pathname.split('/').pop()!;
    return route.fulfill({ json: data[key] ?? [] });
  });
  await page.goto('/pl/app/team');
  await page.getByRole('button', { name: /Kasia/ }).click();
  await expect(page.locator('#hours-0-0-start')).toBeVisible();
}

test('a concurrent weekly change is rejected even after refreshing special days', async ({
  page,
}) => {
  await team(page);
  const start = page.locator('#hours-0-0-start');
  await start.fill('08:00');
  const original = [{ weekday: 1, intervals: [{ start: '09:00', end: '18:00' }] }];
  let expected;
  await page.route('**/working-hours', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { weekly: [], overrides: [] } });
    expected = route.request().postDataJSON().expectedHours;
    return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
  });
  await page.locator('input[name=date]').fill('2026-12-24');
  const refresh = page.waitForResponse('**/working-hours');
  await page.getByText('Zapisz dzień specjalny', { exact: true }).click();
  await refresh;
  await page.getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(page.locator('#staff-save-error')).toBeVisible();
  expect(expected).toEqual(original);
  await expect(page.locator('#staff-save-error')).toContainText('godziny pracy');
  await expect(start).toHaveValue('08:00');
});

test('today in Warsaw cannot overwrite another manager’s new special day', async ({ page }) => {
  await team(page);
  const date = page.locator('input[name=date]');
  await date.fill('2026-12-24');
  let expected;
  await page.route('**/overrides/*', (route) => {
    expected = route.request().postDataJSON().expectedHours;
    return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
  });
  await page.getByText('Zapisz dzień specjalny', { exact: true }).click();
  await expect(page.locator('#special-add-error')).toBeVisible();
  expect(expected).toEqual([]);
  await expect(date).toHaveValue('2026-12-24');
  await expect(page.locator('#special-add-error')).toContainText('godziny pracy');
});

for (const [start, end] of [
  ['2027-03-27T18:00', '2027-03-29T08:00'],
  ['2027-10-30T18:00', '2027-11-01T08:00'],
] as const) {
  test('warn before saving across ' + start, async ({ page }) => {
    await team(page);
    await page.addStyleTag({ content: 'html {font-size:200% !important}' });
    const section = page.locator('section[aria-labelledby=staff-time-off]');
    const from = section.locator('[name=start]');
    const to = section.locator('[name=end]');
    await from.fill(start);
    await to.fill(end);
    const calls: unknown[] = [];
    await page.route('**/time-off', (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: [] });
      const body = route.request().postDataJSON();
      calls.push(body);
      return body.checkAppointments
        ? route.fulfill({
            status: 409,
            json: { error: { code: 'APPOINTMENTS_IN_THE_WAY', details: { affectedCount: 5 } } },
          })
        : route.fulfill({ json: {} });
    });
    await section.locator('form').evaluate((form) => {
      (form as HTMLFormElement).requestSubmit();
      (form as HTMLFormElement).requestSubmit();
    });
    await expect(section).toContainText('Liczba wizyt w czasie nieobecności: 5');
    await section.getByRole('alert').scrollIntoViewIfNeeded();
    await expect(section.getByRole('alert')).toBeInViewport({ ratio: 1 });
    expect(calls).toEqual([{ start, end, checkAppointments: true }]);
    await expect(from).toHaveValue(start);
    await expect(to).toHaveValue(end);
    await to.fill(end.replace('08', '09'));
    await expect(section.getByText('Dodaj mimo to')).toHaveCount(0);
    await to.fill(end);
    await section.getByText('Dodaj nieobecność').click();
    await section.getByText('Dodaj mimo to').click();
    await expect(from).toHaveValue('');
    expect(calls).toEqual([
      { start, end, checkAppointments: true },
      { start, end, checkAppointments: true },
      { start, end },
    ]);
  });
}

test('one absence request on double submit, draft survives network failure', async ({ page }) => {
  await team(page);
  const form = page.locator('section[aria-labelledby=staff-time-off] form');
  await form.locator('[name=start]').fill('2027-03-27T18:00');
  await form.locator('[name=end]').fill('2027-03-29T08:00');
  let calls = 0;
  await page.route('**/time-off', (route) => {
    calls++;
    return route.abort();
  });
  await form.evaluate((form) => {
    (form as HTMLFormElement).requestSubmit();
    (form as HTMLFormElement).requestSubmit();
  });
  await expect(page.locator('#absence-add-error')).toBeVisible();
  expect(calls).toBe(1);
  await expect(form.locator('[name=start]')).toHaveValue('2027-03-27T18:00');
});

test('retry after losing the weekly request uses the saved profile version', async ({ page }) => {
  await team(page);
  const versions: number[] = [];
  await page.route('**/staff/s', (route) => {
    versions.push(route.request().postDataJSON().version);
    return route.fulfill({ json: { version: 2 } });
  });
  await page.route('**/working-hours', (route) => route.abort());
  await page.locator('#hours-0-0-start').fill('08:00');
  const save = page.getByRole('button', { name: 'Zapisz', exact: true });
  await save.click();
  await expect(page.locator('#staff-save-error')).toBeVisible();
  await save.click();
  await expect.poll(() => versions).toEqual([1, 2]);
});

test('double submit saves a special day only once', async ({ page }) => {
  await team(page);
  let calls = 0;
  await page.route('**/overrides/*', (route) => {
    calls++;
    return route.abort();
  });
  await page.locator('input[name=date]').fill('2026-12-24');
  await page.locator('input[name=date]').evaluate((input) => {
    (input as HTMLInputElement).form!.requestSubmit();
    (input as HTMLInputElement).form!.requestSubmit();
  });
  await expect(page.locator('#special-add-error')).toBeVisible();
  expect(calls).toBe(1);
});
