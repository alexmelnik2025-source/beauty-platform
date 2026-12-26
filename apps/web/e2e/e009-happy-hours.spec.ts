import { expect, test, type Page } from '@playwright/test';

function rule(id: string, discountPercent: number) {
  return {
    id,
    discountPercent,
    kind: 'hours',
    start: '10:00',
    end: '13:00',
    weekdays: [1],
    staffIds: [],
    serviceIds: [],
    lastMinuteHours: null,
  };
}
async function cabinet(page: Page, initial: ReturnType<typeof rule>[]) {
  await page.setViewportSize({ width: 320, height: 900 });
  const data: Record<string, unknown> = {
    refresh: { accessToken: 'test' },
    me: { user: { id: 'u', name: 'Anna' }, organizations: [{ id: 'org', name: 'Salon' }] },
    locations: [{ id: 'loc', name: 'Salon', timeZone: 'Europe/Warsaw', currency: 'PLN' }],
    permissions: {
      me: {
        role: 'owner',
        access: 'owner',
        permissions: { manageSettings: true, manageServices: true },
      },
    },
  };
  const state = { rules: initial, writes: [] as string[][] };
  await page.route('**/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.split('/').pop()!;
    if (path !== 'happy-hours') return route.fulfill({ json: data[path] ?? [] });
    if (req.method() === 'PUT') {
      const { rules, expectedRuleIds } = req.postDataJSON();
      state.writes.push(expectedRuleIds);
      if (
        expectedRuleIds &&
        JSON.stringify(expectedRuleIds) !== JSON.stringify(state.rules.map((r) => r.id))
      )
        return route.fulfill({
          status: 409,
          json: { error: { code: 'VERSION_CONFLICT', message: 'changed' } },
        });
      state.rules = rules.map((r: object, i: number) => ({
        ...r,
        id: state.writes.length + '-' + i,
      }));
    }
    return route.fulfill({ json: { rules: state.rules } });
  });
  await page.goto('/pl/app/happy-hours');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await expect(page.locator('.list-row')).toHaveCount(initial.length);
  return state;
}

test('first save guards an empty list, double submit sends once and deletion uses returned IDs', async ({
  page,
}) => {
  const state = await cabinet(page, []);
  await page.getByText('+ Dodaj promocję', { exact: true }).click();
  const form = page.getByRole('dialog').locator('form');
  await form.locator('input[type=checkbox]').first().check();
  await form.evaluate((f: HTMLFormElement) => {
    f.requestSubmit();
    f.requestSubmit();
  });
  await expect(form).toHaveCount(0);
  await page.getByRole('button', { name: 'Usuń promocję 1' }).click();
  await page.getByText('Tak, usuń').click();
  await expect(page.locator('.list-row')).toHaveCount(0);
  expect(state.writes).toEqual([[], ['1-0']]);
});

test('stale deletion shows the changed promotion without deleting it', async ({ page }) => {
  const state = await cabinet(page, [rule('a', 20)]);
  await page.getByRole('button', { name: 'Usuń promocję 1' }).click();
  state.rules = [rule('b', 35)];
  await page.getByText('Tak, usuń').click();
  await expect(page.locator('.list-row')).toContainText('−35%');
  expect(state.writes).toEqual([['a']]);
});

test('stale edit keeps typed discount and shows current rules, retry respects new order', async ({
  page,
}) => {
  const state = await cabinet(page, [rule('a', 20), rule('b', 25)]);
  await page.getByRole('button', { name: 'Zmień promocję 1' }).click();
  const dialog = page.getByRole('dialog');
  const percent = dialog.locator('input[inputmode=numeric]').first();
  await percent.fill('27');
  state.rules = [rule('c', 35), rule('d', 20)];
  const save = dialog.getByText('Zapisz', { exact: true });
  await save.click();
  await expect(dialog).toContainText('−35%');
  await expect(percent).toHaveValue('27');
  expect(state.writes).toEqual([['a', 'b']]);
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(state.writes[1]).toEqual(['c', 'd']);
  expect(state.rules.map((r) => r.discountPercent)).toEqual([35, 27]);
});

test('a replaced rule cannot be overwritten by its old position', async ({ page }) => {
  const state = await cabinet(page, [rule('a', 20)]);
  await page.getByRole('button', { name: 'Zmień promocję 1' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[inputmode=numeric]').first().fill('28');
  state.rules = [rule('b', 40)];
  await dialog.getByText('Zapisz', { exact: true }).click();
  await expect(dialog).toContainText('−40%');
  await dialog.getByRole('button', { name: 'Dodaj promocję' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.rules.map((r) => r.discountPercent)).toEqual([40, 28]);
});

test('after a night with an empty list the first promotion by a colleague survives', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-26T21:00:00Z'));
  const state = await cabinet(page, []);
  await page.getByText('+ Dodaj promocję', { exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=checkbox]').first().check();
  await page.clock.setFixedTime(new Date('2026-12-27T09:00:00Z'));
  state.rules = [rule('first', 45)];
  const save = dialog.getByText('Zapisz', { exact: true });
  await save.click();
  await expect(dialog).toContainText('−45%');
  await expect(dialog.locator('#hh-save-error')).toContainText('Ktoś zmienił promocje');
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toEqual([[], ['first']]);
  expect(state.rules.map((r) => r.discountPercent)).toEqual([45, 20]);
});
