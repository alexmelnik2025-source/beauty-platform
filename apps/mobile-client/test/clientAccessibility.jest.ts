import { expect, it } from '@jest/globals';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { choiceLabel, favoriteLabel, filterLabel } from '../src/screens/clientAccessibility';

it.each(LOCALES)('names the salon and the next favorite action in %s', (locale) => {
  const t = DICTIONARIES[locale];
  expect(favoriteLabel(t, false, 'Studio')).toBe(t.favorites.add + ': Studio');
  expect(favoriteLabel(t, true, 'Studio')).toBe(t.favorites.remove + ': Studio');
  expect(filterLabel(t.book.speaksFilter, 0)).toBe(t.book.speaksFilter);
  expect(filterLabel(t.book.speaksFilter, 2)).toBe(t.book.speaksFilter + ' (2)');
});

it('reads booking details in display order without empty separators', () => {
  expect(choiceLabel('Ola')).toBe('Ola');
  expect(choiceLabel('Ola', '', '10:00', '90 zł')).toBe('Ola, 10:00, 90 zł');
  expect(choiceLabel('Strzyżenie', '45 min', undefined, '90 zł')).toBe('Strzyżenie, 45 min, 90 zł');
});
