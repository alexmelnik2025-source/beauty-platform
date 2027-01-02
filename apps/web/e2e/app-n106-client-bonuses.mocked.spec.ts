import { expect, test, type Page } from '@playwright/test';
import type { ClientLoyaltyCard } from '../../mobile-client/src/api';
import { formatPrice } from '../../mobile-client/src/format';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { visitCardWords } from '../../mobile-client/src/screens/visitCardWords';
import { mockBookingAccount } from './booking-account';
import { closeWallet, openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

const salon = {
  slug: 'luna',
  name: 'Studio Luna',
  addressLine: 'Prosta 4',
  city: 'Warszawa',
  postalCode: '00-001',
  phone: null,
};
const card = {
  organization: { id: 'luna', name: salon.name },
  bookingSlug: salon.slug,
  enabled: true,
  mode: 'points',
  currency: 'PLN',
  balance: 40,
  lifetimeEarned: 40,
  earning: {
    cashbackPercent: 40,
    stampsPerVisit: 1,
    pointsPerUnit: 0,
    spendUnitGrosze: 10000,
    minSpendGrosze: 0,
    pointsValidityDays: null,
  },
  spending: { percent: 30, minimumBalance: 0, missing: 0, partly: false },
  next: null,
  rewards: [],
  tier: null,
  bonuses: [],
  coupons: [],
  history: [
    {
      id: 'earned',
      type: 'earn',
      points: 40,
      balanceAfter: 40,
      serviceName: 'Maska Luna',
      expiresAt: null,
      createdAt: '2027-01-03T10:00:00Z',
    },
  ],
} satisfies ClientLoyaltyCard;

async function mockVisits(page: Page, locale: 'pl' | 'de') {
  await page.clock.setFixedTime(new Date('2027-01-04T08:00:00Z'));
  await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [], salons: [] } }));
  await mockBookingAccount(page, locale);
  await page.route('**/v1/client/loyalty', (r) => r.fulfill({ json: { items: [card] } }));
  const base = '**/v1/client/appointments';
  let reserved = 0;
  let cancelled = false;
  const writes: string[] = [];
  // The wallet records earnings. A reservation reduces the quote for other visits.
  function visit(id: 'cut' | 'spa') {
    const cut = id === 'cut';
    const date = cut ? '2027-01-09' : '2027-01-10';
    const priceGrosze = cut ? 10000 : 20000;
    const closed = cut && cancelled;
    return {
      id,
      salon,
      date,
      time: '11:00',
      start: date + 'T10:00:00Z',
      end: date + 'T10:30:00Z',
      timezone: 'Europe/Warsaw',
      currency: card.currency,
      service: { id, name: cut ? 'Luna Cut' : 'Luna Spa', durationMinutes: 30, priceGrosze },
      staff: { id: 'ola', displayName: 'Ola' },
      status: closed ? 'cancelled' : 'confirmed',
      canChange: !closed,
      coupons: [],
      discountGrosze: 0,
      paidBonusGrosze: 0,
      reservedBonusGrosze: cut ? reserved : 0,
      availableBonusGrosze:
        closed || (cut && reserved)
          ? 0
          : Math.min(card.balance * 100 - reserved, (priceGrosze * card.spending.percent) / 100),
    };
  }
  await page.route(base + '?scope=upcoming', (r) =>
    r.fulfill({ json: { items: cancelled ? [visit('spa')] : [visit('cut'), visit('spa')] } }),
  );
  for (const id of ['cut', 'spa'] as const) {
    await page.route(base + '/' + id, (r) => r.fulfill({ json: visit(id) }));
  }
  await page.route(base + '/*/products', (r) =>
    r.fulfill({ json: { reservations: [], available: [], totalGrosze: 0, currency: 'PLN' } }),
  );
  await page.route(base + '/cut/bonus', (r) => {
    const req = r.request();
    expect(req.method()).toBe('PUT');
    expect(req.postDataJSON()).toEqual({ amountGrosze: 3000 });
    reserved = req.postDataJSON().amountGrosze;
    writes.push('reserve');
    return r.fulfill({ json: visit('cut') });
  });
  await page.route(base + '/cut/cancel', (r) => {
    expect(r.request().method()).toBe('POST');
    expect(reserved).toBe(3000);
    reserved = 0;
    cancelled = true;
    writes.push('cancel');
    return r.fulfill({ json: visit('cut') });
  });
  return writes;
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function checkBonuses(page: Page, locale: 'pl' | 'de', width: number) {
  const writes = await mockVisits(page, locale);
  const t = DICTIONARIES[locale];
  const money = (amount: number) => formatPrice(amount, 'PLN', locale);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const fits = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  await page.goto(app.url);
  await openClientTab(page, 'profile');
  await page.getByRole('tab', { name: t.bonuses.tab, exact: true }).click();
  const wallet = page.getByRole('region', { name: salon.name });
  await expect(wallet.getByText(money(4000), { exact: true })).toBeVisible();
  await button(t.bonuses.showHistory).click();
  const entry = page
    .getByRole('region', { name: t.bonuses.history, exact: true })
    .getByRole('listitem')
    .filter({ hasText: 'Maska Luna' });
  await expect(entry).toContainText(t.bonuses.type.earn);
  await expect(entry).toContainText('+' + money(4000));
  await fits();
  await button(t.bonuses.tab).click();
  await closeWallet(page, locale);
  await openClientTab(page, 'visits');
  const cut = button('11:00 Luna Cut, Studio Luna');
  const spa = button('11:00 Luna Spa, Studio Luna');
  const bonus = page.getByRole('switch');
  const due = page.getByText(visitCardWords[locale].toPay, { exact: true }).locator('..');
  await cut.click();
  await expect(bonus).toHaveAccessibleName(t.bonuses.mine + ', ' + money(3000));
  await expect(due).toContainText(money(10000));
  await bonus.click();
  await expect(bonus).toBeChecked();
  await expect(due).toContainText(money(7000));
  await expect(bonus).toHaveAccessibleName(t.bonuses.mine + ', −' + money(3000));
  await fits();
  await button(t.visit.back).click();
  await spa.click();
  await expect(bonus).toHaveAccessibleName(t.bonuses.mine + ', ' + money(1000));
  await button(t.visit.back).click();
  await cut.click();
  await expect(bonus).toBeChecked();
  await button(t.visit.cancel).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: t.visit.cancelYes, exact: true })
    .click();
  await expect(page.getByRole('status')).toHaveText(t.visit.cancelled);
  await button(t.visit.back).click();
  await expect(cut).toHaveCount(0);
  await spa.click();
  await expect(bonus).toHaveAccessibleName(t.bonuses.mine + ', ' + money(4000));
  await expect(bonus).not.toBeChecked();
  await fits();
  expect(writes).toEqual(['reserve', 'cancel']);
}

for (const locale of ['pl', 'de'] as const)
  for (const colorScheme of ['light', 'dark'] as const)
    for (const width of [320, 390]) {
      test.describe(`N106 ${locale} ${colorScheme} ${width}px`, () => {
        test.use({
          locale: locale === 'pl' ? 'pl-PL' : 'de-DE',
          colorScheme,
          viewport: { width, height: 800 },
          isMobile: true,
          hasTouch: true,
        });
        test('visit earnings become available again after cancelling a partial reservation', async ({
          page,
        }) => {
          await checkBonuses(page, locale, width);
        });
      });
    }
