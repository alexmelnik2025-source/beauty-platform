import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { promoWords } from '../../mobile-business/src/promoWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const w = promoWords.pl;
const base = '**' + auditBase;
const path = base + '/promo-codes';
const code = {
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

for (const width of [320, 390]) {
  test.describe('F040 at ' + width, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test.beforeEach(async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.route(base + '/happy-hours', (r) => r.fulfill({ json: { rules: [] } }));
      await page.route(base + '/services', (r) => r.fulfill({ json: [] }));
      await openAuditSalon(page, url());
      await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
      await page.getByRole('button', { name: pl.happyHours.open, exact: true }).click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    });

    for (const stop of [true, false]) {
      test(
        'refreshes after a concurrent change during ' + (stop ? 'stop' : 'edit'),
        async ({ page }) => {
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          let writes = 0;
          const latest = { ...code, version: 2, percent: 35, status: stop ? 'stopped' : 'active' };
          await page.route(path, (r) => r.fulfill({ json: [writes ? latest : code] }));
          await page.route(path + '/one' + (stop ? '/stop' : ''), (r) => {
            writes++;
            return r.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
          });
          await button(w.title).click();
          const row = page.getByRole('button', { name: /ZIMA20/ });
          await row.click();
          if (stop) {
            await button(w.stop).click();
            await button(pl.happyHours.cancel).click();
            await button(w.stop).click();
          } else {
            await page.getByRole('textbox', { name: w.discount, exact: true }).fill('30');
          }
          await button(stop ? w.stop : pl.happyHours.save).click();
          await expect(row).toContainText('35 %');
          await expectAuditTextFits(page.getByText(pl.rights.changedMeanwhile, { exact: true }));
          if (stop) await expect(row).toBeDisabled();
          else {
            // The newer version is for reading: a tap on it keeps what was typed.
            await expect(row).toBeDisabled();
            await expect(page.getByRole('textbox', { name: w.discount, exact: true })).toHaveValue(
              '30',
            );
            await button('‹ ' + w.title).click();
            await row.click();
            await expect(page.getByRole('textbox', { name: w.discount, exact: true })).toHaveValue(
              '35',
            );
            await button('‹ ' + w.title).click();
          }
          expect(writes).toBe(1);
        },
      );
    }
    test('retries an offline list and returns from a new code to the empty list', async ({
      page,
    }) => {
      let reads = 0;
      await page.route(path, (r) =>
        ++reads === 1 ? r.abort('internetdisconnected') : r.fulfill({ json: [] }),
      );
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button(w.title).click();
      await page
        .getByTestId('offline-banner')
        .getByRole('button', { name: pl.offline.retry })
        .click();
      await expect(page.getByText(w.empty)).toBeVisible();
      await button('+ ' + w.add).click();
      await button('‹ ' + w.title).click();
      await expect(page.getByText(w.empty)).toBeVisible();
      expect(reads).toBe(2);
    });
  });
}
