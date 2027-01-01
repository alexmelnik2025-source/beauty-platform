import { test, expect, type Page } from '@playwright/test';

const day = '2030-03-31';
const location = {
  id: 'loc',
  name: 'Salon',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  slotStepMinutes: 15,
};
const staff = [{ id: 'staff', active: true, displayName: 'Adam', serviceIds: ['cut'], days: [] }];
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(day + 'T09:59:00Z'));
  const replies: Record<string, unknown> = {
    refresh: { accessToken: 'test' },
    me: {
      user: { name: 'Adam', email: 'adam@example.com' },
      organizations: [{ id: 'org', name: 'Salon' }],
    },
    permissions: { me: { role: 'owner', access: 'owner', permissions: {} } },
    locations: [location],
    staff,
    services: [{ id: 'cut', name: 'Cut', active: true, durationMinutes: 30, priceGrosze: 5000 }],
    calendar: {
      location,
      staff,
      appointments: [
        {
          id: 'visit',
          staff: staff[0],
          service: { id: 'cut', name: 'Cut' },
          customer: { name: 'Ewa' },
          version: 1,
          date: day,
          time: '01:30',
          start: day + 'T00:30:00Z',
          end: day + 'T01:30:00Z',
          blockedUntil: day + 'T01:30:00Z',
          durationMinutes: 60,
          status: 'confirmed',
        },
      ],
      blocks: [],
      timeOff: [],
    },
  };
  await page.route('**/v1/**', (r) =>
    r.fulfill({ json: replies[new URL(r.request().url()).pathname.split('/').pop()!] ?? [] }),
  );
  await page.goto('/pl/app/calendar?date=' + day);
  await page.getByRole('button', { name: 'Nowa wizyta', exact: true }).first().click();
});
async function fill(page: Page) {
  const dialog = page.getByRole('dialog');
  await dialog.locator('select').nth(0).selectOption('cut');
  await dialog.locator('select').nth(1).selectOption('staff');
  await dialog.locator('fieldset input[required]').first().fill('Jan Kowalski');
  await dialog.locator('input[type=tel]').last().fill('500600700');
  return dialog.getByRole('button', { name: 'Zapisz wizytę' });
}

test('a late match cannot replace the selected phone for a namesake', async ({ page }) => {
  const search = page.getByRole('dialog').getByRole('searchbox');
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/customers?*', async (r) => {
    const id = new URL(r.request().url()).searchParams.get('search');
    if (id === 'Jan') await wait;
    await r.fulfill({ json: [{ id, name: 'Jan', phone: id }] });
  });
  const first = page.waitForRequest(/customers\?.*search=Jan/);
  await search.fill('Jan');
  await first;
  await search.fill('500600700');
  const match = page.getByRole('button', { name: 'Jan 500600700' });
  await expect(match).toBeVisible();
  const late = page.waitForResponse(/customers\?.*search=Jan/);
  release();
  await (await late).finished();
  await match.click();
  await expect(page.getByRole('dialog')).toContainText('500600700');
});

test('a failed client search is said at the field until the next search', async ({ page }) => {
  const dialog = page.getByRole('dialog');
  const search = dialog.getByRole('searchbox');
  await page.route('**/customers?*', (r) =>
    new URL(r.request().url()).searchParams.get('search') === 'Jan'
      ? r.abort()
      : r.fulfill({ json: [{ id: 'jan', name: 'Jan', phone: '500600700' }] }),
  );
  await search.fill('Jan');
  const failure = dialog
    .locator('.field')
    .filter({ has: page.getByRole('searchbox') })
    .getByRole('alert');
  await expect(failure).toBeVisible();
  await search.fill('Jan K');
  await expect(failure).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Jan 500600700' })).toBeVisible();
});

test('lost reply and corrected phone: return to calendar without a second booking', async ({
  page,
}) => {
  const save = await fill(page);
  const keys: string[] = [];
  await page.route('**/appointments', (r) => {
    keys.push(r.request().headers()['idempotency-key']!);
    return keys.length === 1
      ? r.abort()
      : r.fulfill({ status: 422, json: { error: { code: 'IDEMPOTENCY_KEY_REUSED' } } });
  });
  await save.click();
  await expect(page.locator('#new-item-save-error')).toBeVisible();
  await page.locator('input[type=tel]').last().fill('500600701');
  await save.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Kalendarz' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(keys).toEqual([expect.any(String), keys[0]]);
});

test('editing a note after the start cannot mark a scheduled visit as attended', async ({
  page,
}) => {
  const save = await fill(page);
  await page.clock.setFixedTime(new Date(day + 'T10:01:00Z'));
  await page.getByRole('dialog').locator('textarea').fill('Jan');
  await save.click();
  await expect(page.locator('#new-item-time-error')).toHaveText('Ten czas już minął.');
});

test('spring gap cannot silently book a different hour', async ({ page }) => {
  const save = await fill(page);
  await page.locator('input[type=time]').fill('02:30');
  await save.click();
  await expect(page.locator('#new-item-time-error')).toBeVisible();
});

test('a break cannot start in the spring gap', async ({ page }) => {
  await page.getByRole('dialog').getByRole('button', { name: 'Zablokuj czas' }).click();
  await page.locator('[data-field=start] select').selectOption('150');
  await page.getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(page.locator('#reservation-start-error')).toBeVisible();
});

test('a one-hour break spans midnight', async ({ page }) => {
  await page.getByRole('dialog').getByRole('button', { name: 'Zablokuj czas' }).click();
  await page.locator('[data-field=start] select').selectOption('1410');
  await expect(page.locator('[data-field=end] input')).toHaveValue('2030-04-01');
  const request = page.waitForRequest('**/time-blocks');
  await page.getByRole('button', { name: 'Zapisz', exact: true }).click();
  expect((await request).postDataJSON()).toMatchObject({
    start: day + 'T21:30:00.000Z',
    end: day + 'T22:30:00.000Z',
  });
});

test('move summary shows real end after spring clock change', async ({ page }) => {
  await page.keyboard.press('Escape');
  await page.route('**/reschedule', (r) =>
    r.fulfill({ status: 409, json: { error: { code: 'OUTSIDE_WORKING_HOURS' } } }),
  );
  const visit = page.locator('button.event').filter({ hasText: 'Ewa' });
  await visit.hover();
  const box = (await visit.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 170, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('move-summary')).toContainText('01:30–03:30');
  await narrowDialog(page);
});

test('outside-hours retry requires consent and double submit sends once', async ({ page }) => {
  const save = await fill(page);
  const calls: boolean[] = [];
  await page.route('**/appointments', (r) => {
    calls.push(r.request().postDataJSON().allowOutsideHours);
    return calls.length === 1
      ? r.fulfill({ status: 409, json: { error: { code: 'OUTSIDE_WORKING_HOURS' } } })
      : r.fulfill({ json: {} });
  });
  await save.evaluate((button) => {
    if (button instanceof HTMLButtonElement) {
      button.click();
      button.click();
    }
  });
  await page.getByLabel('Zapisz także poza godzinami pracy').check();
  await save.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(calls).toEqual([false, true]);
});

test('a one-hour break during the repeated autumn hour keeps its duration', async ({ page }) => {
  await page.getByRole('dialog').getByRole('button', { name: 'Zablokuj czas' }).click();
  await page.locator('[data-field=start] input').fill('2030-10-27');
  await page.locator('[data-field=start] select').selectOption('150');
  const request = page.waitForRequest('**/time-blocks');
  await page.getByRole('button', { name: 'Zapisz', exact: true }).click();
  expect((await request).postDataJSON()).toMatchObject({
    start: '2030-10-27T00:30:00.000Z',
    end: '2030-10-27T01:30:00.000Z',
  });
});

test('lost break reply and changed time offer a calendar check', async ({ page }) => {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Zablokuj czas' }).click();
  const keys: string[] = [];
  await page.route('**/time-blocks', (r) => {
    keys.push(r.request().headers()['idempotency-key']!);
    return keys.length === 1
      ? r.abort()
      : r.fulfill({ status: 422, json: { error: { code: 'IDEMPOTENCY_KEY_REUSED' } } });
  });
  const save = dialog.getByRole('button', { name: 'Zapisz', exact: true });
  await save.click();
  await expect(page.locator('#reservation-save-error')).toBeVisible();
  await page.locator('[data-field=start] select').selectOption('900');
  await save.click();
  await dialog.getByRole('button', { name: 'Kalendarz' }).click();
  await expect(dialog).toHaveCount(0);
  expect(keys).toEqual([expect.any(String), keys[0]]);
});

for (const absence of [false, true])
  test(`${absence ? 'a day off' : 'a break'} over visits needs a second yes and is sent once more after a lost reply`, async ({
    page,
  }) => {
    const dialog = page.getByRole('dialog');
    if (absence) {
      await page.keyboard.press('Escape');
      await page.locator('.slot-btn').first().press('Enter');
      await page.getByRole('button', { name: 'Dzień wolny / nieobecność' }).click();
    } else await dialog.getByRole('button', { name: 'Zablokuj czas' }).click();
    const sent: { body: Record<string, unknown>; key?: string }[] = [];
    await page.route(absence ? '**/time-off' : '**/time-blocks', (r) => {
      const body = r.request().postDataJSON();
      sent.push({ body, key: r.request().headers()['idempotency-key'] });
      const agreed = absence ? !body.checkAppointments : body.allowAppointments;
      if (!agreed)
        return r.fulfill({
          status: 409,
          json: { affectedCount: 2, error: { code: 'APPOINTMENTS_IN_THE_WAY' } },
        });
      return sent.length === 3 ? r.abort() : r.fulfill({ status: 201, json: {} });
    });
    const reason = dialog.getByLabel('Powód (opcjonalnie)');
    await reason.fill('Szkolenie');
    const save = dialog.getByRole('button', { name: 'Zapisz', exact: true });
    await save.click();
    const question = dialog.getByRole('alertdialog', { name: 'Tu są już wizyty' });
    await expect(question).toContainText('W tym czasie są umówione wizyty: 2.');
    await question.getByRole('button', { name: 'Wróć' }).click();
    await expect(question).toHaveCount(0);
    await expect(reason).toHaveValue('Szkolenie');
    await save.click();
    await question.getByRole('button', { name: 'Zablokuj mimo to' }).click();
    await expect(page.locator('#reservation-save-error')).toBeVisible();
    await save.click();
    await expect(dialog).toHaveCount(0);
    expect(sent).toHaveLength(4);
    expect(sent[3]).toEqual(sent[2]);
  });

test('a break stretched over a visit in the calendar asks before saving', async ({ page }) => {
  await page.keyboard.press('Escape');
  const block = {
    id: 'rest',
    staffId: 'staff',
    start: day + 'T10:00:00.000Z',
    end: day + 'T11:00:00.000Z',
    date: day,
    time: '12:00',
    reason: 'Obiad',
    seriesId: null,
    version: 3,
    deleted: false,
  };
  await page.route('**/calendar?*', (r) =>
    r.fulfill({
      json: { location, staff, appointments: [], blocks: [block], timeOff: [] },
    }),
  );
  const sent: Record<string, unknown>[] = [];
  await page.route('**/time-blocks/rest', (r) => {
    const body = r.request().postDataJSON();
    sent.push(body);
    return body.allowAppointments
      ? r.fulfill({ json: { ...block, ...body } })
      : r.fulfill({
          status: 409,
          json: { affectedCount: 1, error: { code: 'APPOINTMENTS_IN_THE_WAY' } },
        });
  });
  await page.goto('/pl/app/calendar?date=' + day);
  await page.getByRole('slider', { name: /Obiad/ }).press('ArrowDown');
  const dialog = page.getByRole('dialog');
  const question = dialog.getByRole('alertdialog', { name: 'Tu są już wizyty' });
  await expect(question).toContainText('W tym czasie są umówione wizyty: 1.');
  await question.getByRole('button', { name: 'Zablokuj mimo to' }).click();
  await expect(dialog).toHaveCount(0);
  const end = day + 'T11:15:00.000Z';
  expect(sent).toEqual([
    { version: 3, end },
    expect.objectContaining({ version: 3, end, allowAppointments: true, reason: 'Obiad' }),
  ]);
});

async function narrowDialog(page: Page) {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(
    await dialog.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().width <= 320,
    ),
  ).toBe(true);
}

test('new visit and break fit 320px with large text', async ({ page }) => {
  await narrowDialog(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Zablokuj czas' }).click();
  await narrowDialog(page);
});
