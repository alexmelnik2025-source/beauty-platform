import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi, CounterProduct } from '../src/api';
import { pl } from '../src/locales/pl';
import { StaffShopScreen } from '../src/screens/StaffShopScreen';
import { useCounterProducts } from '../src/screens/useCounterProducts';
import { counterSaleWords } from '../src/screens/counterSaleWords';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/tabPage', () => ({ useTabPage: () => true }));
vi.mock('../src/screens/useCounterProducts', () => ({ useCounterProducts: vi.fn() }));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
function render(products: unknown, error: string | null = null) {
  vi.mocked(useCounterProducts).mockReturnValue({
    products: products as CounterProduct[],
    error,
    load: vi.fn(),
  });
  return renderToStaticMarkup(
    createElement(StaffShopScreen, {
      api: {} as BusinessApi,
      t: pl,
      locale: 'pl',
      salon: {
        orgId: 'o',
        locationId: 'l',
        orgName: 'Org',
        locationName: 'Salon',
        city: '',
        currency: 'PLN',
        role: 'owner',
      },
      timeZone: 'Europe/Warsaw',
      mayFindClients: false,
      onBack: vi.fn(),
    }),
  );
}
it('shows the empty shop only for an empty list', () => {
  expect(render([])).toContain(counterSaleWords.pl.noProducts);
  expect(render(null)).not.toContain(pl.retry);
});
it.each([
  { products: undefined },
  { products: {} },
  { products: [null] },
  { products: [{ id: 'p', name: 'Gel' }] },
])('offers retry for malformed products %j', ({ products }) => {
  expect(render(products)).toContain(pl.retry);
});
it('preserves the network error over stale products', () => {
  expect(render([], 'Offline')).toContain('Offline');
});
