import type { Locator, Page } from '@playwright/test';
import type { Locale } from '../../mobile-client/src/api';
import { waitlistWords } from '../../mobile-client/src/screens/waitlistWords';

export function windowControls(scope: Page | Locator, locale: Locale = 'pl') {
  const words = waitlistWords[locale];
  const button = (name: string) => scope.getByRole('button', { name, exact: true });
  return {
    toggle: scope.getByRole('switch', { name: words.toggle, exact: true }),
    from: button(words.from),
    to: button(words.to),
    error: '! ' + words.invalid,
    async pick(end: 'from' | 'to', value: string) {
      await button(words[end]).click();
      await button(words[end] + ' ' + value).click();
    },
  };
}
