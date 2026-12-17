import { expect, type Page } from '@playwright/test';

export async function dragStaff(page: Page, from: string, to: string) {
  const box = await page
    .getByRole('button', { name: from, exact: true })
    .locator('..')
    .getByText('≡', { exact: true })
    .boundingBox();
  const dest = await page.getByRole('button', { name: to, exact: true }).boundingBox();
  if (!box || !dest) throw new Error('Missing staff row');
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + box.height / 2);
  await page.mouse.down();
  // Hold past the 450 ms pickup threshold.
  await page.waitForTimeout(550);
  await page.mouse.move(x, dest.y + dest.height / 2 + (dest.y > box.y ? 12 : -12), { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole('heading', { name: 'Grafik zespołu' })).toBeVisible();
}
