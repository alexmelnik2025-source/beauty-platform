import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 320, height: 800 }, timezoneId: 'Asia/Tokyo' });

async function team(page: Page, own?: boolean) {
  // With `own` set: a specialist who runs the team but may not see other people's visits.
  const role = own === undefined ? 'manager' : 'staff';
  await page.clock.setFixedTime(new Date('2026-12-24T22:30:00Z'));
  const staff = {
    id: 's',
    userId: own ? 'u' : null,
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
        permissions: { manageTeam: true, viewAllAppointments: own === undefined },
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
            json: { affectedCount: 5, error: { code: 'APPOINTMENTS_IN_THE_WAY' } },
          })
        : route.fulfill({ json: {} });
    });
    await section.locator('form').evaluate((form) => {
      (form as HTMLFormElement).requestSubmit();
      (form as HTMLFormElement).requestSubmit();
    });
    await expect(section).toContainText('Liczba wizyt w czasie nieobecności: 5');
    // In the middle: at 200% its edge can lie on a fraction of a pixel.
    await section.getByRole('alert').evaluate((el) => el.scrollIntoView({ block: 'center' }));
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

for (const own of [false, true]) {
  test(`absence without access to other visits, own profile = ${own}`, async ({ page }) => {
    await team(page, own);
    const form = page.locator('section[aria-labelledby=staff-time-off] form');
    const start = '2027-03-27T18:00';
    const end = '2027-03-29T08:00';
    await form.locator('[name=start]').fill(start);
    await form.locator('[name=end]').fill(end);
    const calls: unknown[] = [];
    await page.route('**/time-off', (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: [] });
      const body = route.request().postDataJSON();
      calls.push(body);
      // The server refuses to count visits this person may not see.
      return body.checkAppointments && !own
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({ json: {} });
    });
    await form.getByText('Dodaj nieobecność').click();
    await expect(form.locator('[name=start]')).toHaveValue('');
    expect(calls).toEqual([{ start, end, ...(own ? { checkAppointments: true } : {}) }]);
  });
}

const nine = [{ weekday: 1, intervals: [{ start: '09:00', end: '18:00' }] }];
const typed = [{ weekday: 1, intervals: [{ start: '08:00', end: '18:00' }] }];

test('after a conflict the typed week can be saved over the hours that were announced', async ({
  page,
}) => {
  await team(page);
  const colleague = [{ weekday: 2, intervals: [{ start: '10:00', end: '14:00' }] }];
  const puts: unknown[] = [];
  await page.route('**/working-hours', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { weekly: colleague, overrides: [] } });
    puts.push(route.request().postDataJSON());
    return puts.length === 1
      ? route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } })
      : route.fulfill({ json: {} });
  });
  const start = page.locator('#hours-0-0-start');
  await start.fill('08:00');
  const save = page.getByRole('button', { name: 'Zapisz', exact: true });
  await save.click();
  await expect(page.locator('#staff-save-error')).toContainText('godziny pracy');
  await expect(start).toHaveValue('08:00');
  expect(puts).toHaveLength(1);
  await save.click();
  await expect(start).toHaveCount(0);
  expect(puts).toEqual([
    { expectedHours: nine, days: typed },
    { expectedHours: colleague, days: typed },
  ]);
});

for (const [name, weekly, expected] of [
  ['saved on the server', typed, typed],
  ['changed by a colleague', [], nine],
] as const) {
  test('retry after a lost weekly reply when the hours were ' + name, async ({ page }) => {
    await team(page);
    const puts: unknown[] = [];
    await page.route('**/working-hours', (route) => {
      if (route.request().method() === 'GET')
        return route.fulfill({ json: { weekly, overrides: [] } });
      puts.push(route.request().postDataJSON());
      return puts.length === 1 ? route.abort() : route.fulfill({ json: {} });
    });
    const start = page.locator('#hours-0-0-start');
    await start.fill('08:00');
    const save = page.getByRole('button', { name: 'Zapisz', exact: true });
    await save.click();
    await expect(page.locator('#staff-save-error')).toBeVisible();
    await expect(start).toHaveValue('08:00');
    await save.click();
    await expect(start).toHaveCount(0);
    // A colleague's change keeps the old starting point: the server warns about it first.
    expect(puts).toEqual([
      { expectedHours: nine, days: typed },
      { expectedHours: expected, days: typed },
    ]);
  });
}

for (const lost of [false, true]) {
  test('retry a special day after ' + (lost ? 'a lost reply' : 'a conflict'), async ({ page }) => {
    await team(page);
    const date = '2026-12-24';
    const mine = [{ start: '10:00', end: '14:00' }];
    const saved = lost ? mine : [{ start: '12:00', end: '16:00' }];
    const puts: unknown[] = [];
    await page.route('**/working-hours', (route) =>
      route.fulfill({ json: { weekly: nine, overrides: [{ date, intervals: saved }] } }),
    );
    await page.route('**/overrides/*', (route) => {
      puts.push(route.request().postDataJSON());
      if (puts.length > 1) return route.fulfill({ json: {} });
      return lost
        ? route.abort()
        : route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
    });
    const field = page.locator('input[name=date]');
    await field.fill(date);
    const save = page.getByText('Zapisz dzień specjalny', { exact: true });
    await save.click();
    await expect(page.locator('#special-add-error')).toBeVisible();
    await expect(field).toHaveValue(date);
    if (!lost) await expect(page.getByText(/12:00–16:00/)).toBeVisible();
    await save.click();
    await expect(field).toHaveValue('');
    expect(puts).toEqual([
      { expectedHours: [], intervals: mine },
      { expectedHours: saved, intervals: mine },
    ]);
  });
}

for (const weekly of [true, false]) {
  test(
    'N29 reviews and confirms only the proposed ' + (weekly ? 'week' : 'special day'),
    async ({ page }) => {
      await team(page);
      await page.addStyleTag({ content: 'html {font-size:200% !important}' });
      const calls: unknown[] = [];
      const id = '00000000-0000-4000-8000-000000000001';
      const confirmHours = 'a'.repeat(64);
      await page.route(weekly ? '**/working-hours' : '**/overrides/*', (route) => {
        if (route.request().method() !== 'PUT') return route.fallback();
        const body = route.request().postDataJSON();
        calls.push(body);
        if (body.confirmHours === confirmHours) return route.fulfill({ json: {} });
        return route.fulfill({
          status: 409,
          json: {
            error: { code: 'APPOINTMENTS_IN_THE_WAY' },
            confirmHours,
            affectedCount: 1,
            affectedVisits: [
              { id, startAt: '2026-12-28T08:00:00Z', endAt: '2026-12-28T08:45:00Z' },
            ],
          },
        });
      });
      const field = page.locator(weekly ? '#hours-0-0-start' : 'input[name=date]');
      const value = weekly ? '10:00' : '2026-12-28';
      await field.fill(value);
      const save = page.getByRole('button', {
        name: weekly ? 'Zapisz' : 'Zapisz dzień specjalny',
        exact: true,
      });
      await save.click();
      const dialog = page.getByRole('dialog', { name: 'Wizyty poza nowymi godzinami pracy (1)' });
      await expect(
        dialog.getByRole('link', { name: /Otwórz wizytę, 2026-12-28 · 09:00–09:45/ }),
      ).toHaveAttribute('href', '/pl/app/calendar?date=2026-12-28&visit=' + id);
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await dialog.getByRole('button', { name: 'Anuluj' }).click();
      await expect(field).toHaveValue(value);
      expect(calls).toHaveLength(1);
      await save.click();
      await dialog.getByRole('button', { name: 'Zapisz grafik bez zmiany wizyt' }).click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => calls.length).toBe(3);
      expect(calls[1]).toEqual(calls[0]);
      expect(calls[2]).toEqual({ ...(calls[0] as object), confirmHours });
    },
  );
}

test('N29 restoring ordinary hours requires agreement even without visit details', async ({
  page,
}) => {
  await team(page, false);
  const date = '2026-12-28';
  const confirmHours = 'e'.repeat(64);
  const attempts: (string | null)[] = [];
  await page.route('**/working-hours', (route) =>
    route.fulfill({
      json: {
        weekly: nine,
        overrides:
          attempts.length === 2 ? [] : [{ date, intervals: [{ start: '10:00', end: '19:00' }] }],
      },
    }),
  );
  await page.locator('input[name=date]').fill(date);
  await page.getByText('Zapisz dzień specjalny', { exact: true }).click();
  await page.route('**/overrides/**', (route) => {
    expect(route.request().method()).toBe('DELETE');
    const confirmation = new URL(route.request().url()).searchParams.get('confirmHours');
    attempts.push(confirmation);
    return confirmation === confirmHours
      ? route.fulfill({ status: 204 })
      : route.fulfill({
          status: 409,
          json: { error: { code: 'APPOINTMENTS_IN_THE_WAY' }, confirmHours },
        });
  });
  const remove = page.getByRole('button', { name: /Usuń: .*28/ });
  await remove.click();
  const dialog = page.getByRole('dialog', {
    name: 'Wizyty poza nowymi godzinami pracy',
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('link')).toHaveCount(0);
  expect(attempts).toEqual([null]);
  await dialog.getByRole('button', { name: 'Zapisz grafik bez zmiany wizyt' }).click();
  await expect(page.getByText('Przywrócono zwykłe godziny tego dnia.')).toBeVisible();
  expect(attempts).toEqual([null, confirmHours]);
});
