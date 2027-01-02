import { expect, test, type Page } from '@playwright/test';
import type { ClientLoyaltyCard } from '../../mobile-client/src/api';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';
import { pl as business } from '../../mobile-business/src/locales/pl';
import { tierWords } from '../../mobile-business/src/tierWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { mockBookingAccount } from './booking-account';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

/** N26: more bonuses in a tier (docs/vibni/bonusy-2-urovni.png, in the middle and on the right). */
const shots = process.env.N26_SHOTS;
const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
const large = (page: Page) =>
  page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
const SIZES = [
  [390, false],
  [320, true],
] as const;

test.describe('the salon', () => {
  const preview = useAuditPreview();
  const w = tierWords.pl;
  const path = '**/v1/organizations/org/loyalty/';
  for (const [width, twice] of SIZES)
    test.describe(`${width}px`, () => {
      test.use({ viewport: { width, height: 1300 }, isMobile: true, locale: 'pl-PL' });
      test('sets ×1,3 for a tier and sees what it costs', async ({ page }) => {
        await installAuditSession(page, 'owner');
        const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
        await reply('**' + auditBase + '/services', []);
        await reply('**' + auditBase + '/products', { products: [] });
        await reply(path + 'program', {
          enabled: true,
          version: 1,
          cashbackPercent: 5,
          earnRules: [],
        });
        await reply(path + 'transactions?*', []);
        await reply(path + 'bonus-rules', { rules: [] });
        const tier = {
          id: 'g',
          name: 'Złoto',
          threshold: 8,
          discountPercent: 5,
          bonusTenths: 15,
        };
        let sent: { tiers: object[] } | undefined;
        await page.route(path + 'tiers', (r) => {
          if (r.request().method() === 'PUT') sent = r.request().postDataJSON();
          return r.fulfill({
            json: {
              basis: 'visits',
              periodDays: 365,
              tiers: [{ ...tier, ...(sent?.tiers[0] ?? {}) }],
            },
          });
        });
        await openAuditSalon(page, preview());
        if (twice) await large(page);
        const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
        await page.getByRole('tab', { name: business.navigation.more, exact: true }).click();
        await button(business.loyalty.open).click();
        await button(business.loyalty.tiers).click();
        await button(/^Złoto · .* · ×1,5 · −5%$/).click();
        await expect(button('×1,5, Złoto')).toHaveAttribute('aria-pressed', 'true');
        const example = page.getByText(/^Wizyta za 220/).locator('..');
        await expect(example).toContainText(/Klient płaci209\s*zł/);
        await expect(example).toContainText(/Dostaje bonusów15,67\s*zł/);
        await expect(example).toContainText(/26,67\s*zł · 12% ceny/);
        const times = page.getByRole('group', { name: `${w.more}, Złoto`, exact: true });
        await expectAuditTextFits(times);
        await noSideScroll(page);
        if (shots) await page.screenshot({ path: `${shots}/n26-salon-${width}.png` });
        await button(`${w.other}, Złoto`).click();
        await button(`${w.less}, Złoto`).click();
        await button(`${w.less}, Złoto`).click();
        await expect(times.getByRole('status')).toHaveText('×1,3');
        await button(business.loyalty.tiersSave).click();
        await expect(page.getByText(loyaltyWords.pl.tierHint)).toBeVisible();
        await expect.poll(() => sent?.tiers).toMatchObject([{ name: 'Złoto', bonusTenths: 13 }]);
      });
    });
});

test.describe('the client', () => {
  let app: Awaited<ReturnType<typeof serveApp>>;
  test.beforeAll(async () => {
    app = await serveApp('mobile-client');
  });
  test.afterAll(() => app?.server.close());
  const w = walletWords.pl;
  const t = DICTIONARIES.pl;
  const card = {
    organization: { id: 'g', name: 'Gestalt' },
    bookingSlug: 'gestalt',
    brandColor: '#0B6B66',
    enabled: true,
    mode: 'points',
    currency: 'PLN',
    balance: 64,
    lifetimeEarned: 64,
    earning: {
      cashbackPercent: 5,
      stampsPerVisit: 1,
      pointsPerUnit: 0,
      spendUnitGrosze: 10000,
      minSpendGrosze: 0,
      pointsValidityDays: null,
    },
    spending: null,
    next: null,
    rewards: [],
    coupons: [],
    bonuses: [],
    history: [],
    tier: {
      basis: 'visits',
      periodDays: 365,
      value: 9,
      current: { name: 'Złoto', discountPercent: 5, bonusTenths: 15 },
      next: { name: 'VIP', threshold: 15, missing: 6 },
    },
    tiers: [
      { name: 'Srebro', threshold: 1, discountPercent: 0, bonusTenths: 12 },
      { name: 'Złoto', threshold: 8, discountPercent: 5, bonusTenths: 15 },
      { name: 'VIP', threshold: 15, discountPercent: 10, bonusTenths: 20 },
    ],
  } satisfies ClientLoyaltyCard;
  for (const [width, twice] of SIZES)
    test.describe(`${width}px`, () => {
      test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
      test('reads my tier, the next one and what each gives', async ({ page }) => {
        await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
        await mockBookingAccount(page, 'pl');
        await page.route('**/v1/client/loyalty', (r) => r.fulfill({ json: { items: [card] } }));
        await page.goto(app.url);
        await openClientTab(page, 'profile');
        await page.getByRole('tab', { name: t.bonuses.tab, exact: true }).click();
        if (twice) await large(page);
        await page.getByRole('button', { name: /^Poziom, .*Złoto$/ }).click();
        await expect(page.getByRole('heading', { name: w.level, exact: true })).toBeVisible();
        await expect(page.getByText('9 / 15', { exact: true })).toBeVisible();
        await expect(page.getByText('Złoto · Ty', { exact: true })).toBeVisible();
        await expect(page.getByText(/^bonusy ×1,5 · rabat 5\s*%$/)).toBeVisible();
        // 5% of 200 zł, ×1,5; the discount is the salon's to add, so it is not taken off here.
        await expect(page.getByText(/^15\s*zł$/)).toBeVisible();
        await expect(page.getByText(w.levelNote)).toBeVisible();
        await expectAuditTextFits(page.getByRole('list', { name: w.levelRow }));
        await noSideScroll(page);
        if (shots) await page.screenshot({ path: `${shots}/n26-client-${width}.png` });
        await page.getByRole('button', { name: t.bonuses.tab, exact: true }).click();
        await expect(page.getByRole('region', { name: 'Gestalt' })).toBeVisible();
      });
    });
});
