import { expect, test, type Page } from '@playwright/test';

/** The website's own pages with the answers of the API replaced: no salon or client is created. */

const ORG = '/v1/organizations/o';
const LOC = `${ORG}/locations/l`;

const program = {
  version: 1,
  enabled: true,
  cashbackPercent: 5,
  validityMonths: 12,
  minimumBalanceGrosze: 2000,
  spendPercent: 30,
  spendServices: true,
  spendProducts: true,
  spendServiceIds: [],
  spendProductIds: [],
  earnRules: [],
};
const voucher = {
  id: 'v',
  code: 'GIFTABCD',
  status: 'active',
  amountGrosze: 10_000_000,
  balanceGrosze: 9_999_999,
  validUntil: '2027-12-31',
  recipient: 'Aleksandra Konstantynopolitańska-Wiśniewska',
  note: null,
  soldDate: '2026-12-20',
  soldByName: 'Aleksander',
  paymentMethod: 'card',
};
const specialist = {
  id: 's',
  displayName: 'Anna',
  bio: null,
  languages: [],
  specialties: [],
  customSpecialty: null,
  photoUrl: null,
  active: true,
  serviceIds: [],
  version: 1,
  portfolio: [],
};
const alerts = {
  version: 1,
  morningSummary: true,
  unclosedVisits: true,
  syncFailure: true,
  lowStock: true,
  shopOrders: true,
  awaitingApproval: false,
  awaitingApprovalHours: 2,
  tillDifferenceGrosze: 1000,
  monthlySummary: true,
  masterStatement: true,
  noShowRebookOffer: true,
};

async function cabinet(page: Page, currency = 'PLN') {
  const answers: Record<string, unknown> = {
    '/v1/auth/refresh': { accessToken: 'test' },
    '/v1/me': {
      user: { id: 'u', name: 'Anna', email: 'anna@example.org' },
      organizations: [{ id: 'o', name: 'Salon', role: 'owner' }],
    },
    '/v1/me/notifications/unread-count': { unread: 0 },
    '/v1/me/notifications': [],
    [`${ORG}/locations`]: [
      { id: 'l', name: 'Salon', slug: 's', timezone: 'Europe/Warsaw', currency, country: 'PL' },
    ],
    [`${ORG}/permissions`]: {
      me: { role: 'owner', access: 'owner', permissions: {} },
      permissions: [],
    },
    [`${ORG}/loyalty/program`]: program,
    [`${ORG}/loyalty/tiers`]: { basis: 'visits', periodDays: 365, tiers: [] },
    [`${ORG}/loyalty/bonus-rules`]: {
      rules: [
        {
          name: 'Poniedziałek',
          staff: [],
          weekdays: [1],
          multiplier: 2,
          extraPoints: 5,
          withinDays: null,
        },
      ],
    },
    [`${ORG}/loyalty/results`]: {
      from: '2026-10-02',
      to: '2027-01-02',
      wholeSalon: true,
      currencies: [],
      returns: {
        days: 60,
        from: '2026-08-04',
        to: '2026-11-03',
        withBonuses: { clients: 0, returned: 0, percent: null },
        withoutBonuses: { clients: 0, returned: 0, percent: null },
      },
    },
    [`${ORG}/loyalty/transactions`]: [
      {
        id: 'h',
        type: 'earn',
        points: 3,
        balanceAfter: 13,
        createdAt: '2026-12-01T10:00:00Z',
        customer: { id: 'k', name: 'Ola' },
        note: null,
      },
    ],
    [`${LOC}/products`]: { products: [] },
    [`${LOC}/services`]: [],
    [`${LOC}/staff`]: [specialist],
    [`${LOC}/staff/s/working-hours`]: {
      weekly: [{ weekday: 1, intervals: [{ start: '10:00', end: '22:55' }] }],
      overrides: [],
    },
    [`${LOC}/staff/s/time-off`]: [],
    [`${LOC}/staff-alert-settings`]: alerts,
    [`${LOC}/gift-vouchers`]: {
      vouchers: [voucher],
      activeBalanceGrosze: 9_999_999,
      expiringSoon: { count: 0, balanceGrosze: 0, until: '2027-01-30' },
    },
    [`${LOC}/gift-voucher-orders`]: { items: [] },
  };
  await page.route('**/v1/**', (route) =>
    route.fulfill({ json: answers[new URL(route.request().url()).pathname] ?? [] }),
  );
}

for (const [currency, sign] of [
  ['PLN', 'zł'],
  ['EUR', '€'],
] as const) {
  test(`the cabinet names amounts in the salon's currency: ${currency}`, async ({ page }) => {
    await cabinet(page, currency);
    await page.goto('/pl/app/loyalty');
    await expect(page.getByLabel(`Od salda (${sign})`)).toHaveValue('20');
    await expect(page.getByText(new RegExp(`\\+3,00\\s${sign}`))).toBeVisible();
    await expect(page.getByText(new RegExp(`saldo: 13,00\\s${sign}`))).toBeVisible();
    await expect(page.getByText(`Dodatkowo (${sign})`)).toBeAttached();

    await page.goto('/pl/app/notifications');
    await page.getByText('Ustawienia powiadomień').click();
    await expect(page.locator('option', { hasText: `10 ${sign}` })).toBeAttached();
  });
}

for (const width of [320, 768, 1024]) {
  test(`a large gift card is readable in full at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await cabinet(page);
    await page.goto('/pl/app/vouchers');
    const sum = page.getByText(/99\s999,99\szł z 100\s000,00\szł/);
    await expect(sum).toBeVisible();
    expect(await sum.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test('working hours with AM and PM fit their fields at 320 px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await cabinet(page);
  await page.goto('/en/app/team');
  await page.getByRole('button', { name: /Anna/ }).first().click();
  const hours = page.locator('.interval input[type="time"]');
  await expect(hours).toHaveCount(2);
  for (const field of await hours.all()) {
    const [shown, needed] = await field.evaluate((el: HTMLInputElement) => {
      const shown = el.offsetWidth;
      el.style.flex = 'none';
      const needed = el.offsetWidth;
      el.style.flex = '';
      return [shown, needed];
    });
    expect(shown).toBeGreaterThanOrEqual(needed!);
  }
});

const person = {
  id: 'p',
  email: 'ola@example.org',
  name: 'Ola',
  locale: 'pl',
  receiveVisitSummary: true,
};
const card = (balance: number) => ({
  organization: { id: 'o', name: 'Salon' },
  currency: 'EUR',
  enabled: true,
  balance,
  lifetimeEarned: 20,
  bookingSlug: null,
  tier: null,
  rewards: [],
  coupons: [],
  bonuses: [],
  history: [],
});
const favorite = (slug: string) => ({
  slug,
  name: `Salon ${slug}`,
  addressLine: 'Długa 1',
  postalCode: '00-001',
  city: 'Warszawa',
  bookable: false,
});

test('bonuses and favourites are read again when the client comes back', async ({ page }) => {
  let balance = 10;
  let favorites = ['a', 'b'];
  let offline = true;
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/v1/client/me') return route.fulfill({ json: person });
    if (path === '/v1/client/loyalty')
      return offline ? route.abort() : route.fulfill({ json: { items: [card(balance)] } });
    if (path === '/v1/client/favorites')
      return offline
        ? route.abort()
        : route.fulfill({ json: { items: favorites.map((slug) => favorite(slug)) } });
    return route.fulfill({ json: { items: [] } });
  });
  const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));

  await page.goto('/pl/c');
  await page.getByRole('button', { name: 'Moje bonusy' }).click();
  await expect(page.getByText(/Brak połączenia z serwerem/)).toBeVisible();
  offline = false;
  await page.getByRole('button', { name: 'Spróbuj ponownie' }).click();
  const shown = page.locator('.bonus-balance');
  await expect(shown).toHaveText(/10,00\s€/);

  balance = 4;
  await comeBack();
  await expect(shown).toHaveText(/4,00\s€/);

  // Without a connection the last known balance stays.
  offline = true;
  await Promise.all([page.waitForEvent('requestfailed'), comeBack()]);
  await expect(shown).toHaveText(/4,00\s€/);

  offline = false;
  await page.getByRole('button', { name: 'Ulubione', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  favorites = ['a', 'b', 'c'];
  await comeBack();
  await expect(page.getByRole('article', { name: 'Salon c' })).toBeVisible();
});
