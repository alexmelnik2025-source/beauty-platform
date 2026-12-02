import type { Page } from '@playwright/test';

/** The card keys of the settings pages (`?s=…`) by the start of their titles. */
const CARD_KEYS: [string, string][] = [
  ['Rezerwacje online', 'booking'],
  ['Salon', 'salon'],
  ['Pytania przy rezerwacji', 'wishes'],
  ['Powiadomienia dla klientów', 'rebook'],
  ['Instagram i Twoja strona', 'share'],
  ['Regulamin i prywatność', 'legal'],
];

/**
 * Task Q6: settings in the cabinet are lists of sections; each opens its own card (on a computer
 * the list stays on the left). Since 28.11.2026 the cards are on two pages — «Rezerwacje online»
 * (`/app/online-booking`) and «Dane salonu» (`/app/settings`). A card of the other page is opened
 * by its address (`?s=salon`) on the same page, as a link would — unsaved changes stay in the
 * form. Opens the section whose title starts with `title`.
 */
export async function openSettingsCard(page: Page, title: string): Promise<void> {
  const nav = page.locator('.settings-nav');
  await nav.waitFor();
  const button = nav.getByRole('button', { name: new RegExp(`^${title}`) });
  if ((await button.count()) > 0) {
    await button.click();
  } else {
    const key = CARD_KEYS.find(([start]) => title.startsWith(start))?.[1];
    if (!key) throw new Error(`No settings card "${title}"`);
    await page.evaluate((s) => {
      const url = new URL(window.location.href);
      url.searchParams.set('s', s);
      window.history.pushState(window.history.state, '', url);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, key);
  }
  await page.locator('.settings-card h2', { hasText: title }).first().waitFor();
}
