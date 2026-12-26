import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
  expectAuditTextFits,
} from './audit-business';

const preview = useAuditPreview();
test.use({ locale: 'ru', viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
test('long salon details leave Save accessible at 200% text', async ({ page }) => {
  const t = DICTIONARIES.ru;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await installAuditSession(page, 'owner');
  await openAuditSalon(page, preview());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(t.navigation.settings).click();
  await button(t.navigation.salonDetails).click();
  const heading = page.getByRole('heading', { name: t.navigation.salonDetails, exact: true });
  const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(before * 2, 1);
  for (const [name, value, limit] of [
    [t.salon.name, 'Я'.repeat(120), 100],
    [t.salon.address, 'Рынок 1\nКорпус 2\nЭтаж 3', 200],
    [t.salon.description, 'д'.repeat(5000), 1000],
  ] as const) {
    const input = page.getByRole('textbox', { name, exact: true });
    await input.fill(value);
    await expect(input).toHaveValue(value.slice(0, limit));
    expect(await input.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  const save = button(t.salon.save);
  await expect(save).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(save);
  await save.click({ trial: true });
});
