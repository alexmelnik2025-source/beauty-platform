import { expect, test } from '@playwright/test';
import type { LoyaltyProgramSave } from '../../mobile-business/src/api';
import { pl } from '../../mobile-business/src/locales/pl';
import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  scaleAuditText,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
const loyalty = '**/v1/organizations/org/loyalty';
const l = pl.loyalty;

test.use({ viewport: { width: 320, height: 800 }, isMobile: true, hasTouch: true });

test('owner enables loyalty, reconciles conflicting edits, retries and discards a later draft', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase + '/products', (r) => r.fulfill({ json: { products: [] } }));
  await page.route(loyalty + '/transactions?*', (r) => r.fulfill({ json: [] }));
  await page.route(loyalty + '/tiers', (r) =>
    r.fulfill({ json: { basis: 'visits', periodDays: 90, tiers: [] } }),
  );
  await page.route(loyalty + '/bonus-rules', (r) => r.fulfill({ json: { rules: [] } }));

  let program: LoyaltyProgramSave = {
    enabled: false,
    version: 1,
    cashbackPercent: 5,
    spendPercent: 30,
  };
  const writes: LoyaltyProgramSave[] = [];
  let failure: 401 | 409 | 500 | 'offline' | undefined = 401;
  await page.route(loyalty + '/program', async (route) => {
    const request = route.request();
    if (request.method() === 'PUT') {
      const body: LoyaltyProgramSave = request.postDataJSON();
      writes.push(body);
      const status = failure;
      failure = undefined;
      if (status === 'offline') return route.abort('internetdisconnected');
      if (status === 409) {
        // Another manager changed only the spending cap.
        program = { ...program, spendPercent: 45, version: program.version + 1 };
      }
      if (status) return route.fulfill({ status, json: { error: { message: 'Save failed' } } });
      program = { ...program, ...body, version: program.version + 1 };
    }
    await route.fulfill({ json: { ...program, earnRules: [] } });
  });

  await openAuditSalon(page, preview());
  await openBusinessMenu(page, l.open);
  const heading = page.getByRole('heading', { name: l.title, exact: true });
  await scaleAuditText(page, heading);
  await expectAuditTextFits(heading);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const save = button(l.rulesSave);
  const enabled = page.getByRole('switch', { name: l.on, exact: true });
  const rate = page.getByLabel(l.cashback, { exact: true });
  const cap = page.getByLabel(l.spendCap, { exact: true });
  const saved = page.getByRole('status');

  await page.getByRole('switch', { name: l.off, exact: true }).tap();
  await expect(enabled).toBeChecked();
  expect(writes).toHaveLength(0);
  const refresh = page.waitForResponse('**/v1/auth/refresh');
  await save.tap();
  expect((await refresh).ok()).toBe(true);
  await expect(saved).toHaveText(l.rulesSaved);
  expect(writes).toHaveLength(2);
  expect(writes[0]).toMatchObject({ enabled: true, version: 1, cashbackPercent: 5 });
  expect(writes[1]).toEqual(writes[0]);

  await button(loyaltyWords.pl.cap).tap();
  await rate.fill('12');
  failure = 409;
  await save.tap();
  await expect(page.getByText(l.conflict)).toBeVisible();
  await expect(cap).toHaveValue('45');
  await expect(rate).toHaveValue('12');
  expect(writes[2]).toMatchObject({ version: 2, spendPercent: 30, cashbackPercent: 12 });

  failure = 'offline';
  await save.tap();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(rate).toHaveValue('12');
  expect(writes[3]).toMatchObject({
    enabled: true,
    version: 3,
    spendPercent: 45,
    cashbackPercent: 12,
  });

  failure = 500;
  await save.tap();
  await expect(page.getByText(pl.error.generic)).toBeVisible();
  await expect(rate).toHaveValue('12');
  await expect(cap).toHaveValue('45');
  await save.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(saved).toHaveText(l.rulesSaved);
  await expect(page.getByText(pl.error.generic)).toHaveCount(0);
  expect(writes.slice(4)).toEqual([writes[3], writes[3]]);

  await button(loyaltyWords.pl.cap).tap();
  await rate.fill('25');
  await enabled.tap();
  await button(l.back).tap();
  await openBusinessMenu(page, l.open);
  await expect(rate).toHaveValue('25');
  await expect(page.getByRole('switch', { name: l.off, exact: true })).not.toBeChecked();
  expect(writes).toHaveLength(6);

  await button(l.cancel).tap();
  await button(l.back).tap();
  await openBusinessMenu(page, l.open);
  await expect(enabled).toBeChecked();
  await button(loyaltyWords.pl.cap).tap();
  await expect(rate).toHaveValue('12');
  await expect(cap).toHaveValue('45');
  expect(writes).toHaveLength(6);
});
