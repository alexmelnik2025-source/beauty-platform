import { expect, test, type Page } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { loyaltyResultsWords } from '../../mobile-business/src/loyaltyResultsWords';
import { pl } from '../../mobile-business/src/locales/pl';

/** N16: "Wyniki" of the bonus program (docs/vibni/bonusy-9-programma.png, on the right). */
const preview = useAuditPreview();
const w = loyaltyResultsWords.pl;
const path = '**/v1/organizations/org/loyalty/';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const results = {
  from: '2026-10-02',
  to: '2027-01-02',
  wholeSalon: true,
  currencies: [
    {
      currency: 'PLN',
      issuedGrosze: 643_500,
      spentGrosze: 412_000,
      expiredGrosze: 31_000,
      heldGrosze: 598_000,
      revenueGrosze: 25_750_000,
      costPercent: 1.6,
    },
  ],
  returns: {
    days: 60,
    from: '2026-08-03',
    to: '2026-11-03',
    withBonuses: { clients: 25, returned: 17, percent: 68 },
    withoutBonuses: { clients: 0, returned: 0, percent: null },
  },
};

async function open(page: Page, role: 'owner' | 'manager') {
  await installAuditSession(page, role);
  const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
  await reply('**' + auditBase + '/services', []);
  await reply('**' + auditBase + '/products', { products: [] });
  await reply(path + 'program', { enabled: true, version: 1, cashbackPercent: 5, earnRules: [] });
  await reply(path + 'transactions?*', []);
  await reply(path + 'bonus-rules', { rules: [] });
  await reply(path + 'tiers', { basis: 'visits', periodDays: 365, tiers: [] });
  await openAuditSalon(page, preview());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await button(page, pl.loyalty.open).click();
}

for (const [width, scale] of [
  [390, 100],
  [320, 200],
] as const)
  test.describe(`${width}px at ${scale}%`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test('the owner reads the results, period by period', async ({ page }) => {
      await open(page, 'owner');
      const asked: string[] = [];
      await page.route(path + 'results?*', (r) => {
        asked.push(new URL(r.request().url()).searchParams.get('months')!);
        return r.fulfill({ json: results });
      });
      if (scale > 100)
        await page.addStyleTag({
          content: `* { -webkit-text-size-adjust: ${scale}% !important }`,
        });
      await button(page, w.row).click();
      await expect(page.getByRole('heading', { name: w.title, exact: true })).toBeVisible();
      const money = page.getByRole('group', { name: 'PLN', exact: true });
      await expect(money).toContainText(/Rozdano6\s?435\s*zł.*Wydano4\s?120\s*zł/);
      await expect(money).toContainText(/Klienci mają teraz.*5\s?980\s*zł/);
      await expect(money).toContainText(/Program kosztował.*1,6%/);
      await expect(page.getByText('68% · 17/25')).toBeVisible();
      await expect(page.getByText(w.nobody)).toBeVisible();
      await expect(page.getByText(w.notProof)).toBeVisible();
      await expect(button(page, w.quarter)).toHaveAttribute('aria-pressed', 'true');
      await expectAuditTextFits(money);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
      if (process.env.N16_SHOTS)
        await page.screenshot({ path: `${process.env.N16_SHOTS}/n16-${width}.png` });
      await button(page, w.year).click();
      await expect.poll(() => asked).toEqual(['3', '12']);
      await button(page, '‹ ' + pl.loyalty.title).click();
      await expect(button(page, w.row)).toBeVisible();
    });
  });
