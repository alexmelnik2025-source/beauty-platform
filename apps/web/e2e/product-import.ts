import type { Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { importWords } from '../../mobile-business/src/screens/importWords';

export function openImport(page: Page, locale: keyof typeof importWords) {
  return page.getByRole('button', { name: importWords[locale].entry, exact: true }).click();
}
export function backToSettings(page: Page, locale: keyof typeof importWords) {
  return page
    .getByRole('button', {
      name: '‹ ' + DICTIONARIES[locale].navigation.shopSettingsTab,
      exact: true,
    })
    .click();
}
