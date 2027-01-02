import { expect, it } from 'vitest';
import { LOCALES } from '../src/i18n';
import { catalogFilters } from '../src/locales/catalogFilters';
import { filterLabel } from '../src/screens/clientAccessibility';

it.each(LOCALES)(
  'keeps distinct filter and result labels at the safe count limit in %s',
  (locale) => {
    const { filters, showResults } = catalogFilters[locale];
    expect(filters).not.toBe(showResults);
    for (const label of [filters, showResults]) {
      expect(filterLabel(label, Number.MAX_SAFE_INTEGER)).toBe(label + ' (9007199254740991)');
      expect(filterLabel(label, Number.MAX_SAFE_INTEGER + 1)).toBe(label);
    }
  },
);
