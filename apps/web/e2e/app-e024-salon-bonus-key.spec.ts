import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { expectAuditTextFits, installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});
test('one balance adjustment survives a lost reply and an in-flight retry', async ({ page }) => {
  const locale = 'pl';
  const t = DICTIONARIES[locale],
    c = t.clients,
    b = c.bonus;
  const org = '**/v1/organizations/org';
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await installAuditSession(page, 'owner', { frontDesk: true });
  const client = { id: 'cv', name: 'Anna', tags: [], email: null, phone: null };
  const reply = (path: string, json: unknown) => page.route(org + path, (r) => r.fulfill({ json }));
  await reply('/customers/tags', { tags: [] });
  await reply('/customers?*', [client]);
  await reply('/customers/cv', {
    ...client,
    version: 1,
    locale,
    visits: [],
    summary: { lastVisitAt: null },
    products: { purchases: [], totals: [] },
    note: null,
    marketingConsent: null,
  });
  await reply('/loyalty/program', { enabled: true });
  const path = org + '/loyalty/accounts/cv';
  const account = {
    customer: { id: client.id },
    balance: 5,
    lifetimeEarned: 5,
    coupons: [],
    transactions: [],
  };
  const keys: (string | undefined)[] = [];
  const applied = new Set<string>();
  await page.route(path + '/adjustments', (r) => {
    const key = r.request().headers()['idempotency-key'];
    keys.push(key);
    const { points } = r.request().postDataJSON();
    if (keys.length === 2)
      return r.fulfill({ status: 409, json: { error: { code: 'REQUEST_IN_PROGRESS' } } });
    if (!key || !applied.has(key)) {
      account.balance += points;
      if (key) applied.add(key);
    }
    // The first write is committed but the account read still shows the old balance.
    if (keys.length === 1) return r.abort('connectionreset');
    return r.fulfill({ json: account });
  });
  await page.route(path, (r) => r.fulfill({ json: { ...account, balance: 5 } }));
  await page.goto(url());
  await page.getByRole('tab', { name: c.open, exact: true }).click();
  await button(c.card + ': ' + client.name).click();
  await button(t.navigation.more).click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const form = page.getByTestId('bonus-adjust');
  async function enter() {
    await button(b.adjustOpen).click();
    await form.getByLabel(b.adjustPoints).fill('-1,5');
    await form.getByLabel(b.adjustReason).fill('Correction');
  }
  await enter();
  await page.setViewportSize({ width: 320, height: 400 });
  const save = button(b.adjust);
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(form);
  await save.click();
  await expect(form.getByRole('alert')).toContainText(t.offline.title);
  await expect(save).toBeEnabled();
  await form.getByLabel(b.adjustPoints).fill('-1.50');
  await save.click();
  await expect(form.getByRole('alert')).toBeVisible();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(form).toHaveCount(0);
  expect(account.balance).toBe(3.5);
  expect(keys[0]).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
  expect(keys).toEqual([keys[0], keys[0], keys[0]]);
  await enter();
  await save.click();
  await expect(form).toHaveCount(0);
  expect(keys[3]).toBeTruthy();
  expect(keys[3]).not.toBe(keys[0]);
  expect(account.balance).toBe(2);
});
