import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 320, height: 900 } });
const date = '2026-07-14';
const location = { id: 'loc', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' };
const close = {
  closedAt: date + 'T20:00:00.000Z',
  closedByName: 'Anna',
  countedCashGrosze: 1000,
  expectedCashGrosze: 1000,
  differenceGrosze: 0,
  note: 'Bank',
};

async function calendar(page: Page) {
  const keys: (string | undefined)[] = [];
  const versions: (string | null | undefined)[] = [];
  const movements: unknown[] = [];
  const state = { lose: true, conflict: true, keys, versions };
  let current: typeof close | null = null;
  await page.clock.setFixedTime(new Date(date + 'T20:30:00Z'));
  await page.route('**/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const send = (json: unknown) => route.fulfill({ json });
    if (path.endsWith('/auth/refresh')) return send({ accessToken: 'test' });
    if (path.endsWith('/me'))
      return send({
        user: { name: 'Bob', id: 'b' },
        organizations: [{ id: 'org', name: 'Salon' }],
      });
    if (path.endsWith('/locations')) return send([location]);
    if (path.endsWith('/permissions'))
      return send({ me: { role: 'owner', access: 'owner', permissions: {} } });
    if (path.endsWith('/calendar'))
      return send({ location, staff: [], appointments: [], blocks: [], timeOff: [] });
    if (path.endsWith('/staff') || path.endsWith('/services')) return send([]);
    if (path.endsWith('/reports'))
      return send({
        from: date,
        location,
        scope: 'location',
        totals: { completed: 1, paid: 1 },
        tips: { totalGrosze: 0 },
        payments: [],
      });
    if (path.endsWith('/reports/till-close') || path.endsWith('/reports/till-movements')) {
      if (req.method() === 'POST') {
        keys.push(req.headers()['idempotency-key']);
        // Another cashier enters an identical movement while our request is lost.
        if (keys.length === 1 || !state.lose)
          movements.push({
            ...req.postDataJSON(),
            id: String(keys.length),
            createdAt: close.closedAt,
            createdByName: state.lose ? 'Anna' : 'Bob',
          });
        if (state.lose) return route.abort();
      }
      if (req.method() === 'PUT') {
        versions.push(req.postDataJSON().expectedClosedAt);
        current = close;
        if (state.conflict)
          return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
        current = { ...close, ...req.postDataJSON(), closedByName: 'Bob' };
      }
      return send({
        date,
        close: current,
        movements,
        expectedCashGrosze: 1000,
        visitsCashGrosze: 1000,
        vouchersCashGrosze: 0,
        cashInGrosze: 0,
        cashOutGrosze: 0,
        otherPayments: [],
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/pl/app/calendar?date=' + date);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  return state;
}

async function movement(page: Page) {
  await page.getByTestId('till-move').click();
  const form = page.getByTestId('till-move-form');
  await form.getByLabel(/Kwota/).fill('10');
  await form.getByLabel('Powód').fill('Bank');
  return form.getByRole('button', { name: 'Zapisz' });
}

test('a matching row is not confirmation, only a retry reuses the key', async ({ page }) => {
  const state = await calendar(page);
  const save = await movement(page);
  await save.click();
  await expect(page.getByTestId('till-moves')).toContainText('Anna');
  await expect(save).toBeEnabled();
  state.lose = false;
  await save.click();
  await expect(page.getByTestId('till-moves').locator('li')).toHaveCount(2);
  await (await movement(page)).dblclick();
  await expect(page.getByTestId('till-moves').locator('li')).toHaveCount(3);
  expect(state.keys).toHaveLength(3);
  expect(state.keys[0]).toBeTruthy();
  expect(state.keys[1]).toBe(state.keys[0]);
  expect(state.keys[2]).not.toBe(state.keys[0]);
});

test('editing the amount and starting over each create a fresh key', async ({ page }) => {
  const state = await calendar(page);
  const save = await movement(page);
  await save.click();
  await expect(page.getByTestId('till-moves')).toContainText('Anna');
  expect(state.keys[0]).toBeTruthy();
  const form = page.getByTestId('till-move-form');
  await form.getByLabel(/Kwota/).fill('12');
  await save.click();
  await expect(save).toBeEnabled();
  await form.getByRole('button', { name: 'Anuluj' }).click();
  state.lose = false;
  const reopened = await movement(page);
  await form.getByLabel(/Kwota/).fill('12');
  await reopened.click();
  await expect(form).toBeHidden();
  expect(new Set(state.keys).size).toBe(3);
});

test('a close between the last read and PUT preserves input and shows the winning record', async ({
  page,
}) => {
  const state = await calendar(page);
  await page.getByTestId('till-close').click();
  const form = page.getByTestId('till-close-form');
  const fields = form.getByRole('textbox');
  await fields.first().fill('17');
  await fields.nth(1).fill('Bob draft');
  const save = form.getByRole('button', { name: 'Zapisz' });
  await save.click();
  await expect(form.getByRole('alert')).toContainText('Anna');
  await expect(form.getByRole('alert')).toContainText('Bank');
  await expect(fields.first()).toHaveValue('17');
  await expect(fields.nth(1)).toHaveValue('Bob draft');
  await expect(save).toBeDisabled();
  expect(await form.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(320);
  await form.getByRole('button', { name: 'Anuluj' }).click();
  await page.getByRole('button', { name: 'Policz ponownie' }).click();
  state.conflict = false;
  await save.dblclick();
  await expect(page.getByTestId('till-closed')).toContainText('Bob');
  expect(state.versions).toEqual([null, close.closedAt]);
});
