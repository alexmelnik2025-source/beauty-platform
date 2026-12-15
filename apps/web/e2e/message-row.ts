import type { Page } from '@playwright/test';

/** Open the editor using the row's title, independent of its saved timing. */
export async function openMessageRow(page: Page, title: string) {
  await page.getByRole('button', { name: title + ' — ', expanded: false }).click();
}
