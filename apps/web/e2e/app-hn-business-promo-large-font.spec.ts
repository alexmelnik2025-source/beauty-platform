import { expect, test, type Page } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';
import { promoWords } from '../../mobile-business/src/promoWords';

const url = useAuditPreview();
const w = promoWords.pl;
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
});

test('long promo code and amount fit at double text size with a docked keyboard', async ({
  page,
}) => {
  const service = 'Koloryzacja włosów z modelowaniem';
  const promo = {
    id: 'one',
    code: 'W'.repeat(20),
    percent: null,
    amountGrosze: 9999999,
    serviceIds: ['cut'],
    validUntil: '2027-10-31',
    version: 1,
    uses: 1234,
    status: 'active',
  };
  const path = base + '/promo-codes';
  await page.route(base + '/happy-hours', (r) => r.fulfill({ json: { rules: [] } }));
  await page.route(base + '/services', (r) =>
    r.fulfill({ json: [{ id: 'cut', name: service, active: true }] }),
  );
  await page.route(path, (r) =>
    r.fulfill({ json: r.request().method() === 'POST' ? [promo] : [] }),
  );
  await page.route(path + '/one/stop', (r) =>
    r.fulfill({ json: [{ ...promo, status: 'stopped' }] }),
  );
  await openAuditSalon(page, url());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await button(page, pl.happyHours.open).click();
  const heading = page.getByRole('heading', { name: pl.happyHours.title, exact: true });
  const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await button(page, w.title).click();
  await button(page, '+ ' + w.add).click();
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  const fits = async (name: string) => {
    const input = field(name);
    await expect(input).toBeFocused();
    await expect(input).toBeInViewport({ ratio: 1 });
    expect(
      await input.evaluate((el) => [
        el.scrollWidth - el.clientWidth,
        el.scrollHeight - el.clientHeight,
      ]),
    ).toEqual([0, 0]);
  };
  await field(w.code).fill(promo.code);
  await page.setViewportSize({ width: 320, height: 400 });
  await fits(w.code);
  await button(page, 'zł').click();
  await field(w.discount).fill('99999,99');
  await fits(w.discount);
  await button(page, w.all).click();
  const choice = page.getByRole('checkbox', { name: service });
  await expectAuditTextFits(choice);
  await choice.click();
  await button(page, w.forever).click();
  await field(w.until).fill(promo.validUntil);
  await fits(w.until);
  const post = page.waitForRequest(path);
  await button(page, pl.happyHours.save).click();
  expect((await post).postDataJSON()).toMatchObject({
    code: promo.code,
    amountGrosze: promo.amountGrosze,
    validUntil: promo.validUntil,
    serviceIds: ['cut'],
  });
  await page.setViewportSize({ width: 320, height: 740 });
  const row = page.getByRole('button', { name: /WWWW/ });
  await expect(row).toContainText('99 999,99 zł');
  await expectAuditTextFits(row);
  await row.click();
  await expect(field(w.discount)).toHaveValue('99999,99');
  await expectAuditTextFits(button(page, service));
  await button(page, w.stop).click();
  await expectAuditTextFits(page.getByText(promo.code, { exact: true }));
  await expectAuditTextFits(page.getByText(w.confirm));
  await button(page, w.stop).click();
  await expect(row).toBeDisabled();
  await expectAuditTextFits(row);
});
