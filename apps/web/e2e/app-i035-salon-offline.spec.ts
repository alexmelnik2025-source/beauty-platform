import { expect, test, type Page } from '@playwright/test';
import type {
  LoyaltyProgram,
  PermissionCatalog,
  ReferralSettings,
} from '../../mobile-business/src/api';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';
import { promoWords } from '../../mobile-business/src/promoWords';
import { referralWords } from '../../mobile-business/src/referralWords';
import { auditBase, installAuditSession, openAuditSalon, useAuditPreview } from './audit-business';

const url = useAuditPreview();
const loyalty = '**/v1/organizations/org/loyalty/';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.use({ viewport: { width: 320, height: 900 }, isMobile: true, locale: 'pl-PL' });

test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.route('**/v1/auth/refresh', (r) =>
    r.fulfill({
      json: {
        accessToken: 'test-access',
        refreshToken: 'test-refresh',
        expiresIn: 3600,
        user: {
          id: 'user',
          name: 'Anna',
          email: 'audit@example.com',
          locale: 'pl',
          emailVerified: true,
        },
      },
    }),
  );
  await page.route('**/v1/organizations/org/permissions', (r) =>
    r.fulfill({
      json: {
        permissions: [],
        sections: [],
        me: {
          role: 'owner',
          access: 'owner',
          permissions: {
            createOwnAppointments: true,
            changeOwnAppointments: true,
            bookOutsideHours: true,
            blockOwnTime: true,
            viewClientContacts: true,
            viewClientHistory: true,
            viewClientNotes: true,
            editClientNotes: true,
            viewAllAppointments: true,
            manageAllAppointments: true,
            viewOwnEarnings: true,
            manageShop: true,
            manageServices: true,
            manageTeam: true,
            viewReports: true,
            manageSettings: true,
            frontDesk: true,
            sellVouchers: true,
          },
        },
      } satisfies PermissionCatalog,
    }),
  );
  await page.route('**' + auditBase + '/shop/orders*', (r) =>
    r.fulfill({ json: { currency: 'PLN', orders: [], openCount: 0 } }),
  );
  await openAuditSalon(page, url());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
});

async function oneNotice(page: Page) {
  const banner = page.getByTestId('offline-banner');
  await expect(banner.getByRole('alert')).toHaveText(pl.offline.title);
  await expect(page.getByText(pl.offline.title, { exact: true })).toHaveCount(1);
  await expect(page.getByText(pl.error.network, { exact: true })).toHaveCount(0);
  return banner;
}

// Reconnecting must not silently turn an unconfirmed save into a success.
async function reconnectAfterWrite(page: Page, message: string) {
  const banner = await oneNotice(page);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(banner).toHaveCount(0);
  await expect(page.getByText(message, { exact: true })).toBeVisible();
}

for (const referral of [false, true]) {
  const name = referral ? 'referrals' : 'promo codes';
  for (const save of [false, true])
    test(
      'one offline message while ' + (save ? 'saving ' : 'opening ') + name,
      async ({ page }) => {
        const settings = {
          version: 1,
          enabled: true,
          friendPercent: 15,
          rewardGrosze: 2000,
          loyaltyEnabled: true,
          currency: 'PLN',
          friendsCame: 0,
          bonusesGivenGrosze: 0,
        } satisfies ReferralSettings;
        await page.route('**' + auditBase + '/happy-hours', (r) =>
          r.fulfill({ json: { rules: [] } }),
        );
        let reads = 0,
          writes = 0;
        await page.route(
          referral ? loyalty + 'referral' : '**' + auditBase + '/promo-codes',
          (r) => {
            if (r.request().method() !== 'GET') {
              writes++;
              return r.abort('internetdisconnected');
            }
            return ++reads === 1 && !save
              ? r.abort('internetdisconnected')
              : r.fulfill({ json: referral ? settings : [] });
          },
        );
        await button(page, pl.happyHours.open).click();
        await button(page, referral ? referralWords.pl.title : promoWords.pl.title).click();
        if (save) {
          const toggle = page.getByRole('switch', { name: referralWords.pl.toggle });
          const code = page.getByRole('textbox', { name: promoWords.pl.code, exact: true });
          if (referral) await toggle.click();
          else {
            await button(page, '+ ' + promoWords.pl.add).click();
            await code.fill('ZIMA20');
            await page
              .getByRole('textbox', { name: promoWords.pl.discount, exact: true })
              .fill('20');
          }
          const submit = button(page, pl.happyHours.save);
          await submit.click();
          await expect(submit).toBeEnabled();
          await reconnectAfterWrite(page, pl.error.network);
          if (referral) await expect(toggle).not.toBeChecked();
          else await expect(code).toHaveValue('ZIMA20');
          expect(writes).toBe(1);
          return;
        }
        const banner = await oneNotice(page);
        await expect(page.getByText(pl.loading, { exact: true })).toHaveCount(0);
        await expect(button(page, pl.retry)).toHaveCount(1);
        await banner.getByRole('button', { name: pl.offline.retry }).click();
        await expect(
          referral ? page.getByTestId('referral-counters') : page.getByText(promoWords.pl.empty),
        ).toBeVisible();
        await expect(banner).toHaveCount(0);
        expect(reads).toBe(2);
      },
    );
}

for (const section of ['program', 'tiers', 'bonus-rules'] as const) {
  test('one offline message on saving ' + section, async ({ page }) => {
    const program = {
      version: 1,
      enabled: true,
      mode: 'points',
      cashbackPercent: 5,
      stampsPerVisit: 1,
      pointsPerUnit: 1,
      spendUnitGrosze: 100,
      minSpendGrosze: 0,
      pointsValidityDays: null,
      maxDiscountPercent: 50,
      allowStacking: false,
      marketplaceEnabled: false,
      earnRules: [],
    } satisfies LoyaltyProgram;
    const data = {
      program,
      tiers: { basis: 'visits', periodDays: 365, tiers: [] },
      'bonus-rules': { rules: [] },
    };
    let writes = 0;
    await page.route(loyalty + 'transactions?*', (r) => r.fulfill({ json: [] }));
    for (const [key, json] of Object.entries(data)) {
      await page.route(loyalty + key, (r) => {
        if (r.request().method() === 'GET') return r.fulfill({ json });
        expect(key).toBe(section);
        writes++;
        return r.abort('internetdisconnected');
      });
    }
    await page.route('**' + auditBase + '/products', (r) =>
      r.fulfill({ json: { products: [], sold30Days: [], reserved: [] } }),
    );
    const l = pl.loyalty;
    await button(page, l.open).click();
    if (section === 'program') await page.getByRole('switch', { name: l.on }).click();
    else if (section === 'tiers') {
      await button(page, l.tiers).click();
      await page.getByLabel(l.tierPeriod, { exact: true }).fill('120');
    } else {
      await button(page, loyaltyWords.pl.promos).click();
      await button(page, loyaltyWords.pl.custom).click();
      await page.getByLabel(fill(l.bonusName, { n: '1' }), { exact: true }).fill('Gold');
    }
    const save = button(
      page,
      section === 'program' ? l.rulesSave : section === 'tiers' ? l.tiersSave : l.bonusSave,
    );
    await save.click();
    await expect(save).toBeEnabled();
    await reconnectAfterWrite(page, pl.offline.title);
    expect(writes).toBe(1);
  });
}
