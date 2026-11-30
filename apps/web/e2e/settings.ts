import type { Page } from '@playwright/test';

/**
 * Task Q6: settings in the cabinet are lists of sections; each opens its own card (on a computer
 * the list stays on the left). Since 28.11.2026 the cards are on two pages — «Rezerwacje online»
 * (`/app/online-booking`) and «Dane salonu» (`/app/settings`); a card that is on the other page
 * is opened there. Opens the section whose title starts with `title`.
 */
export async function openSettingsCard(page: Page, title: string): Promise<void> {
  const nav = page.locator('.settings-nav');
  await nav.waitFor();
  const button = () => nav.getByRole('button', { name: new RegExp(`^${title}`) });
  if ((await button().count()) === 0) {
    const url = new URL(page.url());
    url.pathname = url.pathname.replace(/\/app\/(settings|online-booking)$/, (_, hub: string) =>
      hub === 'settings' ? '/app/online-booking' : '/app/settings',
    );
    url.search = '';
    await page.goto(url.toString());
    await nav.waitFor();
  }
  await button().click();
  await page.locator('.settings-card h2', { hasText: title }).first().waitFor();
}
