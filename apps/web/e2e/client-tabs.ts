import type { Page } from '@playwright/test';
import { appLocale, DICTIONARIES } from '../../mobile-client/src/i18n';
import { visitCardWords } from '../../mobile-client/src/screens/visitCardWords';

export async function openClientTab(page: Page, tab: 'home' | 'market' | 'visits' | 'profile') {
  await page.getByRole('tablist').first().waitFor();
  const t = DICTIONARIES[appLocale((await page.locator('html').getAttribute('lang')) ?? 'pl')];
  const label = { ...t.navigation, visits: t.appTitle, profile: t.visits.profile }[tab];
  await page.getByRole('tab', { name: label, exact: true }).click();
}

export async function openVisitsSignIn(page: Page) {
  await openClientTab(page, 'visits');
  const t = DICTIONARIES[appLocale((await page.locator('html').getAttribute('lang')) ?? 'pl')];
  await page.getByRole('button', { name: t.signIn.confirm, exact: true }).click();
}

/** The wishes of a visit have their own page behind the "Wishes · …" line. */
export async function openVisitWishes(page: Page) {
  const locale = appLocale((await page.locator('html').getAttribute('lang')) ?? 'pl');
  await page
    .getByRole('button', { name: new RegExp(`^${visitCardWords[locale].wishes}: `) })
    .click();
}
