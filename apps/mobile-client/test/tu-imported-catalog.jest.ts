import { expect, it, jest } from '@jest/globals';
import type { Locale } from '../src/api';
import { marketPrice } from '../src/shop';
import { ProductName, ProductPhoto } from '../src/screens/market/ProductCard';

jest.mock('react-native', () => ({
  View: 'View',
  Image: 'Image',
  StyleSheet: { create: (styles: object) => styles },
}));
jest.mock('../src/config', () => ({ API_URL: '' }));
jest.mock('../src/ui', () => ({ colors: {} }));

it.each<[Locale, string]>([
  ['pl', '89,90 zł'],
  ['en', '89.90 zł'],
  ['uk', '89,90 zł'],
  ['ru', '89,90 zł'],
])('keeps imported grosze and the zł suffix in %s', (locale, price) => {
  expect(marketPrice(8990, 'PLN', locale)).toBe(price);
  expect(marketPrice(9000, 'PLN', locale)).toBe('90 zł');
});

it('clamps grid titles to two lines and keeps the only result fully readable', () => {
  const name = 'Professional Beard Balm with Bergamot and Sandalwood Extra Strong Hold 100 ml';
  expect(ProductName({ name }).props).toMatchObject({
    numberOfLines: 2,
    ellipsizeMode: 'tail',
    children: name,
  });
  const longName = 'Balm ProfessionalExtraStrongHoldWithBergamot';
  expect(ProductName({ name: longName, expanded: true }).props).toMatchObject({
    numberOfLines: undefined,
    children: longName,
  });
});

it('shows a decorative placeholder without requesting a missing photo and contains real photos', () => {
  const placeholder = ProductPhoto({ id: null });
  expect(placeholder.type).toBe('View');
  expect(placeholder.props.accessible).toBe(false);
  expect(placeholder.props.children).toHaveLength(2);
  expect(ProductPhoto({ id: 'balm' }).props).toMatchObject({
    resizeMode: 'contain',
    source: { uri: '/v1/public/photos/balm' },
  });
});
