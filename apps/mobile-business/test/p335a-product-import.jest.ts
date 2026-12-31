import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { getDocumentAsync } from 'expo-document-picker';
import { BusinessApi } from '../src/api';
import { statusCache } from '../src/screens/BaseStatusCard';
import { DICTIONARIES, fill } from '../src/i18n';
import { BusinessNetwork, OfflineError } from '../src/network';
import { importWords } from '../src/screens/importWords';
import ProductImportScreen from '../src/screens/ProductImportScreen';
import { BusinessNetworkContext } from '../src/ui';

type Control = {
  accessibilityLabel: string;
  accessibilityState?: { checked?: boolean | 'mixed'; busy?: boolean };
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
};
const synced = jest.fn();
const mockControls = new Map<string, Control>();
const mockTexts = new Set<string>();

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));
// Keep React state, effects and the real Button press lock. Only render visible list rows.
jest.mock('react-native', () => {
  const { useLayoutEffect, Children, createElement, Fragment } =
    jest.requireActual<typeof import('react')>('react');
  const container = ({ children }: { children: ReactNode }) => children;
  return {
    ...jest.requireActual<object>('react-native-web'),
    useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
    View: container,
    Modal: container,
    KeyboardAvoidingView: container,
    ScrollView: container,
    Keyboard: { dismiss: jest.fn() },
    TextInput: () => null,
    ActivityIndicator: () => null,
    FlatList: ({
      data,
      renderItem,
      ListHeaderComponent,
    }: {
      data: { key: string }[];
      renderItem: (row: { item: unknown; index: number }) => ReactNode;
      ListHeaderComponent: ReactNode;
    }) =>
      createElement(
        Fragment,
        null,
        ListHeaderComponent,
        data
          .slice(0, 10)
          .map((item, index) =>
            createElement(Fragment, { key: item.key }, renderItem({ item, index })),
          ),
      ),
    Text: ({ children }: { children: ReactNode }) => {
      const value = Children.toArray(children).join('');
      useLayoutEffect(() => {
        mockTexts.add(value);
        return () => {
          mockTexts.delete(value);
        };
      });
      return null;
    },
    Pressable: (props: Control) => {
      useLayoutEffect(() => {
        const label = props.accessibilityLabel;
        mockControls.set(label, props);
        return () => {
          mockControls.delete(label);
        };
      });
      return props.children;
    },
  };
});

const t = DICTIONARIES.ru;
const w = importWords.ru;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  role: 'owner' as const,
  currency: 'PLN',
};
const wax = {
  key: 'wax',
  name: 'Wax',
  priceGrosze: 1250,
  stock: 3,
  sku: null,
  ean: null,
  brand: null,
  currency: 'PLN',
  imageUrl: null,
  importedProductId: null,
  catalogProductId: null,
};
const gel = { ...wax, key: 'gel', name: 'Gel', priceGrosze: null, stock: null };
const feed = { feedId: 'feed', format: 'csv' as const, unreadable: 0, products: [wax, gel] };
const result = {
  created: 1,
  updated: 0,
  skipped: [],
  cardsCreated: 0,
  cardsMatched: 0,
  photosAdded: 0,
};
const file = new File(['id,name,price,stock\nwax,Wax,12.50,3\ngel,Gel,,'], 'products.csv');
const pick = jest.mocked(getDocumentAsync);
type Service = ReturnType<BusinessApi['productImport']>;
const page = jest.fn<Service['page']>();
const syncBase = jest.fn<BusinessApi['syncBase']>();
const preview = jest.fn<Service['preview']>();
const fromFile = jest.fn<Service['fromFile']>();
let root: { render(node: ReactNode): void; unmount(): void };

beforeEach(async () => {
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
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  statusCache.clear(salon);
  jest.spyOn(api, 'baseStatus').mockResolvedValue({
    connected: true,
    tokenHint: '1234',
    tokenReadable: true,
    inventoryId: '1',
    inventoryName: null,
    priceGroupId: null,
    warehouseId: null,
    lastImportAt: null,
    syncEveryMinutes: 60,
    lastSyncAt: null,
    lastErrorCode: null,
    importedProducts: 0,
    orders: {
      enabled: false,
      newStatusId: null,
      handedStatusId: null,
      cancelledStatusId: null,
      failing: 0,
    },
  });
  jest.spyOn(api, 'syncBase').mockImplementation(syncBase);
  jest.spyOn(api, 'productImport').mockReturnValue({
    preview,
    fromFile,
    page: page.mockResolvedValue({ page: 1, hasMore: false, products: [] }),
    fromBase: jest.fn<Service['fromBase']>(),
  });
  pick.mockResolvedValue({
    canceled: false,
    assets: [{ name: file.name, lastModified: file.lastModified, uri: 'blob:products', file }],
  });
  preview.mockResolvedValue(feed);
  fromFile.mockResolvedValue(result);
  await act(async () =>
    root.render(
      createElement(
        BusinessNetworkContext.Provider,
        { value: new BusinessNetwork() },
        createElement(ProductImportScreen, {
          api,
          salon,
          t,
          locale: 'ru',
          onClose: jest.fn(),
          onSynced: synced,
        }),
      ),
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
  jest.resetAllMocks();
});

function control(label: string) {
  const button = mockControls.get(label);
  if (!button) throw new Error('Missing control: ' + label);
  return button;
}
async function press(label: string, times = 1) {
  const button = control(label);
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    for (let i = 0; i < times; i++) button.onPress();
  });
}
const submit = (n: number) => fill(w.submit, { n: String(n) });

it.each([
  null,
  { ...feed, products: [] },
  { ...feed, products: [wax, wax] },
  { ...feed, products: [{ ...gel, priceGrosze: 'broken' }] },
])('rejects unusable preview %# and lets the owner pick again', async (value) => {
  preview.mockResolvedValueOnce(value as typeof feed);
  await press(w.file);
  expect(control(w.next).disabled).toBe(true);
  expect(mockTexts).toContain(w.invalid);
  await press(w.file);
  expect(control(w.next).disabled).toBeFalsy();
  expect(mockTexts).not.toContain(w.invalid);
});

it('rejects an empty blob even without picker size or a server response', async () => {
  pick.mockResolvedValueOnce({
    canceled: false,
    assets: [
      { name: 'empty.csv', lastModified: 0, uri: 'blob:empty', file: new File([], 'empty.csv') },
    ],
  });
  await press(w.file);
  expect(mockTexts).toContain(w.invalid);
  expect(preview).not.toHaveBeenCalled();
  expect(control(w.next).disabled).toBe(true);
});

it('keeps skipped row explanations across a broken second batch and a double retry', async () => {
  const products = [gel, ...Array.from({ length: 500 }, (_, i) => ({ ...wax, key: String(i) }))];
  preview.mockResolvedValueOnce({ ...feed, products });
  fromFile
    .mockResolvedValueOnce({
      ...result,
      created: 499,
      skipped: [{ key: 'gel', reason: 'NO_PRICE' }],
    })
    .mockRejectedValueOnce(new OfflineError());
  await press(w.file, 2);
  await press(w.next);
  expect(control('Gel, —').accessibilityState?.checked).toBe(true);
  await press(submit(501), 2);
  expect(mockTexts).toContain(w.loaded + ' · 499');
  expect(mockTexts).toContain(t.offline.title);
  await press(t.retry, 2);
  expect(fromFile).toHaveBeenCalledTimes(3);
  expect(fromFile.mock.calls[2]?.[1]).toEqual([{ key: '499', inSalonShop: true, online: false }]);
  expect(mockTexts).toContain(w.loaded + ' · 500');
  expect(mockTexts).toContain(w.NO_PRICE + ' · 1');
  expect(mockTexts).toContain('Gel · ' + w.NO_PRICE);
});

it.each([
  null,
  { ...result, created: -1, updated: 3 },
  { ...result, skipped: [{ key: 'other', reason: 'NO_PRICE' }] },
])('never reports a successful import for invalid batch %#', async (response) => {
  fromFile
    .mockResolvedValueOnce(response as Awaited<ReturnType<Service['fromFile']>>)
    .mockResolvedValueOnce({ ...result, created: 2 });
  await press(w.file);
  await press(w.next);
  await press(submit(2));
  expect(mockTexts).not.toContain(w.result);
  await press(submit(2));
  expect(mockTexts).toContain(w.loaded + ' · 2');
});

it('aborts a pending write without refreshing a departed screen', async () => {
  let finish!: (value: typeof result) => void;
  fromFile.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await press(w.file);
  await press(w.next);
  await press(submit(2));
  await act(async () => root.render(null));
  expect(fromFile.mock.calls[0]?.[2].aborted).toBe(true);
  await act(async () => finish({ ...result, created: 2 }));
  expect(synced).not.toHaveBeenCalled();
});

it('does not silently accept unfinished Base sync and allows retry', async () => {
  const run = {
    id: '1',
    trigger: 'manual' as const,
    startedAt: '2026-01-01',
    finishedAt: '2026-01-01',
    checked: 0,
    changed: 0,
    missing: 0,
    errorCode: null,
    errorMessage: null,
  };
  syncBase.mockResolvedValueOnce({ ...run, finishedAt: null }).mockResolvedValueOnce(run);
  await press(t.navigation.more + ': ' + t.shop.base.title);
  await press(t.shop.base.syncNow, 2);
  expect(syncBase).toHaveBeenCalledTimes(1);
  expect(synced).not.toHaveBeenCalled();
  expect(mockTexts).toContain(t.error.network);
  await press(t.shop.base.syncNow);
  expect(synced).toHaveBeenCalledTimes(1);
  expect(mockTexts).not.toContain(t.error.network);
});
