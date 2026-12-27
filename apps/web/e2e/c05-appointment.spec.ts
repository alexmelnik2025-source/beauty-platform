import { expect, test, type Page } from '@playwright/test';

const id = '11111111-1111-4111-8111-111111111111';

const ownerRights = { role: 'owner', access: 'owner', permissions: {} };

async function openVisit(page: Page, status = 'completed', me: object = ownerRights) {
  const staff = { id: 's', displayName: 'Anna', active: true, serviceIds: ['cut'] };
  const visit = {
    id,
    status,
    version: 1,
    staff,
    service: { id: 'cut', name: 'Cut' },
    date: '2026-01-05',
    time: '10:00',
    start: '2026-01-05T09:00:00Z',
    durationMinutes: 30,
    coupons: [],
    history: [],
    priceGrosze: 5000,
    discountGrosze: 500,
    tipGrosze: 0,
  };
  const keys: string[] = [];
  await page.route('**/v1/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/reschedule')) {
      keys.push(req.headers()['idempotency-key']!);
      return route.abort();
    }
    const responses: Record<string, unknown> = {
      calendar: {
        staff: [],
        appointments: [],
        blocks: [],
        timeOff: [],
        location: { slotStepMinutes: 15 },
      },
      refresh: { accessToken: 'test' },
      me: { user: { id: 'owner', name: 'Owner' }, organizations: [{ id: 'org' }] },
      locations: [{ id: 'loc', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' }],
      permissions: { me },
      staff: [staff],
      services: [],
      [id]: visit,
      photos: { items: [] },
    };
    const json = responses[path.split('/').pop()!];
    return json ? route.fulfill({ json }) : route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/pl/app/calendar?visit=' + id);
  return { keys, visit };
}

test('retry a move after losing the response, then change the time', async ({ page }) => {
  const { keys } = await openVisit(page, 'confirmed');
  await page.getByRole('button', { name: 'Przenieś', exact: true }).click();
  const save = page.getByRole('button', { name: 'Przenieś wizytę' });
  const time = page.locator('#visit-moveTime');
  await time.fill('11:00');
  await save.click();
  await expect(page.locator('#visit-move-error')).toBeVisible();
  await save.click();
  await expect.poll(() => keys.length).toBe(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await time.fill('12:00');
  await save.click();
  await expect.poll(() => keys.length).toBe(3);
  expect(keys[2]).not.toBe(keys[1]);
});

test('a colleague’s visit is only looked at: nothing is asked for that the server refuses', async ({
  page,
}) => {
  const asked: string[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.includes(`/appointments/${id}/`)) asked.push(path.split('/').pop()!);
  });
  await openVisit(page, 'completed', {
    role: 'staff',
    access: 'specialist',
    permissions: { changeOwnAppointments: true, viewAllAppointments: true },
  });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Anna');
  for (const part of ['payment-method', 'tip-field', 'visit-products', 'visit-to-hand'])
    await expect(page.getByTestId(part)).toHaveCount(0);
  for (const name of ['Przenieś', 'Odwołaj', 'Umów ponownie', 'Nie przyszedł'])
    await expect(dialog.getByRole('button', { name })).toHaveCount(0);
  // The photos are read together with the card; a refusal just shows none.
  expect(asked.filter((part) => part !== 'photos')).toEqual([]);
});

test('refresh shows another employee’s payment and preserves unfinished tips', async ({ page }) => {
  const { visit } = await openVisit(page);
  const tip = page.getByTestId('tip-field').locator('input');
  await tip.fill('15,5');
  const card = page.getByTestId('payment-method').getByText('Karta');
  await card.click();
  Object.assign(visit, { version: 2, tipGrosze: 100, discountGrosze: 1000 });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('dialog')).toContainText(/40,00/);
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await expect(tip).toHaveValue('15,5');
  Object.assign(visit, { version: 3, paidAt: visit.start, paymentMethod: 'cash' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByTestId('paid-chip')).toContainText('Gotówka');
  await expect(tip).toHaveValue('15,5');
});

test('payment controls fit at 320px with double text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openVisit(page);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  const methods = page.getByTestId('payment-method');
  await expect(methods).toBeVisible();
  for (const button of await methods.getByRole('button').all())
    expect(await button.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  for (const item of [methods, page.getByTestId('tip-field')]) {
    expect(
      await item.evaluate((el) =>
        Math.max(
          el.getBoundingClientRect().right,
          el.getBoundingClientRect().left + el.scrollWidth,
        ),
      ),
    ).toBeLessThanOrEqual(320);
  }
});

test('a version conflict does not erase the tip being saved', async ({ page }) => {
  const { visit } = await openVisit(page);
  const field = page.getByTestId('tip-field');
  const tip = field.locator('input');
  await tip.fill('12.50');
  await page.route('**/appointments/*/tip', (route) => {
    Object.assign(visit, { version: 2, tipGrosze: 300 });
    return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
  });
  await field.getByRole('button').click();
  await expect(page.locator('#visit-tip-error')).toBeVisible();
  await expect(tip).toHaveValue('12.50');
});

test('a completed payment replaces the unpaid controls on the next poll', async ({ page }) => {
  await page.clock.install();
  const { visit } = await openVisit(page);
  await expect(page.getByTestId('payment-method')).toBeVisible();
  Object.assign(visit, { version: 2, paidAt: visit.start, paymentMethod: 'cash' });
  await page.clock.fastForward(15000);
  await expect(page.getByTestId('paid-chip')).toContainText('Gotówka');
  await expect(page.getByRole('button', { name: 'Cofnij opłatę (zwrot)' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nie przyszedł' })).toHaveCount(0);
});

test('tips are separate from the discounted price and zero clears the amount', async ({ page }) => {
  const { visit } = await openVisit(page);
  const field = page.getByTestId('tip-field');
  const tip = field.locator('input');
  const save = field.getByRole('button');
  await page.route('**/appointments/*/tip', (route) => {
    visit.tipGrosze = route.request().postDataJSON().tipGrosze;
    visit.version++;
    return route.fulfill({ json: visit });
  });
  for (const [text, amount, shown] of [
    ['15,50', 1550, '15,50'],
    ['12.5', 1250, '12,50'],
    [' 60,00 ', 6000, '60'],
    ['0', 0, ''],
  ] as const) {
    await tip.fill(text);
    await save.click();
    await expect.poll(() => visit.tipGrosze).toBe(amount);
    // The saved amount is written back into the field; typing before that would join two numbers.
    await expect(tip).toHaveValue(shown);
    await expect(save).toBeDisabled();
    await expect(page.getByRole('dialog')).toContainText('45,00');
  }
  await expect(tip).toHaveValue('');
  await tip.fill('1,2.3');
  await expect(tip).toHaveAttribute('aria-invalid', 'true');
  await expect(save).toBeDisabled();
});
