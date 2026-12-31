import { expect, test, type Page } from '@playwright/test';
import type { PromoCodeList, ReferralSettings } from '../../mobile-business/src/api';
import { pl } from '../../mobile-business/src/locales/pl';
import { promoWords } from '../../mobile-business/src/promoWords';
import { referralWords } from '../../mobile-business/src/referralWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const base = '**' + auditBase;
const conflict = { status: 409, json: { error: { code: 'VERSION_CONFLICT', message: 'Changed' } } };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.route(base + '/happy-hours', (r) => r.fulfill({ json: { rules: [] } }));
  await page.route(base + '/services', (r) => r.fulfill({ json: [] }));
  await openAuditSalon(page, url());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await button(page, pl.happyHours.open).click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
});

for (const scenario of [
  'changes the code',
  'stops the code',
  'changes the code before a lost read',
])
  test('keeps promo input when another editor ' + scenario, async ({ page }) => {
    const w = promoWords.pl;
    const stopped = scenario === 'stops the code';
    const offline = scenario === 'changes the code before a lost read';
    let reads = 0;
    const original: PromoCodeList[number] = {
      id: 'one',
      code: 'ZIMA20',
      percent: 20,
      amountGrosze: null,
      serviceIds: [],
      validUntil: null,
      version: 1,
      uses: 0,
      status: 'active',
      firstVisitOnly: false,
      oncePerClient: true,
      maxUses: null,
    };
    const latest: PromoCodeList[number] = {
      ...original,
      version: 2,
      percent: 35,
      firstVisitOnly: true,
      status: stopped ? 'stopped' : 'active',
    };
    const writes: unknown[] = [];
    await page.route(base + '/promo-codes', (r) =>
      ++reads === 2 && offline
        ? r.abort('internetdisconnected')
        : r.fulfill({ json: [writes.length ? latest : original] }),
    );
    await page.route(base + '/promo-codes/one', (r) => {
      const body = r.request().postDataJSON();
      writes.push(body);
      return writes.length === 1
        ? r.fulfill(conflict)
        : r.fulfill({ json: [{ ...latest, ...body, version: 3 }] });
    });
    await button(page, w.title).click();
    await page.getByRole('button', { name: /ZIMA20/ }).click();
    const input = (name: string) => page.getByRole('textbox', { name, exact: true });
    await input(w.code).fill('MROZ30');
    await input(w.discount).fill('30');
    await input(w.maxUses).fill('42');
    const save = button(page, pl.happyHours.save);
    await save.click();
    if (offline) {
      const retry = page
        .getByTestId('offline-banner')
        .getByRole('button', { name: pl.offline.retry });
      await expect(retry).toBeVisible();
      await expect(save).toBeDisabled();
      await expect(input(w.code)).toHaveValue('MROZ30');
      await retry.click();
    }
    await expectAuditTextFits(page.getByText(pl.rights.changedMeanwhile, { exact: true }));
    await expect(page.getByRole('button', { name: /ZIMA20/ })).toContainText('35 %');
    await expect(input(w.code)).toHaveValue('MROZ30');
    await expect(input(w.discount)).toHaveValue('30');
    await expect(input(w.maxUses)).toHaveValue('42');
    expect(writes).toHaveLength(1);
    if (stopped) await expect(save).toBeDisabled();
    else {
      await save.click();
      await expect(page.getByRole('button', { name: /MROZ30/ })).toBeVisible();
      expect(writes[1]).toMatchObject({
        version: 2,
        code: 'MROZ30',
        percent: 30,
        maxUses: 42,
        firstVisitOnly: true,
      });
    }
  });

test('keeps custom referral amounts alongside the latest values', async ({ page }) => {
  const w = referralWords.pl;
  let settings: ReferralSettings = {
    version: 3,
    enabled: true,
    friendPercent: 15,
    rewardGrosze: 2000,
    loyaltyEnabled: true,
    currency: 'PLN',
    friendsCame: 7,
    bonusesGivenGrosze: 14000,
  };
  const writes: unknown[] = [];
  await page.route('**/v1/organizations/org/loyalty/referral', (r) => {
    if (r.request().method() === 'PUT') {
      const data = r.request().postDataJSON();
      writes.push(data);
      if (writes.length === 1) {
        settings = {
          ...settings,
          version: 4,
          friendPercent: 12,
          rewardGrosze: 1800,
          enabled: false,
        };
        return r.fulfill(conflict);
      }
      settings = { ...settings, ...data, version: 5 };
    }
    return r.fulfill({ json: settings });
  });
  await button(page, w.title).click();
  const other = page.getByRole('radio', { name: w.other, exact: true });
  await other.first().click();
  await other.last().click();
  const fields = page.getByRole('textbox');
  await fields.first().fill('17');
  await fields.last().fill('24,50');
  const save = button(page, pl.happyHours.save);
  await save.click();
  await expect(page.getByRole('alert')).toHaveText(w.changed);
  await expect(fields.first()).toHaveValue('17');
  await expect(fields.last()).toHaveValue('24,50');
  await expectAuditTextFits(page.getByText(/12%.*18 zł/));
  expect(writes).toHaveLength(1);
  await save.click();
  await expect(page.getByText(w.saved)).toBeVisible();
  expect(writes[1]).toMatchObject({
    version: 4,
    enabled: false,
    friendPercent: 17,
    rewardGrosze: 2450,
  });
});
