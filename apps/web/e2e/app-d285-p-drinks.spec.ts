import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

test('replacing or removing a rejected drink photo clears its format warning', async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.goto(preview());
  const salon = await page.evaluate(async (path) => (await fetch(path)).json(), auditBase);
  await page.route('**' + auditBase, (route) =>
    route.fulfill({
      json: { ...salon, askDrink: true, drinkMenu: [{ id: 'tea', name: 'Tea', photoUrl: null }] },
    }),
  );
  let uploads = 0;
  await page.route('**' + auditBase + '/photos/drinks/tea', (route) => {
    if (++uploads <= 2)
      return route.fulfill({ status: 415, json: { error: { code: 'UNSUPPORTED_PHOTO' } } });
    return route.fulfill({ json: { url: '/v1/public/photos/tea' } });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const s = pl.salon;
  await openBusinessMenu(page, pl.navigation.settings);
  await button(s.questions).click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const q = pl.settings.questions;
  const open = () => button(q.drink + ': Tea').click();
  const done = () => button(pl.settings.done).click();
  async function pick(label: string, width: number) {
    const data = await page.evaluate((size) => {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      return canvas.toDataURL('image/jpeg').split(',')[1]!;
    }, width);
    const chooser = page.waitForEvent('filechooser');
    await button(label).click();
    await (
      await chooser
    ).setFiles({ name: 'tea.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') });
  }
  await open();
  await pick(q.addPhoto, 300);
  await expect(button(s.changeDrinkPhoto)).toBeVisible();
  await done();
  await button(s.save).click();
  const warning = page.getByText('! Tea: ' + s.drinkPhotoFormat, { exact: true });
  await expect(warning).toBeVisible();
  await open();
  await expect(page.getByText('! ' + s.drinkPhotoFormat, { exact: true })).toBeVisible();
  await pick(s.changeDrinkPhoto, 100);
  await expect(page.getByText(s.drinkPhotoFormat)).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: s.drinkName, exact: true })).toHaveValue('Tea');
  await done();
  await expect(warning).toHaveCount(0);
  await button(s.save).click();
  await expect(warning).toBeVisible();
  await open();
  await button(pl.staffProfile.photoRemove).click();
  await expect(page.getByText(s.drinkPhotoFormat)).toHaveCount(0);
  await pick(q.addPhoto, 50);
  await expect(button(s.changeDrinkPhoto)).toBeVisible();
  await done();
  await button(s.save).click();
  await expect(page.getByText(s.saved, { exact: true })).toBeVisible();
  expect(uploads).toBe(3);
});
