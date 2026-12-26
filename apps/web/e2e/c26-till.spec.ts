import { expect, test, type Page } from '@playwright/test';

test.use({ timezoneId: 'America/New_York', viewport: { width: 320, height: 900 } });
const date = '2026-07-14';
const location = { id: 'loc', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' };
const close = {
  closedAt: date + 'T21:40:00Z',
  closedByName: 'Anna',
  countedCashGrosze: 1000,
  expectedCashGrosze: 1000,
  differenceGrosze: 0,
};
const movement = {
  id: 'one',
  createdAt: date + 'T20:15:00Z',
  createdByName: 'Anna',
  kind: 'out',
  amountGrosze: 123450,
  note: 'Bank',
};

async function calendar(page: Page, closed = false, staff = false) {
  const state = {
    close: closed ? close : null,
    movements: closed ? [movement] : [],
    puts: 0,
    cards: 0,
    posts: 0,
    reads: 0,
    lose: false,
  };
  await page.clock.setFixedTime(new Date(date + 'T22:05:00Z'));
  await page.route('**/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const send = (json: unknown) => route.fulfill({ json });
    if (path.endsWith('/auth/refresh')) return send({ accessToken: 'test' });
    if (path.endsWith('/me'))
      return send({
        user: { name: 'Anna', id: 'a' },
        organizations: [{ id: 'org', name: 'Salon' }],
      });
    if (path.endsWith('/locations')) return send([location]);
    if (path.endsWith('/permissions'))
      return send({
        me: {
          role: staff ? 'staff' : 'owner',
          access: staff ? 'specialist' : 'owner',
          permissions: {},
        },
      });
    if (path.endsWith('/calendar'))
      return send({ location, staff: [], appointments: [], blocks: [], timeOff: [] });
    if (path.endsWith('/till-check/card')) {
      state.cards++;
      return route.fulfill({ status: state.cards === 1 ? 500 : 200, json: {} });
    }
    if (path.endsWith('/reports')) {
      state.reads++;
      return send({
        from: date,
        location,
        scope: 'location',
        totals: { completed: 1, paid: 1 },
        tips: { totalGrosze: 0 },
        payments: [],
      });
    }
    if (path.endsWith('/reports/till-close') || path.endsWith('/reports/till-movements')) {
      if (req.method() === 'PUT') {
        state.puts++;
        state.close = close;
      }
      if (req.method() === 'POST') {
        state.posts++;
        state.movements.push({ ...movement, ...req.postDataJSON() });
      }
      if (state.lose && req.method() !== 'GET') return route.abort();
      return send({
        date,
        close: state.close,
        movements: state.movements,
        expectedCashGrosze: 1000,
        visitsCashGrosze: 1000,
        vouchersCashGrosze: 0,
        cashInGrosze: 0,
        cashOutGrosze: 0,
        otherPayments: [{ method: 'card', totalGrosze: 500, visits: 1, vouchers: 0 }],
      });
    }
    if (path.endsWith('/staff') || path.endsWith('/services')) return send([]);
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/pl/app/calendar?date=' + date);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  return state;
}

test('yesterday after Warsaw midnight uses salon time for movements and closing', async ({
  page,
}) => {
  await calendar(page, true);
  await expect(page.getByTestId('till-moves')).toContainText('22:15');
  await expect(page.getByTestId('till-closed')).toContainText('23:40');
});

async function count(page: Page) {
  await page.getByTestId('till-close').click();
  const form = page.getByTestId('till-close-form');
  await form.getByRole('textbox').first().fill('10,00');
  return form;
}

test('another person closed the till while counting', async ({ page }) => {
  const state = await calendar(page);
  const form = await count(page);
  state.close = close;
  await form.getByRole('button', { name: 'Zapisz' }).click();
  await expect(form.getByRole('alert')).toContainText('Anna');
  expect(state.puts).toBe(0);
  await expect(form.getByRole('textbox').first()).toHaveValue('10,00');
});

test('invalid terminal total cannot be silently discarded', async ({ page }) => {
  const state = await calendar(page);
  const form = await count(page);
  const card = form.getByTestId('till-card-total');
  await card.fill('5,456');
  await form.getByRole('button', { name: 'Zapisz' }).click();
  await expect(card).toBeFocused();
  expect(state.puts).toBe(0);
});

test('lost movement response does not double a withdrawal', async ({ page }) => {
  const state = await calendar(page);
  state.lose = true;
  await page.getByTestId('till-move').click();
  const form = page.getByTestId('till-move-form');
  await form.getByLabel(/Kwota/).fill('1 234,50');
  await form.getByLabel('Powód').fill('Bank');
  await form.getByRole('button', { name: 'Zapisz' }).click();
  await expect(page.getByTestId('till-moves')).toContainText('Bank');
  expect(state.posts).toBe(1);
  expect(state.movements[0]?.amountGrosze).toBe(123450);
});

test('forms fit a narrow screen with doubled text', async ({ page }) => {
  await calendar(page);
  await count(page);
  await page.getByTestId('till-move').click();
  const strip = page.getByTestId('till');
  expect(await strip.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(320);
});

test('lost close response shows the recorded count before another save', async ({ page }) => {
  const state = await calendar(page);
  state.lose = true;
  const form = await count(page);
  const save = form.getByRole('button', { name: 'Zapisz' });
  await save.click();
  await expect(form.getByRole('alert')).toContainText('Anna');
  await expect(save).toBeDisabled();
  expect(state.puts).toBe(1);
});

test('staff without earnings access never request the report', async ({ page }) => {
  const state = await calendar(page, false, true);
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByTestId('till')).toHaveCount(0);
  expect(state.reads).toBe(0);
});

test('blank amount is rejected and double click saves once', async ({ page }) => {
  const state = await calendar(page);
  const form = await count(page);
  const amount = form.getByRole('textbox').first();
  await amount.fill('  ');
  const save = form.getByRole('button', { name: 'Zapisz' });
  await save.click();
  await expect(amount).toHaveAttribute('aria-invalid', 'true');
  expect(state.puts).toBe(0);
  await amount.fill('10,00');
  await save.dblclick();
  await expect(page.getByTestId('till-closed')).toBeVisible();
  expect(state.puts).toBe(1);
});

test('retrying a failed terminal check does not close cash twice', async ({ page }) => {
  const state = await calendar(page);
  const form = await count(page);
  await form.getByTestId('till-card-total').fill('5,00');
  const save = form.getByRole('button', { name: 'Zapisz' });
  await save.click();
  await expect(form.getByRole('alert')).toBeVisible();
  await save.click();
  await expect(page.getByTestId('till-closed')).toBeVisible();
  expect(state.cards).toBe(2);
  expect(state.puts).toBe(1);
});

test('double click on a deposit records it once', async ({ page }) => {
  const state = await calendar(page);
  await page.getByTestId('till-move').click();
  const form = page.getByTestId('till-move-form');
  await form.getByLabel('Wpłata do kasy').check();
  await form.getByLabel(/Kwota/).fill('10,50');
  await form.getByLabel('Powód').fill('Bank');
  await form.getByRole('button', { name: 'Zapisz' }).dblclick();
  await expect(page.getByTestId('till-moves')).toContainText('Bank');
  expect(state.posts).toBe(1);
  expect(state.movements[0]?.kind).toBe('in');
});
