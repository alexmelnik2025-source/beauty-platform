import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type Product, type Stocktake } from '../src/api';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { pl as t } from '../src/locales/pl';
import { StocktakeCard, loadStocktake } from '../src/screens/StocktakeCard';

type Control = { label?: string; onPress?: () => void; accessibilityHint?: string; value?: string };
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function container({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: container,
  Text: control,
  TextInput: control,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/FormScrollView', () => ({
  FormCard: container,
  FormGroup: container,
  FormButton: control,
}));
vi.mock('../src/ui', () => ({ colors: {}, Button: control, ErrorText: control }));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(async () => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = await vi.importActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  role: 'owner' as const,
  currency: 'PLN',
};
const products = ['wax', 'oil'].map((id) => ({ id, name: id, stockQuantity: 1 }) as Product);
const counts = 'stocktake.org.loc.counts';
const pending = 'stocktake.org.loc.unconfirmed';
const lines = products.map(({ id }, index) => ({ productId: id, before: 1, quantity: index + 2 }));

async function openCard(order = products) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const store = createDraftStore();
  store.set(counts, {}, { wax: '2', oil: '3' });
  store.set(pending, null, { key: 'original', lines });
  const read = vi
    .spyOn(api, 'products')
    .mockResolvedValue({ products: order, reserved: [], sold30Days: [] });
  const write = vi.spyOn(api, 'stocktake');
  const onSaved = vi.fn();
  await act(async () =>
    root.render(
      createElement(FormDrafts, {
        store,
        children: createElement(StocktakeCard, {
          salon,
          t,
          api,
          products: order,
          onRefresh: vi.fn(),
          onSaved,
        }),
      }),
    ),
  );
  const save = () =>
    act(async () => {
      [...controls].find((c) => c.label === t.products.stocktakeSave)!.onPress!();
    });
  return { save, store, read, write, onSaved };
}

it.each([
  {},
  { products: [null] },
  { products: [{ id: 'wax', name: 'Wax' }] },
  { products: [products[0], products[0]] },
])('rejects a malformed restored list %j before refreshing the parent', async (body) => {
  const api = { products: vi.fn().mockResolvedValue(body) };
  await expect(loadStocktake(api, salon, vi.fn()).request).rejects.toThrow();
});

it('keeps the draft after an incomplete receipt and confirms it on retry without another write', async () => {
  const { save, store, read, write, onSaved } = await openCard();
  const updated = products.map((p, i) => ({ ...p, stockQuantity: i + 2 }));
  write.mockResolvedValue({ products: updated } as Stocktake);
  await save();
  expect(onSaved).not.toHaveBeenCalled();
  expect(store.get(counts)?.value).toEqual({ wax: '2', oil: '3' });
  expect(store.get(pending)?.value).toEqual({ key: 'original', lines });
  read.mockResolvedValue({ products: updated, reserved: [], sold30Days: [] });
  await save();
  expect(write).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledWith({
    products: updated,
    changed: 2,
    extraPieces: 3,
    missingPieces: 0,
  });
});

it('marks the rejected row in submission order after the list was reordered', async () => {
  const { save, write } = await openCard([...products].reverse());
  write.mockRejectedValue(
    new ApiError(400, 'Invalid', 'VALIDATION_ERROR', [
      { path: 'counts.0.quantity', message: 'Invalid' },
    ]),
  );
  await save();
  expect(write.mock.calls[0]?.[2][0]?.productId).toBe('wax');
  expect([...controls].find((c) => c.value === '2')?.accessibilityHint).toBeTruthy();
  expect([...controls].find((c) => c.value === '3')?.accessibilityHint).toBeUndefined();
});

it('accepts a complete receipt even if a sale changed stock after the count', async () => {
  const { save, write, onSaved } = await openCard();
  const receipt = {
    products: [products[0]!, { ...products[1]!, stockQuantity: 3 }],
    changed: 2,
    extraPieces: 3,
    missingPieces: 0,
  };
  write.mockResolvedValue(receipt);
  await save();
  expect(onSaved).toHaveBeenCalledWith(receipt);
});

it('keeps the submitted rows if the receipt omits a counted product', async () => {
  const { save, write, onSaved, store } = await openCard();
  write.mockResolvedValue({
    products: products.slice(1),
    changed: 2,
    extraPieces: 3,
    missingPieces: 0,
  });
  await save();
  expect(onSaved).not.toHaveBeenCalled();
  expect(store.get(pending)?.value).toEqual({ key: 'original', lines });
});

it.each([
  { items: [] },
  { items: [{ id: 'wax', name: 'Wax', stockQuantity: null }] },
  { items: products },
])('accepts a valid product list %#', async ({ items }) => {
  const body = { products: items };
  const api = { products: vi.fn().mockResolvedValue(body) };
  await expect(loadStocktake(api, salon, vi.fn()).request).resolves.toBe(body);
});
