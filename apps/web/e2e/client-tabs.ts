import type { Locator, Page } from '@playwright/test';
import type { Locale } from '../../mobile-client/src/api';
import { appLocale, DICTIONARIES } from '../../mobile-client/src/i18n';
import { usedLabels } from '../../mobile-client/src/screens/usedLabels';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { visitCardWords } from '../../mobile-client/src/screens/visitCardWords';

export async function openClientTab(page: Page, tab: 'home' | 'market' | 'visits' | 'profile') {
  await page.getByRole('tablist').first().waitFor();
  const t = DICTIONARIES[appLocale((await page.locator('html').getAttribute('lang')) ?? 'pl')];
  const label = { ...t.navigation, visits: t.appTitle, profile: t.visits.profile }[tab];
  await page.getByRole('tab', { name: label, exact: true }).click();
}

/** "Bonusy" at the top of the wallet, which is a page of its own inside the profile. */
export const bonusesTab = (page: Page, locale: Locale) =>
  page.getByRole('tab', { name: walletWords[locale].bonuses, exact: true });

/** "‹ Profil": from the wallet back to the profile with its tiles and settings. */
/** With several salons the wallet is a list: the card of a salon opens its page. */
export async function openWalletSalon(page: Page, name: string) {
  await page.getByRole('region', { name, exact: true }).getByRole('button').click();
}

export async function closeWallet(page: Page, locale: Locale) {
  await page
    .getByRole('button', { name: DICTIONARIES[locale].visits.profile, exact: true })
    .click();
}

export async function openVisitsSignIn(page: Page) {
  await openClientTab(page, 'visits');
  const t = DICTIONARIES[appLocale((await page.locator('html').getAttribute('lang')) ?? 'pl')];
  await page.getByRole('button', { name: t.signIn.confirm, exact: true }).click();
}

/** "Odłóż" next to a product used at a visit: it opens the ways of getting it. */
export const putAside = (scope: Page | Locator, product: string, locale: Locale = 'pl') =>
  scope.getByRole('button', { name: `${usedLabels[locale].reserve}: ${product}`, exact: true });

/** The wishes of a visit have their own page behind the "Wishes · …" line. */
export async function openVisitWishes(page: Page) {
  const locale = appLocale((await page.locator('html').getAttribute('lang')) ?? 'pl');
  await page
    .getByRole('button', { name: new RegExp(`^${visitCardWords[locale].wishes}: `) })
    .click();
}
