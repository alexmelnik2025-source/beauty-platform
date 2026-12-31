import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import {
  createSalon,
  fillSalon,
  LONG_WORD,
  problemsAtWidths,
  signInCabinet,
  tabTo,
  TOP_PRICE,
  walkScreens,
  warsawDay,
  type WebSalon,
} from './web-salon';

/** J088: gift cards, bonuses and promotions at the limits the server allows. */
let salon: WebSalon;
let data: Awaited<ReturnType<typeof fillSalon>>;
const RECIPIENT = 'R'.repeat(80);
test.beforeAll(async ({ request }) => {
  salon = await createSalon(request);
  data = await fillSalon(salon);
  const cards = `${salon.base}/gift-vouchers`;
  await salon.post(cards, {
    amountGrosze: TOP_PRICE,
    recipient: RECIPIENT,
    note: 'n'.repeat(200),
    validUntil: warsawDay(3),
    paymentMethod: 'transfer',
  });
  const used = await salon.post(cards, { amountGrosze: 100 });
  await salon.post(`${cards}/${used.id}/redeem`, { amountGrosze: 100 });
  await salon.put(`${salon.base}/happy-hours`, {
    rules: [
      {
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        start: '08:00',
        end: '12:00',
        discountPercent: 90,
        staffIds: [data.long.id],
        serviceIds: [data.dear.id, data.cut.id],
      },
      { kind: 'lastMinute', lastMinuteHours: 72, discountPercent: 1 },
    ],
  });
  await salon.put(`${salon.org}/loyalty/program`, {
    version: 0,
    enabled: true,
    cashbackPercent: 50,
    validityMonths: 1200,
    spendPercent: 100,
    minimumBalanceGrosze: TOP_PRICE,
  });
  await salon.put(`${salon.org}/loyalty/tiers`, {
    basis: 'spend',
    periodDays: 1095,
    tiers: [{ name: 't'.repeat(40), threshold: 100_000_000, discountPercent: 100 }],
  });
});

test('J088: every marketing page and form fits in four languages', async ({ browser }) => {
  test.setTimeout(480_000);
  const page = await signInCabinet(browser, salon);
  const cards = '/app/vouchers';
  const broken = await walkScreens(page, [
    { name: 'j088 promotions', path: '/app/happy-hours', see: () => /90%/ },
    {
      name: 'j088 promotion',
      path: '/app/happy-hours',
      press: (t) => [t.happyHours.editOne.replace('{n}', '1')],
      see: (t) => t.happyHours.percent,
    },
    {
      name: 'j088 last minute',
      path: '/app/happy-hours',
      press: (t) => [t.happyHours.editOne.replace('{n}', '2')],
      see: (t) => t.happyHours.ahead,
    },
    {
      name: 'j088 new promotion',
      path: '/app/happy-hours',
      press: (t) => [`+ ${t.happyHours.add}`, t.common.save],
      see: (t) => t.happyHours.kind,
    },
    { name: 'j088 cards', path: cards, press: (t) => [t.vouchers.sell], see: () => RECIPIENT },
    {
      name: 'j088 card',
      path: cards,
      press: (t) => [new RegExp(`^${t.vouchers.show} `), t.vouchers.edit],
      see: (t) => t.vouchers.editHint,
    },
    { name: 'j088 bonuses', path: '/app/loyalty', see: (t) => t.loyalty.settings },
    { name: 'j088 waiting', path: '/app/waitlist', see: (t) => t.waitingList.empty },
    { name: 'j088 reviews', path: '/app/reviews', see: (t) => t.reviewsCabinet.title },
    { name: 'j088 guard', path: '/app/cancellation-guard', see: (t) => t.guard.title },
  ]);
  expect(broken).toEqual([]);
});

test('J088: on a phone the open tab of "Marketing" is on the screen', async ({ browser }) => {
  const page = await signInCabinet(browser, salon);
  await page.setViewportSize({ width: 320, height: 740 });
  for (const path of ['happy-hours', 'vouchers', 'loyalty', 'waitlist', 'reviews']) {
    await page.goto(`/pl/app/${path}`);
    await expect(page.locator('.section-tabs [aria-current="page"]')).toBeInViewport({ ratio: 1 });
  }
});

test('J088: a gift card is sold with the keyboard, also when the first answer is lost', async ({
  browser,
}) => {
  const page = await signInCabinet(browser, salon);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/pl/app/vouchers');
  const amount = page
    .locator('#voucher-amount')
    .or(page.getByLabel(/^Kwota/))
    .first();
  await tabTo(page, amount, 80);
  await page.keyboard.type('0');
  await page.keyboard.press('Enter');
  await expect(page.locator('.field-error').first()).toBeVisible();
  await amount.fill('123,45');
  // The card is sold, but the answer never comes back.
  let lost = 0;
  await page.route(/\/gift-vouchers$/, async (route) => {
    if (route.request().method() !== 'POST' || lost) return route.fallback();
    lost += 1;
    await route.fetch();
    return route.abort();
  });
  await amount.press('Enter');
  await expect(page.locator('.field-error').first()).toBeVisible();
  await amount.press('Enter');
  await expect(page.getByText(/123,45/).first()).toBeVisible();
  await page.reload();
  await expect(page.locator('li').filter({ hasText: '123,45' })).toHaveCount(1);
});

test('J088: a promotion of 90% on the most expensive service is counted on the salon page', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto(`/pl/b/${salon.slug}`);
  await page.getByRole('button', { name: /^Premium/ }).click();
  await page.getByRole('button', { name: new RegExp('^' + LONG_WORD) }).click();
  await page.locator('.day-strip button').nth(4).click();
  await page.getByRole('button', { name: /08:00/ }).click();
  await expect(page.locator('.summary').first()).toContainText(/10\s000(,00)?\szł/);
  expect(await problemsAtWidths(page, 'j088-promotion')).toEqual([]);
});
