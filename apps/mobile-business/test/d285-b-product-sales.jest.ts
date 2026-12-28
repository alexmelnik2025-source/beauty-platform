import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode, useLayoutEffect } from 'react';
import { ApiError, BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ProductSalesSection } from '../src/screens/ProductSalesSection';

type Control = { label?: string; disabled?: boolean; onPress?: () => void; children?: ReactNode };
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function MockGroup({ children }: Control) {
  return children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: MockGroup,
  Text: MockControl,
}));
jest.mock('../src/ui', () => ({ colors: {}, Button: MockControl, ErrorText: MockControl }));
const t = DICTIONARIES.pl;
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'staff',
  currency: 'PLN',
} as const;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});

const sale = {
  id: 'row',
  productId: 'p',
  name: 'Wax',
  quantity: 2,
  unitPriceGrosze: 1250,
  totalGrosze: 2500,
};
const sold = { sales: [sale], totalGrosze: 2500 };
const empty = { sales: [], totalGrosze: 0 };
const button = (label: string) => [...controls].find((c) => c.label === label);
async function open(onTotal: (value: number) => void) {
  jest.spyOn(api, 'products').mockResolvedValue({ products: [], reserved: [], sold30Days: [] });
  await act(async () =>
    root.render(
      createElement(ProductSalesSection, {
        api,
        t,
        salon: { ...salon },
        locale: 'pl',
        appointmentId: 'visit',
        completed: true,
        canChange: true,
        onTotal,
      }),
    ),
  );
}
it.each([new Error('lost response'), new ApiError(404, 'already removed')])(
  'updates checkout when the sale is gone after DELETE rejects (case %#)',
  async (failure) => {
    const total = jest.fn();
    jest.spyOn(api, 'productSales').mockResolvedValueOnce(sold).mockResolvedValue(empty);
    const remove = jest.spyOn(api, 'removeProductSale').mockRejectedValue(failure);
    await open(total);
    expect(total).toHaveBeenLastCalledWith(2500);
    const press = button(t.products.removeSale)!.onPress!;
    await act(async () => {
      press();
      press();
    });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(total).toHaveBeenLastCalledWith(0);
    expect(button(t.products.removeSale)).toBeUndefined();
    expect(api.products).toHaveBeenCalledTimes(2);
  },
);

it('retries the read without repeating DELETE and keeps an unremoved sale', async () => {
  const total = jest.fn();
  jest
    .spyOn(api, 'productSales')
    .mockResolvedValueOnce(sold)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(sold);
  const remove = jest.spyOn(api, 'removeProductSale').mockRejectedValue(new Error('offline'));
  await open(total);
  await act(async () => button(t.products.removeSale)!.onPress!());
  expect(button(t.retry)?.disabled).toBe(false);
  await act(async () => button(t.retry)!.onPress!());
  expect(remove).toHaveBeenCalledTimes(1);
  expect(total).toHaveBeenLastCalledWith(2500);
  expect(button(t.products.removeSale)?.disabled).toBe(false);
  expect([...controls].some((c) => c.children === t.error.network)).toBe(true);
});

it.each([{ sales: [sale] }, { sales: [null], totalGrosze: 2500 }, { totalGrosze: 0 }])(
  'retries incomplete sales without sending a broken total to checkout (case %#)',
  async (partial) => {
    const total = jest.fn();
    const read = jest
      .spyOn(api, 'productSales')
      .mockResolvedValueOnce(partial as unknown as typeof sold)
      .mockResolvedValue(sold);
    await open(total);
    expect(total).not.toHaveBeenCalled();
    expect(button(t.retry)?.disabled).toBe(false);
    await act(async () => button(t.retry)!.onPress!());
    expect(read).toHaveBeenCalledTimes(2);
    expect(total).toHaveBeenLastCalledWith(2500);
  },
);

it('checks sales after an incomplete DELETE response without deleting again', async () => {
  const total = jest.fn();
  const read = jest.spyOn(api, 'productSales').mockResolvedValueOnce(sold).mockResolvedValue(empty);
  const remove = jest
    .spyOn(api, 'removeProductSale')
    .mockResolvedValue({ sales: [] } as unknown as typeof empty);
  await open(total);
  await act(async () => button(t.products.removeSale)!.onPress!());
  expect(read).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledTimes(1);
  expect(total.mock.calls).toEqual([[2500], [0]]);
});
