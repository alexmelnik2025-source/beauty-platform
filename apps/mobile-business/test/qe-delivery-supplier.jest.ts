import { expect, it, jest } from '@jest/globals';
import { withDeliverySupplier } from '../src/screens/DeliveryCard';
import { supplierOptions } from '../src/screens/DeliverySupplierPicker';
import { pl } from '../src/locales/pl';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/screens/ProductSalesSection', () => ({}));

it('finds a supplier among five as the query narrows and restores all options when cleared', () => {
  const suppliers = ['Alfa', 'Beta', 'Delta', 'Omega', 'Łódź'];
  const options = (query: string) => supplierOptions(suppliers, pl.products.supplierAll, query);
  expect(options('l').map((item) => item.value)).toEqual(['Alfa', 'Delta', 'Łódź']);
  expect(options(' LOD ')).toEqual([{ value: 'Łódź', label: 'Łódź' }]);
  expect(options('missing')).toEqual([]);
  expect(options('').map((item) => item.value)).toEqual(['', ...suppliers]);
});

it('keeps entered quantities for both suppliers when switching and returning to all', () => {
  const first = { supplier: 'Alfa', pieces: { wax: '7' } };
  const second = withDeliverySupplier(first, 'Beta');
  expect(second).toEqual({ supplier: 'Beta', pieces: { wax: '7' } });
  const edited = { ...second, pieces: { ...second.pieces, oil: '3' } };
  expect(withDeliverySupplier(withDeliverySupplier(edited, 'Alfa'), '')).toEqual({
    supplier: '',
    pieces: { wax: '7', oil: '3' },
  });
});
