import { expect, test, type Page } from '@playwright/test';
import type {
  ClientAppointment,
  ClientLoyaltyCard,
  ClientVoucher,
  VisitProducts,
} from '../../mobile-client/src/api';
import { DICTIONARIES, LOCALES } from '../../mobile-client/src/i18n';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { expectAuditTextFits } from './audit-business';
import { mockBookingAccount } from './booking-account';
import { openClientTab, openWalletSalon } from './client-tabs';
import { serveApp } from './mobile-app';

/** "Portfel": bonuses and gift vouchers in the profile, and what paid for a visit (26.12.2026). */
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const history: ClientLoyaltyCard['history'] = [
  {
    id: 'h1',
    type: 'earn',
    points: 10,
    balanceAfter: 65,
    serviceName: null,
    expiresAt: null,
    createdAt: '2026-12-20T10:00:00Z',
  },
];
const card = {
  organization: { id: 'gestalt', name: 'Gestalt Barbershop' },
  bookingSlug: 'gestalt',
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
  rewards: [],
  tier: null,
  history,
  accounts: [
    {
      currency: 'PLN',
      balance: 65,
      lifetimeEarned: 65,
      missing: 0,
      reserved: 30,
      reservedFor: [
        { appointmentId: 'v9', amount: 30, date: '2027-01-05', serviceName: 'Strzyżenie' },
      ],
      expiring: { amount: 12, date: '2027-01-10' },
      history,
    },
  ],
  bonuses: [],
  coupons: [],
  brandColor: '#0B6B66',
} satisfies ClientLoyaltyCard;
const second = {
  ...card,
  organization: { id: 'studio', name: 'Studio Ani' },
  bookingSlug: null,
  balance: 12,
  history: [],
  accounts: undefined,
  earning: { ...card.earning, cashbackPercent: 3 },
  spending: { percent: 50, minimumBalance: 20, missing: 8, partly: true },
} satisfies ClientLoyaltyCard;
const gift = {
  id: 'g1',
  salonName: 'Gestalt Barbershop',
  code: 'ABCD2X9K',
  amountGrosze: 30000,
  balanceGrosze: 20000,
  currency: 'PLN',
  validUntil: '2027-12-27',
  status: 'active',
  soldDate: '2026-12-01',
  orderId: null,
  gift: null,
  canGive: false,
  uses: [
    { id: 'u2', date: '2026-12-26', amountGrosze: 6000, serviceName: 'Strzyżenie' },
    { id: 'u1', date: '2026-12-10', amountGrosze: 4000, serviceName: null },
  ],
} satisfies ClientVoucher;

type Setup = {
  locale?: keyof typeof DICTIONARIES;
  loyalty?: ClientLoyaltyCard[];
  vouchers?: ClientVoucher[];
};
async function open(page: Page, { locale = 'pl', loyalty = [card, second], vouchers = [] }: Setup) {
  await page.clock.setFixedTime(new Date('2026-12-26T10:00:00Z'));
  await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
  await mockBookingAccount(page, locale);
  await page.route('**/v1/client/loyalty', (r) => r.fulfill({ json: { items: loyalty } }));
  await page.route('**/v1/client/gift-vouchers', (r) => r.fulfill({ json: { items: vouchers } }));
  await page.goto(app.url);
  await openClientTab(page, 'profile');
  await page.getByRole('tab', { name: DICTIONARIES[locale].bonuses.tab, exact: true }).click();
}
const walletTab = (page: Page, name: string) =>
  page.getByRole('tablist', { name: /./ }).getByRole('tab', { name, exact: true });
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
const twice = (page: Page) =>
  page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });

test.describe('the wallet', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });
  const w = walletWords.pl;
  const t = DICTIONARIES.pl;

  test('bonuses: each salon’s own rules, what is missing, and the way back', async ({ page }) => {
    await open(page, {});
    await expect(page.getByRole('heading', { name: 'Portfel', exact: true })).toBeVisible();
    await expect(walletTab(page, w.bonuses)).toHaveAttribute('aria-selected', 'true');
    await expect(walletTab(page, w.vouchers)).toHaveAttribute('aria-selected', 'false');
    const ready = page.getByRole('region', { name: 'Gestalt Barbershop' });
    await expect(ready.getByText(/^65\s*zł$/)).toBeVisible();
    await expect(ready).toContainText(/Bonusami możesz opłacić do 40\s*% wizyty/);
    await openWalletSalon(page, 'Gestalt Barbershop');
    await expect(page.getByRole('heading', { name: 'Gestalt Barbershop' }).first()).toBeVisible();
    await expect(walletTab(page, w.vouchers)).toHaveCount(0);
    await expect(ready.getByText(w.canSpend)).toBeVisible();
    await expect(ready).toContainText(/Za każdą wizytę wraca 7\s*%\. .* do 40\s*% wizyty\./);
    await expect(ready.getByRole('progressbar')).toHaveCount(0);
    await expect(ready.getByRole('button', { name: new RegExp(t.bonuses.book) })).toBeVisible();
    await page.getByRole('button', { name: 'Portfel', exact: true }).click();
    const short = page.getByRole('region', { name: 'Studio Ani' });
    await expect(short).toContainText(/Jeszcze 8\s*zł i możesz nimi płacić/);
    await openWalletSalon(page, 'Studio Ani');
    await expect(short.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '60');
    await expect(short).toContainText(/wraca 3\s*%.* do 50\s*% wizyty\. Nie za wszystkie/);
    await expect(short.getByText(w.canSpend)).toHaveCount(0);

    await page.getByRole('button', { name: 'Portfel', exact: true }).click();
    await page.getByRole('button', { name: t.visits.profile, exact: true }).click();
    await expect(page.getByRole('button', { name: t.visits.signOut, exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Portfel', exact: true })).toBeVisible();
  });

  test('vouchers: the balance, the code on tap, the history and closed ones', async ({ page }) => {
    await open(page, {
      vouchers: [
        gift,
        { ...gift, id: 'g2', code: 'USED2222', status: 'used', balanceGrosze: 0 },
        { ...gift, id: 'g3', code: 'EXPR3333', status: 'expired', uses: [] },
        { ...gift, id: 'g4', code: 'CNCL4444', status: 'cancelled', validUntil: null, uses: [] },
      ],
    });
    await walletTab(page, w.vouchers).click();
    const mine = page.getByRole('region', { name: 'Gestalt Barbershop · 2X9K' });
    await expect(mine.getByText('•••• 2X9K')).toBeVisible();
    await expect(mine.getByText(/^200\s*zł$/)).toBeVisible();
    await expect(mine).toContainText(/z 300\s*zł · .*27\.12\.2027/);
    await expect(mine.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '67');
    await expect(mine).not.toContainText('ABCD');
    await mine.getByRole('button', { name: 'Pokaż kod karty podarunkowej, końcówka 2X9K' }).click();
    await expect(mine.getByText('ABCD 2X9K', { exact: true })).toBeVisible();
    await mine.getByRole('button', { name: w.hideCode }).click();
    await expect(mine).not.toContainText('ABCD');
    const rows = mine.getByRole('listitem');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText(/26\.12\.2026 · Strzyżenie−60\s*zł/);
    await expect(rows.nth(1)).toContainText(/10\.12\.2026 · Płatność kartą podarunkową−40\s*zł/);
    await expect(rows.nth(2)).toContainText(/01\.12\.2026 · Karta podarunkowa kupiona300\s*zł/);

    for (const [end, status] of [
      ['2222', t.voucherCheck.statusUsed],
      ['3333', t.voucherCheck.statusExpired],
      ['4444', t.voucherCheck.statusCancelled],
    ] as const) {
      const closed = page.getByRole('region', { name: `Gestalt Barbershop · ${end}` });
      await expect(closed.getByText(status, { exact: true })).toBeVisible();
      await expect(closed.getByRole('listitem')).toHaveCount(0);
    }
    const used = page.getByRole('region', { name: 'Gestalt Barbershop · 2222' });
    await used.getByRole('button', { name: t.bonuses.showHistory }).click();
    await expect(used.getByRole('listitem')).toHaveCount(3);
  });

  test('adding by code: one neutral answer, too many tries, two salons', async ({ page }) => {
    await open(page, {});
    await walletTab(page, w.vouchers).click();
    await expect(page.getByText(w.empty)).toBeVisible();
    const sent: unknown[] = [];
    let answer: { status: number; json: object } = {
      status: 404,
      json: { error: { code: 'NOT_FOUND', message: 'Gift voucher not found' } },
    };
    await page.route('**/v1/client/gift-vouchers', (r) => {
      if (r.request().method() !== 'POST') return r.fallback();
      sent.push(r.request().postDataJSON());
      return r.fulfill(answer);
    });
    await page.getByRole('button', { name: w.add, exact: true }).click();
    const field = page.getByRole('textbox', { name: t.voucherCheck.code });
    const submit = page.getByRole('button', { name: w.submit, exact: true });
    await expect(submit).toBeDisabled();
    await field.fill('abcd 2x9k');
    await submit.click();
    await expect(page.getByRole('alert')).toContainText(w.notAdded);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(sent).toEqual([{ code: 'ABCD2X9K' }]);

    answer = { status: 429, json: { error: { code: 'RATE_LIMITED', message: 'Too many' } } };
    await submit.click();
    await expect(page.getByRole('alert')).toContainText(t.error.tooMany);

    answer = {
      status: 200,
      json: {
        voucher: null,
        chooseSalon: [
          { locationId: 'l1', name: 'Gestalt Barbershop' },
          { locationId: 'l2', name: 'Studio Ani' },
        ],
      },
    };
    await submit.click();
    await expect(page.getByText(w.chooseSalon)).toBeVisible();
    answer = { status: 200, json: { voucher: { ...gift, uses: [] }, chooseSalon: [] } };
    await page.getByRole('button', { name: 'Gestalt Barbershop', exact: true }).click();
    await expect(page.getByText(w.added)).toBeVisible();
    expect(sent.at(-1)).toEqual({ code: 'ABCD2X9K', locationId: 'l1' });
    await expect(page.getByRole('region', { name: 'Gestalt Barbershop · 2X9K' })).toBeVisible();
    await expect(page.getByText(w.empty)).toHaveCount(0);
  });

  test('a failed load of vouchers can be repeated', async ({ page }) => {
    await open(page, { vouchers: [gift] });
    await page.route('**/v1/client/gift-vouchers', (r) => r.fulfill({ status: 500, json: {} }), {
      times: 1,
    });
    await walletTab(page, w.vouchers).click();
    await page.getByRole('button', { name: t.visits.refresh }).click();
    await expect(page.getByRole('region', { name: 'Gestalt Barbershop · 2X9K' })).toBeVisible();
  });
});

for (const locale of LOCALES)
  test.describe(`320 px, text twice as large, ${locale}`, () => {
    test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale });
    test('nothing is cut off', async ({ page }) => {
      const w = walletWords[locale];
      await open(page, { locale, vouchers: [gift] });
      const region = page.getByRole('region', { name: 'Studio Ani' });
      await expect(region).toBeVisible();
      await twice(page);
      await expectAuditTextFits(region);
      await openWalletSalon(page, 'Gestalt Barbershop');
      const salon = page.getByRole('region', { name: 'Gestalt Barbershop' });
      await expect(salon).toContainText(w.reserved);
      await twice(page);
      await expectAuditTextFits(salon);
      await noSideScroll(page);
      await salon.getByRole('button', { name: DICTIONARIES[locale].bonuses.showHistory }).click();
      const history = page.getByRole('region', { name: DICTIONARIES[locale].bonuses.history });
      await twice(page);
      await expectAuditTextFits(history);
      await noSideScroll(page);
      await page.getByRole('button', { name: 'Gestalt Barbershop', exact: true }).click();
      await page
        .getByRole('button', { name: DICTIONARIES[locale].bonuses.tab, exact: true })
        .click();
      await twice(page);
      for (const name of [w.bonuses, w.vouchers]) await expectAuditTextFits(walletTab(page, name));
      await noSideScroll(page);
      await walletTab(page, w.vouchers).click();
      const mine = page.getByRole('region', { name: 'Gestalt Barbershop · 2X9K' });
      await mine.getByRole('button').first().click();
      await expectAuditTextFits(mine);
      await expectAuditTextFits(page.getByRole('button', { name: w.add, exact: true }));
      await noSideScroll(page);
    });
  });

const visit: ClientAppointment = {
  id: 'v1',
  salon: {
    slug: 'gestalt',
    name: 'Gestalt Barbershop',
    addressLine: 'ul. Łopuszańska 57/U1',
    city: 'Warszawa',
    postalCode: '02-232',
    state: null,
    phone: null,
  },
  service: { id: 'cut', name: 'Стрижка', durationMinutes: 60, priceGrosze: 16000 },
  staff: { id: 'ilian', displayName: 'Ilian' },
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  status: 'completed',
  date: '2026-12-26',
  time: '09:00',
  start: '2026-12-26T08:00:00Z',
  end: '2026-12-26T09:00:00Z',
  changeableUntil: '2026-12-26T06:00:00Z',
  canChange: false,
  awaitingApproval: false,
  wishQuestions: { mood: false, drinks: [], note: false },
  canChangeWishes: false,
  wishes: { mood: null, drink: null, note: null },
  bookAgain: { slug: 'gestalt', serviceId: 'cut', staffId: 'ilian' },
  coupons: [],
  discountGrosze: 0,
  reservedBonusGrosze: 0,
  paidBonusGrosze: 2000,
  canRate: false,
};
const payment = {
  bonusGrosze: 2000,
  earnedBonusGrosze: 700,
  vouchers: [{ id: 'g1', amountGrosze: 10000, balanceGrosze: 20000 }],
} satisfies NonNullable<ClientAppointment['payment']>;

async function openVisit(page: Page, extra: Partial<ClientAppointment>) {
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00Z'));
  await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
  await mockBookingAccount(page, 'ru');
  await page.route('**/v1/client/appointments?scope=past*', (r) =>
    r.fulfill({ json: { items: [visit] } }),
  );
  await page.route('**/v1/client/appointments/v1', (r) =>
    r.fulfill({ json: { ...visit, ...extra } }),
  );
  await page.route('**/v1/client/appointments/v1/products/used', (r) =>
    r.fulfill({ json: { currency: 'PLN', nextVisit: null, rebook: null, products: [] } }),
  );
  await page.route('**/v1/client/appointments/v1/products', (r) =>
    r.fulfill({
      json: {
        canChange: false,
        currency: 'PLN',
        totalGrosze: 0,
        reservations: [],
        available: [],
      } satisfies VisitProducts,
    }),
  );
  await page.route('**/v1/client/me/summary', (r) =>
    r.fulfill({ json: { completed: 1, salons: 1, firstVisitAt: null, spent: [] } }),
  );
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page
    .getByRole('tab')
    .filter({ hasText: /Прош|Истор/ })
    .click();
  await page
    .getByRole('button', { name: /Стрижка/ })
    .first()
    .click();
}

/** WALLET_SHOTS=<folder> saves the screens shown to the owner (Russian, as on the pictures). */
const shots = process.env.WALLET_SHOTS;
test.describe('in Russian, as on the approved pictures', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    locale: 'ru-RU',
  });
  const w = walletWords.ru;

  test('bonuses and vouchers', async ({ page }) => {
    await open(page, {
      locale: 'ru',
      vouchers: [
        {
          ...gift,
          uses: gift.uses.map((u) => (u.serviceName ? { ...u, serviceName: 'Стрижка' } : u)),
        },
      ],
    });
    await expect(page.getByRole('heading', { name: 'Кошелёк', exact: true })).toBeVisible();
    await expect(page.getByText(/^Бонусами можно оплатить до 40/)).toBeVisible();
    if (shots) {
      await page.screenshot({ path: `${shots}/wallet-bonuses.png` });
      await openWalletSalon(page, 'Gestalt Barbershop');
      await page.screenshot({ path: `${shots}/wallet-salon.png` });
      await page.getByRole('button', { name: DICTIONARIES.ru.bonuses.showHistory }).click();
      await page.screenshot({ path: `${shots}/wallet-history.png` });
      await page.getByRole('button', { name: 'Gestalt Barbershop', exact: true }).click();
      await page.getByRole('button', { name: 'Кошелёк', exact: true }).click();
    }
    await walletTab(page, 'Сертификаты').click();
    await expect(page.getByText('•••• 2X9K')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Добавить сертификат по коду' })).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/wallet-vouchers.png` });
  });

  test('a paid visit says what the voucher and bonuses paid and what came back', async ({
    page,
  }) => {
    await openVisit(page, { payment });
    await expect(page.getByText(/^Оплачено сертификатом: 100\s*zł$/)).toBeVisible();
    await expect(page.getByText(/^На сертификате осталось 200\s*zł$/)).toBeVisible();
    await expect(page.getByText(/^−20\s*zł$/)).toHaveCount(1);
    await expect(page.getByText(/^\+7\s*zł$/)).toBeVisible();
    if (shots) {
      await page.getByText(w.visitEarned).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${shots}/wallet-visit.png` });
    }
  });

  test('another person’s voucher: what it paid, not what is left on it', async ({ page }) => {
    await openVisit(page, {
      paidBonusGrosze: 0,
      payment: {
        bonusGrosze: 0,
        earnedBonusGrosze: 0,
        vouchers: [],
        otherVouchersGrosze: 8000,
      },
    });
    await expect(page.getByText(/^Оплачено сертификатом: 80\s*zł$/)).toBeVisible();
    await expect(page.getByText('осталось')).toHaveCount(0);
  });

  test('without the server’s amounts nothing is made up', async ({ page }) => {
    await openVisit(page, { paidBonusGrosze: 0 });
    await expect(page.getByText('Ilian').first()).toBeVisible();
    for (const text of [w.visitEarned, 'сертификат'])
      await expect(page.getByText(text)).toHaveCount(0);
  });
});
