import { expect, test, type Page } from '@playwright/test';
import { expectAuditTextFits, installAuditSession, useAuditPreview } from './audit-business';
import { DICTIONARIES } from '../../mobile-business/src/i18n';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });

async function failNextWrite(page: Page, key: string) {
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await page.evaluate((target) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === target) {
        Storage.prototype.setItem = write;
        throw new DOMException('Storage full', 'QuotaExceededError');
      }
      write.call(this, key, value);
    };
  }, key);
}

for (const screen of ['sign-in', 'menu']) {
  test(`language change warns when it only applies to this session on ${screen}`, async ({
    page,
  }) => {
    if (screen === 'menu') await installAuditSession(page, 'staff');
    await page.goto(preview());
    const key = 'beauty.business.locale';
    await failNextWrite(page, key);
    if (screen === 'menu')
      await page.getByRole('tab', { name: DICTIONARIES.pl.navigation.more, exact: true }).click();
    await page.getByRole('button', { name: /^Język:/ }).click();
    await page.getByRole('button', { name: /^EN ·/ }).click();
    const warning = page.getByRole('alert').filter({ hasText: 'Language not saved' });
    await expectAuditTextFits(warning);
    await page.getByRole('button', { name: /^Language:/ }).click();
    await page.getByRole('button', { name: /^PL ·/ }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe('pl');
  });
}

test('calendar filter stays usable and reports a failed save', async ({ page }) => {
  await installAuditSession(page, 'staff');
  await page.goto(preview());
  const key = 'beauty.business.ownCalendar.user.loc';
  await failNextWrite(page, key);
  const scope = page.getByTestId('calendar-scope');
  async function choose(name: string) {
    await scope.click();
    await page.getByTestId('calendar-scope-sheet').getByRole('radio', { name }).click();
    await expect(scope).toContainText(name);
  }
  const { myCalendar, allStaff } = DICTIONARIES.pl.navigation;
  await choose(myCalendar);
  const warning = page.getByRole('alert').filter({ hasText: 'Nie zapisano filtra' });
  await expectAuditTextFits(warning);
  await choose(allStaff);
  await expect(warning).toHaveCount(0);
  await choose(myCalendar);
  await expect(warning).toHaveCount(0);
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe('1');
});
