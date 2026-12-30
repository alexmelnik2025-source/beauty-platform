import { describe, expect, it } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { bookingLinkLabels } from '../src/screens/bookingLinkLabels';
import { newSalonLabels } from '../src/screens/newSalonLabels';

describe.each([
  ['pl', 'Podpowiedź', 'Kopiuj'],
  ['en', 'Help', 'Copy'],
  ['uk', 'Підказка', 'Копіювати'],
  ['ru', 'Подсказка', 'Копировать'],
] as const)('salon labels in %s', (locale, help, copy) => {
  it('provides both name prompts, help, zone and validation messages', () => {
    expect(newSalonLabels[locale]).toEqual({
      orgName: expect.stringMatching(/\S/),
      locationName: expect.stringMatching(/\S/),
      help,
      zone: expect.stringMatching(/\S/),
      badZone: expect.stringMatching(/\S/),
      badCurrency: expect.stringMatching(/\S/),
    });
  });

  it('provides the copy action, sharing feedback and embed instructions', () => {
    expect(bookingLinkLabels(DICTIONARIES[locale])).toEqual({
      copy,
      shared: expect.stringMatching(/\S/),
      cancelled: expect.stringMatching(/\S/),
      manual: expect.stringMatching(/\S/),
      embedHint: expect.stringMatching(/\S/),
    });
  });
});
