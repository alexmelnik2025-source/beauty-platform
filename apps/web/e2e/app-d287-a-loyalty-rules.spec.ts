import { expect, test, type Page } from '@playwright/test';
import { auditBase, installAuditSession, openAuditSalon, useAuditPreview } from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';
import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';

const preview = useAuditPreview();
const l = pl.loyalty;
const w = loyaltyWords.pl;
const path = '**/v1/organizations/org/loyalty/';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

test('returning to loyalty keeps the newer cashback rate after a late save response', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
  await reply('**' + auditBase + '/services', []);
  await reply('**' + auditBase + '/products', { products: [] });
  await reply(path + 'transactions?*', []);
  const initial = { enabled: false, version: 1, cashbackPercent: 5, earnRules: [] };
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let current = initial;
  await page.route(path + 'program', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: current });
    const saved = { ...initial, ...route.request().postDataJSON(), version: 2 };
    // A colleague changes the rate after activation, before the first response arrives.
    current = { ...saved, version: 3, cashbackPercent: 9 };
    await waiting;
    await route.fulfill({ json: saved });
  });
  await openAuditSalon(page, preview());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await button(page, l.open).click();
  await page.getByRole('switch', { name: l.off, exact: true }).click();
  const sent = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/program'));
  await button(page, l.rulesSave).click();
  const request = await sent;
  const rate = button(page, w.change + ' · ' + w.general + ' · 9%');
  try {
    await button(page, l.back).click();
    await button(page, l.open).click();
    await expect(rate).toBeVisible();
  } finally {
    release();
  }
  await (await request.response())!.finished();
  await button(page, l.back).click();
  await button(page, l.open).click();
  await expect(rate).toBeVisible();
});
