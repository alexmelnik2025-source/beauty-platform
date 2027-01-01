import type {
  ClientAppointment,
  ClientLoyaltyCard,
  ClientVoucher,
} from '../../mobile-client/src/api';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { profileWords } from '../../mobile-client/src/screens/profile/words';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { expectFits } from './app-audit-client-fixture';
import { mockBookingAccount } from './booking-account';
import { openClientTab, openVisitsSignIn } from './client-tabs';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  for (const path of ['appointments?scope=*', 'waitlist', 'loyalty', 'favorites']) {
    await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
  }
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

async function profile(page: Page) {
  await mockBookingAccount(page);
  await page.goto(app.url);
  await openClientTab(page, 'profile');
  await expectFits(tab(page, t.favorites.tab));
}

test('incomplete favorites response offers a retry instead of an empty list', async ({ page }) => {
  await profile(page);
  const favorite = {
    slug: 'studio-k07',
    name: 'Studio K07',
    addressLine: 'Prosta 1',
    postalCode: '00-001',
    city: 'Warszawa',
    bookable: false,
    addedAt: '2026-12-01T10:00:00Z',
    timezone: 'Europe/Warsaw',
    todayHours: [],
  };
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [favorite] } }));
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: {} }), { times: 1 });
  await tab(page, t.favorites.tab).click();
  const refresh = button(page, t.visits.refresh);
  await expectFits(refresh);
  await expect(page.getByText(t.favorites.empty)).toHaveCount(0);
  await refresh.click();
  await expectFits(page.getByRole('article', { name: favorite.name }).getByRole('heading'));
});

const emailField = (page: Page) => page.getByRole('textbox', { name: t.signIn.email, exact: true });
async function signedOut(page: Page) {
  await expectFits(emailField(page));
  await expect(tab(page, t.favorites.tab)).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('beauty.client.session')))
    .toBeNull();
}

test('sign-in keeps the email and code across separate connection failures', async ({ page }) => {
  const email = 'anna@example.com';
  const person = { id: 'k07', email, locale: 'pl' };
  await page.route('**/v1/client/auth/code', (r) =>
    r.fulfill({ json: { codeExpiresAt: new Date(Date.now() + 600000).toISOString() } }),
  );
  await page.route('**/v1/client/auth/verify', (r) =>
    r.fulfill({
      json: { person, token: 'k07', expiresAt: new Date(Date.now() + 3600000).toISOString() },
    }),
  );
  for (const step of ['code', 'verify'])
    await page.route('**/v1/client/auth/' + step, (r) => r.abort('internetdisconnected'), {
      times: 1,
    });
  await page.goto(app.url);
  await openVisitsSignIn(page);
  await emailField(page).fill(email);
  await button(page, t.signIn.sendCode).click();
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await expect(emailField(page)).toHaveValue(email);
  await button(page, t.retry).click();
  const code = page.getByRole('textbox', { name: t.signIn.code, exact: true });
  await code.fill('123456');
  await button(page, t.signIn.confirm).click();
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await expect(code).toHaveValue('123456');
  await expectFits(button(page, t.retry));
  await button(page, t.retry).click();
  await expectFits(page.getByText(t.visits.emptyUpcoming, { exact: true }));
});

const w = walletWords.pl;
const loyalty = {
  organization: { id: 'studio', name: 'Studio K07' },
  bookingSlug: 'studio',
  enabled: true,
  mode: 'points',
  currency: 'PLN',
  balance: 65,
  lifetimeEarned: 65,
  earning: {
    cashbackPercent: 7,
    stampsPerVisit: 1,
    pointsPerUnit: 0,
    spendUnitGrosze: 10000,
    minSpendGrosze: 0,
    pointsValidityDays: null,
  },
  spending: { percent: 40, minimumBalance: 25, missing: 0, partly: false },
  next: null,
  tier: null,
  rewards: [],
  history: [],
  bonuses: [],
  coupons: [],
} satisfies ClientLoyaltyCard;
const voucher = {
  id: 'gift',
  salonName: 'Studio K07',
  code: 'ABCD2X9K',
  amountGrosze: 30000,
  balanceGrosze: 20000,
  currency: 'PLN',
  validUntil: null,
  status: 'active',
  soldDate: '2026-12-01',
  orderId: null,
  gift: null,
  canGive: false,
  uses: [],
} satisfies ClientVoucher;

for (const [path, items, result] of [
  ['favorites', [], t.favorites.empty],
  ['loyalty', [loyalty], /^65\s*zł$/],
  ['gift-vouchers', [voucher], /^200\s*zł$/],
] as const) {
  async function openSection(page: Page) {
    await tab(page, path === 'favorites' ? t.favorites.tab : t.bonuses.tab).click();
    if (path === 'gift-vouchers') await tab(page, w.vouchers).click();
  }
  test(path + ' retries offline and returns to sign-in on expiry', async ({ page }) => {
    await profile(page);
    const url = '**/v1/client/' + path;
    await page.route(url, (r) => r.fulfill({ json: { items } }));
    await page.route(url, (r) => r.abort('internetdisconnected'), { times: 1 });
    await openSection(page);
    await expect(page.getByRole('alert')).toHaveText(t.error.network);
    const refresh = button(page, t.visits.refresh);
    await expectFits(refresh);
    await refresh.click();
    await expectFits(page.getByText(result, { exact: true }));
    await page.route(url, (r) => r.fulfill({ status: 401, json: {} }));
    await page.reload();
    await openClientTab(page, 'profile');
    await openSection(page);
    await signedOut(page);
  });
}

test('profile preference rolls back offline and closes when retry finds an expired session', async ({
  page,
}) => {
  await profile(page);
  let attempts = 0;
  await page.route('**/v1/client/me', (r) => {
    if (r.request().method() === 'PATCH') {
      if (++attempts === 1) return r.abort('internetdisconnected');
      return r.fulfill({ status: 401, json: {} });
    }
    return r.fulfill({
      json: {
        id: 'booking-client',
        email: 'anna@example.com',
        locale: 'pl',
        receiveVisitSummary: true,
      },
    });
  });
  const label = profileWords.pl.summary;
  await button(page, t.discovery.settings).click();
  const toggle = page.getByRole('switch', { name: label });
  await expectFits(toggle);
  await expect(toggle).toBeChecked();
  await toggle.click();
  const retry = button(page, t.retry + ': ' + label);
  await expectFits(retry);
  await expect(toggle).toBeChecked();
  await retry.click();
  await signedOut(page);
});

const visit: ClientAppointment = {
  id: 'k07',
  salon: {
    slug: 'studio',
    name: 'Studio K07',
    addressLine: 'Prosta 1',
    postalCode: '00-001',
    state: null,
    city: 'Warszawa',
    phone: null,
  },
  service: {
    id: 'cut',
    name: 'Strzyżenie z konsultacją i modelowaniem',
    durationMinutes: 45,
    priceGrosze: 8000,
  },
  staff: { id: 'ola', displayName: 'Aleksandra Wiśniewska' },
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  status: 'completed',
  awaitingApproval: false,
  date: '2026-12-03',
  time: '10:00',
  start: '2026-12-03T09:00:00Z',
  end: '2026-12-03T09:45:00Z',
  changeableUntil: '2026-12-02T09:00:00Z',
  canChange: false,
  canChangeWishes: false,
  wishes: { mood: null, drink: null, note: null },
  wishQuestions: { mood: false, drinks: [], note: false },
  coupons: [],
  discountGrosze: 0,
  canRate: true,
  bookAgain: { slug: 'studio', serviceId: 'cut', staffId: 'ola' },
};

test('review keeps its draft offline and closes on expired retry', async ({ page }) => {
  await mockBookingAccount(page);
  await page.clock.setFixedTime(new Date('2027-01-01T10:00:00Z'));
  await page.route('**/v1/client/me/summary', (r) =>
    r.fulfill({ json: { completed: 1, salons: 1, spent: [], firstVisitAt: visit.start } }),
  );
  await page.route('**/v1/client/appointments?scope=past', (r) =>
    r.fulfill({ json: { items: [visit] } }),
  );
  await page.route('**/v1/client/appointments/k07', (r) => r.fulfill({ json: visit }));
  const writes: unknown[] = [];
  await page.route('**/v1/client/appointments/k07/review', (r) => {
    if (r.request().method() === 'GET')
      return r.fulfill({ json: { canReview: true, review: null } });
    writes.push(r.request().postDataJSON());
    return writes.length === 1
      ? r.abort('internetdisconnected')
      : r.fulfill({ status: 401, json: {} });
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await tab(page, visitCopy.pl.pastTab).click();
  await page.getByRole('button', { name: /^10:00 / }).click();
  await page.getByRole('radio').last().click();
  const field = page.getByRole('textbox', { name: t.review.text });
  await field.fill('Polecam studio');
  await button(page, t.review.send).click();
  const review = page.getByRole('region', { name: t.review.title, exact: true });
  await expect(review.getByRole('alert')).toHaveText(t.error.network);
  await expect(field).toHaveValue('Polecam studio');
  const retry = review.getByRole('button', { name: t.retry, exact: true });
  await expectFits(retry);
  await retry.click();
  await expect(review).toHaveCount(0);
  await expectFits(button(page, t.signIn.confirm));
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
});
