import type { Page } from '@playwright/test';

/** Start a translated-screen scenario with its configured language already selected. */
export async function seedBusinessLocale(page: Page) {
  await page.addInitScript(() => {
    const key = 'beauty.business.locale';
    if (localStorage.getItem(key) === null) {
      localStorage.setItem(key, navigator.language.split('-')[0]!);
    }
  });
}
