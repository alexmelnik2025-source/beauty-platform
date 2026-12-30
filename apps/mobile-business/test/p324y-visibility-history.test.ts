import { HistoryScreen } from '../src/screens/HistoryScreen';
import type { HistoryEntry } from '../src/history';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi, Product } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ProductVisibility } from '../src/screens/ProductVisibility';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  accessibilityLabel?: string;
  role?: string;
  disabled?: boolean;
  numberOfLines?: number;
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
  View: (props: Control) =>
    props.role === 'listitem'
      ? createElement(React.Fragment, null, createElement(control, props), props.children)
      : props.children,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  FlatList: ({
    data,
    renderItem,
    ListFooterComponent,
    ListHeaderComponent,
    ListEmptyComponent,
  }: {
    data: HistoryEntry[];
    renderItem: (row: { item: HistoryEntry }) => ReactNode;
    ListFooterComponent: ReactNode;
    ListHeaderComponent: ReactNode;
    ListEmptyComponent: ReactNode;
  }) =>
    createElement(
      React.Fragment,
      null,
      ListFooterComponent,
      ListHeaderComponent,
      data.length ? renderItem({ item: data[0]! }) : ListEmptyComponent,
    ),
  Text: control,
  Switch: control,
  TextInput: control,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Card: container,
  Heading: control,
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

const longName = 'Very long product '.repeat(40).trim();
const entry = {
  id: 'a',
  at: '2026-12-29T23:30:00Z',
  action: 'service.updated',
  entityName: longName,
  actor: { name: 'Anna' },
};
async function history(auditLog: BusinessApi['auditLog']) {
  await act(async () =>
    root.render(
      createElement(HistoryScreen, {
        api: { auditLog } as BusinessApi,
        salon: { orgId: 'org' } as SalonChoice,
        t,
        locale: 'en',
        timeZone: 'Europe/Warsaw',
        onBack: vi.fn(),
      }),
    ),
  );
}
it('announces empty history without pagination or retry', async () => {
  await history(vi.fn().mockResolvedValue({ items: [], next: null }));
  expect([...controls]).toContainEqual(
    expect.objectContaining({ role: 'status', children: t.history.empty }),
  );
  expect(button(t.history.more)).toBeUndefined();
  expect(button(t.retry)).toBeUndefined();
});
it.each([{ actor: {} }, { actor: { name: ' ' } }, { entityName: {} }, { action: null }])(
  'retries malformed history and reads the full replacement row %#',
  async (bad) => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({ items: [{ ...entry, ...bad }], next: null })
      .mockResolvedValue({ items: [entry], next: null });
    await history(read);
    await press(t.retry);
    const row = [...controls].find((c) => c.role === 'listitem');
    expect(row?.accessibilityLabel).toContain(longName + '. Anna');
    const title = [...controls].find(
      (c) => typeof c.children === 'string' && c.children.includes(longName),
    );
    expect(title).toBeDefined();
    expect(title?.numberOfLines).toBeUndefined();
  },
);
it('rejects invalid seller counts and keeps full card details on retry', async () => {
  const card = { id: 'c', name: longName, brand: 'Brand', ean: '12345678' };
  await openPicker({
    catalogSearch: vi
      .fn()
      .mockResolvedValueOnce({ products: [{ ...card, sellers: '3' }] })
      .mockResolvedValue({ products: [{ ...card, sellers: 3 }] }),
  });
  expect(button(t.shop.choose)).toBeUndefined();
  expect(button(t.retry)?.a11yLabel).toContain(t.shop.search);
  await press(t.retry);
  expect(button(t.shop.choose)?.a11yLabel).toContain(longName + ' · Brand · EAN 12345678');
});
it('keeps marketplace disabled for a blank card identifier', async () => {
  await act(async () =>
    root.render(
      createElement(ProductVisibility, {
        api: {} as BusinessApi,
        t,
        locale: 'en',
        salon: {} as SalonChoice,
        product: {
          id: 'p',
          name: longName,
          inSalonShop: true,
          inMarketplace: false,
          catalogProductId: ' ',
        } as Product,
        more: false,
        catalogReady: true,
        children: null,
        onReload: vi.fn(),
      }),
    ),
  );
  expect(
    [...controls].find((c) => c.accessibilityLabel === simpleShopWords.en.market)?.disabled,
  ).toBe(true);
});
