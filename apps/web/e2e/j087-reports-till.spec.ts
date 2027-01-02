import { expect, test } from '@playwright/test';
import {
  createSalon,
  failFirst,
  fillSalon,
  inviteStaff,
  json,
  LONG_WORD,
  signInCabinet,
  tabTo,
  TOP_PRICE,
  walkScreens,
  warsawDay,
  WEB_WIDTHS,
  type WebSalon,
} from './web-salon';

/** J087: reports, the till and percentages — with the highest sums, a free visit and no visits. */
let salon: WebSalon;
let empty: WebSalon;
let kasia: { email: string; password: string };
const YESTERDAY = warsawDay(-1);
test.beforeAll(async ({ request }) => {
  salon = await createSalon(request, { countCash: true });
  empty = await createSalon(request);
  const data = await fillSalon(salon);
  const came = (hour: number, serviceId: string, paymentMethod: string) =>
    salon.post(`${salon.base}/appointments`, {
      staffId: data.long.id,
      serviceId,
      start: `${YESTERDAY}T${String(hour).padStart(2, '0')}:00:00Z`,
      alreadyHappened: true,
      paid: true,
      paymentMethod,
      customerId: data.regular.id,
    });
  // Before the visits: a later change counts from this month on, and yesterday may be last month.
  await salon.patch(`${salon.base}/reports/commissions`, {
    rule: { commissionPercent: 33.3 },
    staff: [{ staffId: data.long.id, before: { commissionPercent: null } }],
  });
  await came(10, data.dear.id, 'cash');
  await came(12, data.dear.id, 'card');
  await came(14, data.free.id, 'blik');
  await came(15, data.cut.id, 'transfer');
  await salon.post(`${salon.base}/products`, {
    name: 'Balm' + 'x'.repeat(76),
    priceGrosze: TOP_PRICE,
    stockQuantity: 5,
    purchasePriceGrosze: 1,
  });
  await json(
    await request.post(`${salon.base}/reports/till-movements`, {
      headers: { ...salon.auth, 'Idempotency-Key': 'j087-bank' },
      data: {
        date: YESTERDAY,
        kind: 'out',
        amountGrosze: TOP_PRICE,
        note: 'n'.repeat(200),
      },
    }),
  );
  const senior = await salon.post(`${salon.org}/staff-categories`, {
    name: 'Senior',
    permissions: { viewOwnEarnings: true },
  });
  kasia = await inviteStaff(request, salon, data.long.id, senior.id);
});

test('J087: reports, statement and the till fit in four languages', async ({ browser }) => {
  test.setTimeout(480_000);
  const page = await signInCabinet(browser, salon);
  const day = `/app/calendar?date=${YESTERDAY}`;
  const month = YESTERDAY.slice(0, 7);
  const broken = await walkScreens(page, [
    {
      name: 'j087 reports',
      path: '/app/reports',
      press: (t) => [t.reports.last30],
      see: (t) => t.reports.revenue,
    },
    {
      name: 'j087 statement',
      path: `/app/statement?month=${month}`,
      see: (t) => t.statement.specialist,
    },
    { name: 'j087 till', path: day, see: (t) => t.calendar.tillClose },
    { name: 'j087 day', path: day, press: (t) => [t.daySummary.title], see: () => LONG_WORD },
    {
      name: 'j087 closing',
      path: day,
      press: (t) => [t.calendar.tillClose],
      see: (t) => new RegExp('^' + t.calendar.tillCounted),
    },
  ]);
  expect(broken).toEqual([]);
});

test('J087: reports without a single visit and a specialist own figures fit', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const owner = await signInCabinet(browser, empty);
  expect(
    await walkScreens(owner, [
      { name: 'j087 no visits', path: '/app/reports', see: (t) => t.reports.title },
      { name: 'j087 nobody', path: '/app/statement', see: (t) => t.statement.empty },
    ]),
  ).toEqual([]);
  const own = await signInCabinet(browser, kasia);
  expect(
    await walkScreens(own, [
      { name: 'j087 own', path: '/app/reports', see: (t) => t.reports.ownHint },
      {
        name: 'j087 own statement',
        path: `/app/statement?month=${YESTERDAY.slice(0, 7)}`,
        see: () => LONG_WORD,
      },
    ]),
  ).toEqual([]);
  await own.goto(`/pl/app/statement?month=${YESTERDAY.slice(0, 7)}`);
  await expect(own.getByTestId('statement')).toContainText('33,3');
});

test('J087: the till is closed with the keyboard; a busy answer keeps what was typed', async ({
  browser,
}) => {
  const page = await signInCabinet(browser, salon);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`/pl/app/calendar?date=${YESTERDAY}`);
  await tabTo(page, page.getByRole('button', { name: 'Zamknij kasę', exact: true }), 80);
  await page.keyboard.press('Enter');
  const form = page.getByTestId('till-close-form');
  const counted = form.getByRole('textbox').first();
  await tabTo(page, counted);
  await page.keyboard.type('1');
  await failFirst(page, /\/reports\/till-close/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: /\S/ }).first()).toBeVisible();
  await expect(counted).toHaveValue('1');
  await counted.press('Enter');
  await expect(form).toHaveCount(0);
  await expect(page.getByText('Kasa zamknięta').first()).toBeVisible();
});

test('J087: a sum in a card is never cut in the middle of the number', async ({ browser }) => {
  const page = await signInCabinet(browser, salon);
  await page.goto('/pl/app/reports');
  await page.getByRole('button', { name: 'Ostatnie 30 dni', exact: true }).click();
  const sum = page.getByTestId('report-totals').locator('.stat b').first();
  await expect(sum).toContainText('090,00');
  for (const width of WEB_WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    const lines = await sum.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element.firstChild!);
      return new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size;
    });
    expect(lines, `${width} px`).toBe(1);
  }
});
