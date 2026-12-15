import { describe, expect, it, jest } from '@jest/globals';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { bookingLinkLabels } from '../src/screens/bookingLinkLabels';
import { chipStyles } from '../src/screens/chipStyles';
import { newSalonLabels } from '../src/screens/newSalonLabels';
import { promotionStaffCopy } from '../src/screens/promotionStaffCopy';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

type Locale = (typeof LOCALES)[number];
const dictionaries: Record<string, (locale: Locale) => Record<string, string>> = {
  newSalonLabels: (locale) => newSalonLabels[locale],
  bookingLinkLabels: (locale) => bookingLinkLabels(DICTIONARIES[locale]),
  promotionStaffCopy: (locale) => promotionStaffCopy[locale],
};

for (const [name, getLabels] of Object.entries(dictionaries)) {
  describe(name, () => {
    const polish = getLabels('pl');
    it.each(LOCALES)('%s supplies every Polish key, text and placeholder', (locale) => {
      const labels = getLabels(locale);
      expect(Object.keys(labels).sort()).toEqual(Object.keys(polish).sort());
      for (const [key, reference] of Object.entries(polish)) {
        const value = labels[key] ?? '';
        expect(value.trim()).not.toBe('');
        expect((value.match(/\{\w+\}/g) ?? []).sort()).toEqual(
          (reference.match(/\{\w+\}/g) ?? []).sort(),
        );
      }
      if (locale !== 'pl') expect(labels).not.toBe(polish);
    });
  });
}

it('gives the selected chip a thicker border', () => {
  const normal = { borderWidth: 0, ...chipStyles.button };
  const selected = { ...normal, ...chipStyles.selectedButton };
  expect(selected.borderWidth).toBeGreaterThan(normal.borderWidth);
});
