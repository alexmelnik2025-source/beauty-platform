import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi, Product } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ProductVisibility } from '../src/screens/ProductVisibility';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  label?: string;
  a11yLabel?: string;
  children?: ReactNode;
  onPress?: () => unknown;
};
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
function container({ children }: Control) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: container,
  Text: control,
  Switch: control,
  TextInput: control,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Card: container,
  Button: control,
  ErrorText: control,
}));
vi.mock('../src/screens/ShopStockPanel', () => ({ ShopStockPanel: () => null }));
vi.mock('../src/FormScrollView', () => ({ FormGroup: container }));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.en;
const newCard = fill(t.shop.newCard, { name: 'Clay' });
const button = (label: string) => [...controls].find((c) => c.label === label);
async function press(label: string) {
  const action = button(label)?.onPress;
  expect(action, label).toBeDefined();
  await act(async () => {
    await action!();
  });
}
async function openPicker(api: Partial<BusinessApi>) {
  await act(async () =>
    root.render(
      createElement(ProductVisibility, {
        api: api as BusinessApi,
        t,
        locale: 'en',
        salon: { orgId: 'org', locationId: 'loc' } as SalonChoice,
        product: { id: 'p', name: 'Clay', inSalonShop: true, inMarketplace: false } as Product,
        more: true,
        catalogReady: true,
        children: null,
        onReload: vi.fn(),
      }),
    ),
  );
  await press(t.shop.pick);
}
const empty = () => vi.fn().mockResolvedValue({ products: [] });
it('retries only linking when creation succeeded before a network failure', async () => {
  const createCatalogCard = vi.fn().mockResolvedValue({ id: 'made' });
  const updateProduct = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue({});
  await openPicker({ catalogSearch: empty(), createCatalogCard, updateProduct });
  await press(newCard);
  await press(newCard);
  expect(createCatalogCard).toHaveBeenCalledTimes(1);
  expect(updateProduct).toHaveBeenCalledTimes(2);
  expect(updateProduct).toHaveBeenLastCalledWith('org', 'loc', 'p', { catalogProductId: 'made' });
});
it('does not send an empty product patch when creation returns no card id', async () => {
  const updateProduct = vi.fn();
  await openPicker({
    catalogSearch: empty(),
    createCatalogCard: vi.fn().mockResolvedValue({}),
    updateProduct,
  });
  await press(newCard);
  expect(updateProduct).not.toHaveBeenCalled();
  expect(button(newCard)).toBeDefined();
});
it.each([
  {},
  { products: [null] },
  { products: [{ name: 'Clay' }] },
  { products: [{ id: 'a', name: '  ' }] },
])('allows retry of an incomplete search %j', async (body) => {
  const catalogSearch = empty().mockResolvedValueOnce(body);
  await openPicker({ catalogSearch });
  expect(button(t.shop.choose)).toBeUndefined();
  await press(t.retry);
  expect(catalogSearch).toHaveBeenLastCalledWith('org', 'loc', 'Clay');
  expect([...controls].some((c) => c.children === t.shop.nothingFound)).toBe(true);
});
it('distinguishes same-name cards by brand and EAN for screen readers', async () => {
  const products = [
    { id: 'a', name: 'Clay', brand: 'One', ean: '12345678' },
    { id: 'b', name: 'Clay', brand: 'Two', ean: '87654321' },
  ];
  await openPicker({ catalogSearch: vi.fn().mockResolvedValue({ products }) });
  const labels = [...controls].filter((c) => c.label === t.shop.choose).map((c) => c.a11yLabel);
  expect(labels).toEqual(products.map((p) => expect.stringContaining(p.brand + ' · EAN ' + p.ean)));
});
