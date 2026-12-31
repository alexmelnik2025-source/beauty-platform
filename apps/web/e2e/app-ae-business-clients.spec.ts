import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, LANGUAGE_NAMES } from '../../mobile-business/src/i18n';
import { expectAuditTextFits, installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
const org = '**/v1/organizations/org';
const tag = 'VIP'.repeat(10);
const client = {
  id: 'ae',
  name: 'W'.repeat(60),
  email: 'a'.repeat(55) + '@example.org',
  phone: '+48600100200',
  tags: [tag],
};

async function checkTarget(control: Locator) {
  await expectAuditTextFits(control);
  const box = (await control.boundingBox())!;
  // Scaled layouts give 43.99994 for a 44 point control.
  expect(Math.round(Math.min(box.width, box.height) * 100) / 100).toBeGreaterThanOrEqual(44);
}

for (const [width, role, locale] of [
  [320, 'owner', 'uk'],
  [320, 'staff', 'en'],
  [390, 'owner', 'ru'],
  [390, 'staff', 'pl'],
] as const) {
  test.describe(role + ' ' + locale + ' ' + width, () => {
    test.use({ locale, viewport: { width, height: 700 }, isMobile: true, hasTouch: true });
    test('clients at 130%: empty lists, long labels and field errors', async ({ page }) => {
      const t = DICTIONARIES[locale],
        c = t.clients,
        k = t.clientCard;
      await installAuditSession(page, role, { frontDesk: true });
      const reply = (path: string, json: unknown) =>
        page.route(org + path, (r) => r.fulfill({ json }));
      await reply('/customers/tags', { tags: [{ tag, clients: 1 }] });
      await page.route(org + '/customers?*', (r) => {
        const params = new URL(r.request().url()).searchParams;
        return r.fulfill({
          json: params.get('search') === 'W' && !params.has('tag') ? [client] : [],
        });
      });
      await reply('/customers/ae', {
        ...client,
        version: 1,
        locale,
        visits: [],
        summary: { lastVisitAt: null },
        products: { purchases: [], totals: [] },
        note: null,
        marketingConsent: null,
      });
      await reply('/loyalty/accounts/ae', {
        customer: { id: 'ae' },
        balance: 1,
        lifetimeEarned: 1,
        coupons: [],
        transactions: [],
      });
      await reply('/loyalty/program', { enabled: true });
      await page.route(org + '/loyalty/accounts/ae/adjustments', (r) =>
        r.fulfill({ status: 409, json: { error: { code: 'LOYALTY_NOT_ENOUGH' } } }),
      );
      await page.goto(preview());
      await page.getByRole('tab', { name: c.open, exact: true }).click();
      const title = page.getByRole('heading', { name: c.title, exact: true });
      const font = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const base = await font();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await font()).toBeCloseTo(base * 1.3, 1);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const field = (name: string) => page.getByLabel(name, { exact: true });
      const hint = (text: string) => expectAuditTextFits(page.getByText(text, { exact: true }));
      await hint(c.emptyHint);
      await button(k.add).click();
      await checkTarget(button(LANGUAGE_NAMES.uk));
      await button(k.create).click();
      await expect(field(k.name)).toHaveAccessibleDescription('! ' + k.badName);
      await expect(field(k.name)).toBeFocused();
      await field(k.name).fill('Anna');
      await button(k.create).click();
      await expect(field(k.phone)).toHaveAccessibleDescription('! ' + k.badPhone);
      await button(k.cancel).click();
      await button(c.filters + ' (0)').click();
      const chip = page.getByRole('radio', { name: tag + ' · 1' });
      await checkTarget(chip);
      await chip.click();
      await expect(chip).toBeChecked();
      await button(c.showResults + ' (0)').click();
      await hint(c.filtersHint);
      await button(tag + ' ×').click();
      await hint(c.emptyHint);
      await field(c.search).fill('zzz');
      await hint(c.searchHint);
      await field(c.search).fill('W');
      const row = button(c.card + ': ' + client.name);
      await checkTarget(row);
      await row.click();
      await expectAuditTextFits(page.getByRole('heading', { name: client.name }));
      if (role === 'staff') {
        await expect(button('🎂 ' + c.birthdayAdd)).toHaveCount(0);
        return;
      }
      await button('🎂 ' + c.birthdayAdd).click();
      await field(c.birthdayDay).fill('31');
      await field(c.birthdayMonth).fill('13');
      await button(c.save).click();
      await expect(field(c.birthdayMonth)).toHaveAccessibleDescription('! ' + c.birthdayInvalid);
      await expect(field(c.birthdayMonth)).toBeFocused();
      await field(c.birthdayMonth).fill('4');
      await button(c.save).click();
      await expect(field(c.birthdayDay)).toHaveAccessibleDescription('! ' + c.birthdayInvalid);
      await expect(field(c.birthdayMonth)).toHaveAccessibleDescription('');
      await button(c.cancel).click();
      await button(t.navigation.more).click();
      const b = c.bonus;
      await button(b.adjustOpen).click();
      await field(b.adjustPoints).fill('-5');
      await field(b.adjustReason).fill('Correction');
      await button(b.adjust).click();
      await expect(field(b.adjustPoints)).toHaveAccessibleDescription('! ' + b.notEnough);
      await expect(field(b.adjustPoints)).toBeFocused();
      await field(b.adjustPoints).fill('-1');
      await expect(field(b.adjustPoints)).toHaveAccessibleDescription('');
    });
  });
}

test.describe('Client list pagination', () => {
  test.use({ locale: 'pl-PL', viewport: { width: 390, height: 844 }, isMobile: true });
  test('keeps the first page available and appends the remaining clients', async ({ page }) => {
    const c = DICTIONARIES.pl.clients;
    await installAuditSession(page, 'owner');
    const clients = Array.from({ length: 105 }, (_, i) => ({
      id: String(i),
      name: 'AE ' + i,
      phone: '+48601000' + String(i).padStart(3, '0'),
    }));
    await page.route(org + '/customers?*', (route) => {
      const offset = Number(new URL(route.request().url()).searchParams.get('offset'));
      return route.fulfill({ json: clients.slice(offset, offset + 50) });
    });
    await page.goto(preview());
    await page.getByRole('tab', { name: c.open, exact: true }).click();
    const rows = page.getByRole('button').filter({ hasText: /AE \d+/ });
    const more = page.getByRole('button', { name: c.more, exact: true });
    await expect(rows).toHaveCount(50);
    await more.click();
    await expect(rows).toHaveCount(100);
    await more.click();
    await expect(rows).toHaveCount(105);
    await expect(rows.last()).toContainText('AE 104');
    await expect(more).toHaveCount(0);
  });
});
