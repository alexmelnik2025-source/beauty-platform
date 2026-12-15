import { expect, it } from '@jest/globals';
import { LOCALES } from '../src/i18n';
import { allProfileSteps } from '../src/locales/salonProfileSteps';

it.each(LOCALES)('has a translated profile steps label for %s', (locale) => {
  const label = allProfileSteps[locale];
  expect(label).toMatch(/\S/);
  expect((label.match(/\{[^{}]+\}/g) ?? []).sort()).toEqual(
    (allProfileSteps.pl.match(/\{[^{}]+\}/g) ?? []).sort(),
  );
});
