import './phoneIntl';
import { expect, it } from '@jest/globals';
import { marketSummary } from '../src/screens/marketWords';

it('shows the Polish count and pickup location without Intl.PluralRules', () => {
  expect(marketSummary('pl', 4)).toBe('4 produkty · odbiór w punkcie');
});
