import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, LOCALES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  scaleAuditText,
  useAuditPreview,
} from './audit-business';
import { openReportCalendar } from './report-period';

const auditUrl = useAuditPreview();

const atSalon = '**' + auditBase;
const loyalty = '**/v1/organizations/org/loyalty';
const program = {
  enabled: false,
  mode: 'stamps',
  stampsPerVisit: 1,
  pointsPerUnit: 1,
  spendUnitGrosze: 100,
  minSpendGrosze: 0,
  maxDiscountPercent: 100,
  pointsValidityDays: null,
  allowStacking: false,
  marketplaceEnabled: false,
  version: 1,
  earnRules: [],
};
const guard = {
  enabled: true,
  maxChanges: 3,
  windowHours: 720,
  lateCancelMinutes: null,
  maxNoShows: null,
  action: 'approval',
  version: 1,
};

function emptyReport(url: URL, own: boolean) {
  return {
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    scope: own ? 'own' : 'location',
    location: { currency: 'PLN' },
    totals: {
      visits: 0,
      paid: 0,
      revenueGrosze: 0,
      averageTicketGrosze: 0,
      completed: 0,
      upcoming: 0,
      noShow: 0,
      cancelledByClient: 0,
      cancelledBySalon: 0,
      clients: 0,
      newClients: 0,
      online: 0,
    },
    staff: [],
    weekdays: [],
    days: [],
    payments: [],
    busyHours: [],
    topClients: [],
    unbookedServices: [],
    tips: { totalGrosze: 0, staff: [] },
    products: { totalGrosze: 0 },
    writeOffs: { quantity: 0 },
    deliveries: { quantity: 0 },
    stocktakes: { missingQuantity: 0, extraQuantity: 0 },
    idleProducts: { items: [] },
    giftVouchers: { sold: 0, payments: 0, activeBalanceGrosze: 0, expired: 0 },
    discounts: { totalGrosze: 0 },
    tillCloses: { days: [] },
    leadTime: { visits: 0 },
    cancelNotice: { cancelled: 0 },
    channels: { online: 0 },
    occupancy: { staff: [] },
    rebooking: { clients: 0 },
    newcomers: { clients: 0 },
    returnInterval: { intervals: 0 },
    marketing: { clients: 0 },
  };
}

// Disconnect only after the second tap so a premature re-enable cannot hide a duplicate request.
async function doubleTapOffline(page: Page, control: Locator, path: string) {
  let failed: Promise<unknown> | undefined;
  let release!: () => void;
  const held = new Promise<void>((done) => {
    release = done;
  });
  let calls = 0;
  await page.route(path, async (route) => {
    calls++;
    failed = route.request().response();
    await held;
    await route.abort('internetdisconnected');
  });
  try {
    await control.dblclick();
    await expect(control).toBeDisabled();
    await expect.poll(() => calls, { intervals: [10, 25, 100] }).toBe(1);
  } finally {
    release();
  }
  await failed;
  await expect(control).toBeEnabled();
  expect(calls).toBe(1);
}

for (const locale of LOCALES) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 740 }, isMobile: true });
    for (const role of ['owner', 'manager', 'staff'] as const) {
      test(`${role} — vouchers, reports, loyalty and cancellation guard at 130%`, async ({
        page,
      }) => {
        await installAuditSession(page, role, { viewOwnEarnings: true });
        const t = DICTIONARIES[locale];
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const heading = (name: string) => page.getByRole('heading', { name, exact: true });
        const text = (value: string) => page.getByText(value, { exact: true });
        const reply = (path: string, json: unknown) =>
          page.route(path, (route) => route.fulfill({ json }));
        await reply(atSalon + '/gift-vouchers', {
          vouchers: [],
          activeBalanceGrosze: 0,
          expiringSoon: { until: '2027-01-20', count: 0, balanceGrosze: 0 },
        });
        await reply(loyalty + '/program', program);
        await reply(atSalon + '/products', { products: [] });
        await reply(loyalty + '/transactions?*', []);
        await reply(loyalty + '/tiers', { tiers: [], basis: 'visits', periodDays: 90 });
        await reply(loyalty + '/bonus-rules', { rules: [] });
        await reply(atSalon + '/services', []);
        await reply(atSalon + '/cancellation-guard', guard);
        await reply(atSalon + '/cancellation-guard/clients', { items: [], currency: 'PLN' });
        await reply(atSalon + '/reports/commissions', { staff: [] });
        await page.route(atSalon + '/reports?*', (route) =>
          route.fulfill({ json: emptyReport(new URL(route.request().url()), role === 'staff') }),
        );
        await openAuditSalon(page, auditUrl());
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();

        await button(t.vouchers.open).click();
        await scaleAuditText(page, heading(t.vouchers.title));
        await expectAuditTextFits(heading(t.vouchers.title));
        const code = page.getByLabel(t.vouchers.code, { exact: true });
        await code.fill('TESTCODE');
        await doubleTapOffline(
          page,
          button(t.vouchers.check),
          atSalon + '/gift-vouchers/code/TESTCODE',
        );
        await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
          t.offline.title,
        );
        await expect(code).toHaveValue('TESTCODE');
        if (role === 'staff') {
          await Promise.all([
            expect(button(t.vouchers.sell)).toHaveCount(0),
            expect(heading(t.vouchers.listTitle)).toHaveCount(0),
          ]);
        } else {
          await expectAuditTextFits(text(t.vouchers.empty));
          await button(t.vouchers.newTitle).click();
          const amount = page.getByLabel(t.vouchers.amount, { exact: true });
          await amount.fill('19,50');
          await doubleTapOffline(page, button(t.vouchers.sell), atSalon + '/gift-vouchers');
          await expect(amount).toHaveValue('19,50');
          await expect(page.getByRole('alert').filter({ hasText: t.offline.title })).toHaveCount(1);
        }
        await button(t.vouchers.back).click();

        await button(t.reports.open).click();
        await Promise.all([
          expectAuditTextFits(heading(t.reports.title)),
          expectAuditTextFits(text(t.reports.empty)),
        ]);
        await page.getByTestId('report-open-team').click();
        if (role === 'staff') {
          await expect(text(t.reports.ownHint)).toBeVisible();
          await expect(button(t.reports.commissionsSet)).toHaveCount(0);
        } else {
          if (role === 'manager') await expect(button(t.reports.commissionsSet)).toHaveCount(0);
          await button(
            role === 'manager' ? t.reports.commissionsView : t.reports.commissionsSet,
          ).click();
          await expect(button(t.reports.commissionsHide)).toBeVisible();
        }
        await button('‹ ' + t.reports.title).click();
        await openReportCalendar(page);
        let periodReads = 0;
        await page.route(atSalon + '/reports?*', (route) => {
          periodReads++;
          return route.abort('internetdisconnected');
        });
        await button(t.reports.lastMonth).dblclick();
        await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
          t.offline.title,
        );
        expect(periodReads).toBe(1);
        await expect(text(t.reports.empty)).toHaveCount(0);
        await button(t.reports.back).click();

        if (role === 'staff') {
          await expect(button(t.guard.open)).toHaveCount(0);
          await expect(button(t.loyalty.open)).toHaveCount(0);
          return;
        }
        await button(t.guard.open).click();
        await expectAuditTextFits(heading(t.guard.title));
        await expectAuditTextFits(text(t.guard.none));
        await button(t.guard.rulesChange).click();
        const changes = page.getByLabel(t.guard.changes, { exact: true });
        await changes.fill('4');
        await doubleTapOffline(page, button(t.guard.rulesSave), atSalon + '/cancellation-guard');
        await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
          t.offline.title,
        );
        await expect(changes).toHaveValue('4');
        await button(t.guard.back).click();
        await button(t.settings.dontSave).click();

        await button(t.loyalty.open).click();
        await expectAuditTextFits(heading(t.loyalty.title));
        const w = loyaltyWords[locale];
        for (const message of [
          w.spend,
          t.loyalty.noHistory,
          t.loyalty.noServices,
          w.earn,
          w.more,
        ]) {
          await expectAuditTextFits(text(message));
        }
        await button(w.cap).click();
        await doubleTapOffline(page, button(t.loyalty.rulesSave), loyalty + '/program');
        await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
          t.offline.title,
        );
        for (const [edit, add, empty] of [
          [t.loyalty.tiers, t.loyalty.tierAdd, t.loyalty.tiersNone],
          [w.promos, w.custom, t.loyalty.bonusNone],
        ] as const) {
          await button(edit).click();
          await expectAuditTextFits(text(empty));
          await expectAuditTextFits(button(add));
          await button(add).click();
          await button(t.loyalty.cancel).click();
          await button('‹ ' + t.loyalty.title).click();
        }
        const percent = page.getByLabel(t.loyalty.cashback, { exact: true });
        await percent.fill('1e2');
        await button(t.loyalty.rulesSave).click();
        await expect(percent).toHaveAttribute('aria-invalid', 'true');
        await expect(percent).toHaveAccessibleDescription(
          '! ' + t.loyalty.numberRange.replace('{min}', '0').replace('{max}', '50'),
        );
        await percent.fill('25');
        await button(t.loyalty.rulesSave).click();
        await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
          t.offline.title,
        );
        await expect(percent).toHaveValue('25');
      });
    }
  });
}
