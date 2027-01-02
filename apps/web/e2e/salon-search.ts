import type { Locator, Page } from '@playwright/test';
import { found } from './client-search-fixture';

/** The words are a salon's name: the search answers so, and the app lists the salons themselves. */
export const mockSalonNames = (page: Page) =>
  page.route('**/v1/public/offers/search', (route) =>
    route.fulfill({ json: found([], { searchedFor: 'salon', understoodSkills: [] }) }),
  );

/** Typing only suggests; the search starts with "Szukaj" on the keyboard. */
export async function searchFor(field: Locator, text: string) {
  await field.fill(text);
  await field.press('Enter');
}
