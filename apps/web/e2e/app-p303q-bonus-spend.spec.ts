import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { expectAuditTextFits, installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});
test('coupon confirmation stays locked and reports a verified cancellation after a lost reply', async ({
  page,
}) => {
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
  const coupon = {
    id: 'one',
    name: 'Voucher',
    code: 'ABC123',
    status: 'active',
    version: 1,
    expiresAt: null,
  };
  await page.route(path, (r) =>
    r.fulfill({
      json: {
        customer: { id: client.id },
        balance: 5,
        lifetimeEarned: 5,
        coupons: [coupon],
        transactions: [],
      },
    }),
  );
  let writes = 0;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(org + '/loyalty/coupons/one/cancel', async (r) => {
    writes++;
    await pending;
    coupon.status = 'cancelled';
    await r.abort('connectionreset');
  });
  await page.goto(url());
  await page.getByRole('tab', { name: c.open, exact: true }).click();
  await button(c.card + ': ' + client.name).click();
  await button(t.navigation.more).click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await button(b.adjustOpen).click();
  const form = page.getByTestId('bonus-adjust');
  await button(b.adjust).click();
  await expect(form.getByRole('alert')).toContainText(b.problem.points);
  await form.getByLabel(b.adjustPoints).fill('1');
  await button(b.adjust).click();
  await expect(form.getByRole('alert')).toContainText(b.problem.reason);
  await expectAuditTextFits(form);
  await form.getByRole('button', { name: b.cancel, exact: true }).click();
  const row = page.getByTestId('bonus-coupon');
  await button(fill(b.cancelOne, { code: coupon.code })).click();
  await expectAuditTextFits(row);
  const yes = button(b.cancelYes);
  const no = row.getByRole('button', { name: b.no, exact: true });
  for (const control of [yes, no]) {
    const box = await control.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await yes.evaluate((node: HTMLElement) => {
    node.click();
    node.click();
  });
  await expect.poll(() => writes).toBe(1);
  await expect.soft(no).toBeDisabled();
  release();
  await expect(row).toHaveCount(0);
  await expect(page.getByText(b.cancelled, { exact: true })).toBeVisible();
  expect(writes).toBe(1);
});
