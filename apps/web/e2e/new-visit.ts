import { expect, type Page } from '@playwright/test';
import type { Dictionary } from '../../mobile-business/src/i18n';

type Words = Dictionary['newVisit'];
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** The one-line summary a chosen time folds into: "✓ Pt., 15 stycznia · 10:00". */
export function chosenTime(page: Page, n: Words, time: string) {
  return page
    .getByRole('group', { name: n.time, exact: true })
    .getByText(new RegExp(`^✓ .* · ${time.replace(/[()+]/g, '\\$&')}$`));
}

/** An owner or manager looks the client up first; "+ New client" opens the contact fields. */
export async function openNewClient(page: Page, n: Words, typed: string) {
  await page.getByRole('textbox', { name: n.search, exact: true }).fill(typed);
  await button(page, n.addClient).click();
  await expect(page.getByRole('textbox', { name: n.name, exact: true })).toBeVisible();
}

export async function openDetails(page: Page, n: Words) {
  await button(page, n.more).or(button(page, n.moreNote)).click();
}

export async function openOtherTime(page: Page, n: Words) {
  await button(page, n.otherTime).click();
}
