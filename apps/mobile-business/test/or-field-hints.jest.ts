import { expect, it } from '@jest/globals';
import { DICTIONARIES, LOCALES } from '../src/i18n';

it.each(LOCALES)('keeps narrow-screen field hints short in %s', (locale) => {
  for (const hint of Object.values(DICTIONARIES[locale].fieldHints)) {
    expect(hint.trim().length).toBeGreaterThan(0);
    expect(hint.length).toBeLessThanOrEqual(14);
  }
});
