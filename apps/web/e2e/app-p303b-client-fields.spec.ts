import { expect, test } from '@playwright/test';
import { DICTIONARIES, LANGUAGE_NAMES } from '../../mobile-business/src/i18n';
import { installAuditSession, openAuditSalon, useAuditPreview } from './audit-business';

const url = useAuditPreview();
const t = DICTIONARIES.pl;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true });

test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.route('**/v1/organizations/org/customers?*', (route) => route.fulfill({ json: [] }));
  await openAuditSalon(page, url());
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await page.getByRole('tab', { name: t.clients.open, exact: true }).click();
});

test('the filter dialog announces its title and starts on the close button', async ({ page }) => {
  await page.getByRole('button', { name: t.clients.filters + ' (0)' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName(t.clients.filters);
  const close = dialog.getByRole('button', { name: t.clientCard.cancel, exact: true });
  await expect(close).toBeFocused();
  await expect(close).toBeInViewport({ ratio: 1 });
  await page.touchscreen.tap(160, 12);
  await expect(dialog).toHaveCount(0);
});

test('empty contact fields and language choices stay usable at 200%', async ({ page }) => {
  const k = t.clientCard;
  await page.getByRole('button', { name: k.add, exact: true }).click();
  const languages = page.getByRole('group', { name: k.language, exact: true });
  for (const label of [k.name, k.phone, k.email]) {
    const field = page.getByRole('textbox', { name: label, exact: true });
    await expect(field).toHaveValue('');
  }
  for (const name of Object.values(LANGUAGE_NAMES)) {
    const option = languages.getByRole('button', { name, exact: true });
    await option.scrollIntoViewIfNeeded();
    await expect(option).toBeInViewport({ ratio: 1 });
    const box = await option.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await option.tap();
    await expect(option).toHaveAttribute('aria-pressed', 'true');
  }
});
