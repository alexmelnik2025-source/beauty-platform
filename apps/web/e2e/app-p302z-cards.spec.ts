import { expect, test, type Locator, type Page } from '@playwright/test';
import type { ClientLoyaltyCard } from '../../mobile-client/src/api';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { referralWords } from '../../mobile-client/src/referralWords';
import { expectAuditTextFits } from './audit-business';
import { mockBookingAccount } from './booking-account';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const w = referralWords.pl;
const t = DICTIONARIES.pl.bonuses;
const card = {
  organization: { id: 'gestalt', name: 'GESTALT Barbershop' },
  bookingSlug: 'gestalt-barbershop',
  enabled: true,
  mode: 'points',
  currency: 'PLN',
  balance: 65,
  lifetimeEarned: 65,
  earning: {
    stampsPerVisit: 1,
    pointsPerUnit: 0,
    spendUnitGrosze: 10000,
    minSpendGrosze: 0,
    pointsValidityDays: null,
  },
  next: null,
  rewards: [],
  tier: null,
  history: [],
  bonuses: [],
  coupons: [],
  referral: {
    code: 'ANNA7K2M',
    friendPercent: 15,
    rewardGrosze: 2000,
    friends: [{ firstName: 'Igor', date: '2026-12-29', status: 'waiting', rewardGrosze: 2000 }],
  },
} satisfies ClientLoyaltyCard;

test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
  timezoneId: 'America/New_York',
});
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
  await mockBookingAccount(page);
});

async function large(page: Page) {
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
}
async function target(button: Locator) {
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await expectAuditTextFits(button);
}
async function referral(page: Page) {
  await page.route('**/v1/client/loyalty', (r) => r.fulfill({ json: { items: [card] } }));
  await page.goto(app.url);
  await openClientTab(page, 'profile');
  await page.getByRole('tab', { name: t.tab, exact: true }).click();
  const box = page.getByTestId('referral-card');
  await expect(box).toBeVisible();
  return box;
}

test('one clipboard write while copying, then allow retry', async ({ page }) => {
  const box = await referral(page);
  const copy = box.getByRole('button', {
    name: w.copy + ': ' + w.link + ', ' + card.organization.name,
  });
  await expect(copy).toBeEnabled();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: (code: string) =>
          new Promise<void>((resolve) => {
            document.body.dataset.writes = (document.body.dataset.writes ?? '') + code;
            document.addEventListener('finish-copy', () => resolve(), { once: true });
          }),
      },
    });
  });
  await copy.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  expect(await page.locator('body').getAttribute('data-writes')).toMatch(
    new RegExp('^http.*' + card.referral.code + '$'),
  );
  await page.evaluate(() => document.dispatchEvent(new Event('finish-copy')));
  await expect(box.getByRole('status')).toHaveText(w.linkCopied);
  await copy.click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-writes',
    new RegExp('(http.*' + card.referral.code + '){2}$'),
  );
});

test('referral text at 200%', async ({ page }) => {
  const box = await referral(page);
  await large(page);
  await target(
    box.getByRole('button', { name: w.share + ': ' + w.title + ', ' + card.organization.name }),
  );
  await target(
    box.getByRole('button', { name: w.copy + ': ' + w.link + ', ' + card.organization.name }),
  );
  await expectAuditTextFits(box);
  await expectAuditTextFits(page.getByTestId('referral-friends'));
});

test('visit details at 200% and Warsaw time across midnight', async ({ page }) => {
  const visit = {
    id: 'ai',
    date: '2099-12-10',
    time: '00:30',
    start: '2099-12-09T23:30:00Z',
    end: '2099-12-10T00:00:00Z',
    status: 'confirmed',
    canChange: true,
    changeableUntil: '2099-12-08T23:30:00Z',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    salon: { name: 'Salon AI', slug: 'ai', addressLine: 'Prosta 1', city: 'Warszawa' },
    staff: { id: 'ola', displayName: 'Aleksandra Kowalska' },
    service: { id: 'cut', name: 'Strzyżenie', priceGrosze: 6000, durationMinutes: 30 },
    bookAgain: { slug: 'ai', serviceId: 'cut', staffId: 'ola' },
    coupons: [],
    discountGrosze: 0,
  };
  await page.route('**/v1/client/appointments?scope=upcoming', (r) =>
    r.fulfill({ json: { items: [visit] } }),
  );
  await page.route('**/v1/client/appointments/ai/products', (r) =>
    r.fulfill({
      json: { currency: 'PLN', canChange: false, reservations: [], available: [], totalGrosze: 0 },
    }),
  );
  await page.route('**/v1/client/appointments/ai', (r) => r.fulfill({ json: visit }));
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.getByRole('button', { name: '00:30 Strzyżenie, Salon AI' }).click();
  await large(page);
  await expect(page.getByRole('heading', { name: /00:30 .*10 grudnia/ })).toBeVisible();
  await expect(page.getByText(/Zmiana lub odwołanie do 9 gru.*00:30/)).toBeVisible();
  const v = DICTIONARIES.pl.visit;
  for (const name of [v.share, v.move, v.cancel])
    await target(page.getByRole('button', { name, exact: true }));
  await expectAuditTextFits(page.getByText(/Strzyżenie · Aleksandra/).filter({ visible: true }));
});
