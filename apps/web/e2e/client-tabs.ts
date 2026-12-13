import type { Page } from '@playwright/test';
import { appLocale, DICTIONARIES } from '../../mobile-client/src/i18n';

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
