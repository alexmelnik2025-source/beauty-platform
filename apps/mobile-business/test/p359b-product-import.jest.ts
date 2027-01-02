import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { getDocumentAsync } from 'expo-document-picker';
import { ApiError, BusinessApi } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { BusinessNetwork, OfflineError } from '../src/network';
import { foundProducts, importWords } from '../src/screens/importWords';
import ProductImportScreen from '../src/screens/ProductImportScreen';
import { BusinessNetworkContext } from '../src/ui';

type Control = {
  accessibilityLabel: string;
  accessibilityState?: { checked?: boolean | 'mixed'; busy?: boolean };
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
};
jest.mock('../src/screens/BaseStatusCard', () => ({
  BaseStatusCard: () => null,
  SourceMark: () => null,
  statusCache: { clear: jest.fn() },
}));
const mockControls = new Map<string, Control>();
const mockTexts = new Set<string>();
let mockSearch: (value: string) => void;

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
    TextInput: (props: { onChangeText: (value: string) => void }) => {
      mockSearch = props.onChangeText;
      return null;
    },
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
const feed = { feedId: 'feed', format: 'csv' as const, unreadable: 0, products: [wax] };
const result = {
  created: 1,
  updated: 0,
  skipped: [],
  cardsCreated: 0,
  cardsMatched: 0,
  photosAdded: 0,
};
const file = new File(['id,name,price,stock\nwax,Wax,12.50,3'], 'products.csv');
const pick = jest.mocked(getDocumentAsync);
type Service = ReturnType<BusinessApi['productImport']>;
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
  jest.spyOn(api, 'productImport').mockReturnValue({
    preview,
    fromFile,
    page: jest.fn<Service['page']>(),
    fromBase: jest.fn<Service['fromBase']>(),
  });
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
async function press(label: string) {
  const button = control(label);
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    button.onPress();
  });
}
const submit = (n: number) => fill(w.submit, { n: String(n) });

function choose(csv: File) {
  pick.mockResolvedValue({
    canceled: false,
    assets: [{ name: csv.name, lastModified: csv.lastModified, uri: 'blob:products', file: csv }],
  });
}

// A native picker can return just a URI. Only the downloaded blob reveals the empty file.
it('recovers from an empty native file and unsupported columns in the same picker flow', async () => {
  const read = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(''));
  pick.mockResolvedValueOnce({
    canceled: false,
    assets: [{ name: 'empty.csv', uri: 'file:///empty.csv', lastModified: 1 }],
  });
  await press(w.file);
  expect(read).toHaveBeenCalledWith('file:///empty.csv');
  expect(preview).not.toHaveBeenCalled();
  expect(mockTexts).toContain(w.invalid);
  expect(control(w.next).disabled).toBe(true);

  // Column recognition belongs to the preview service.
  const wrong = new File(['color,weight\nblue,120'], 'wrong.csv');
  choose(wrong);
  preview.mockRejectedValueOnce(new ApiError(422, 'Unsupported columns', 'UNSUPPORTED_FEED'));
  await press(w.file);
  expect(preview).toHaveBeenCalledWith(wrong, 'text/csv', expect.any(AbortSignal));
  expect(mockTexts).toContain(w.invalid);
  expect(control(w.next).disabled).toBe(true);
  expect(fromFile).not.toHaveBeenCalled();

  choose(file);
  preview.mockResolvedValueOnce(feed);
  fromFile.mockResolvedValueOnce(result);
  await press(w.file);
  expect(mockTexts).not.toContain(w.invalid);
  expect(mockTexts).toContain(foundProducts('ru', 1));
  await press(w.next);
  await press(submit(1));
  expect(fromFile).toHaveBeenCalledTimes(1);
  expect(mockTexts).toContain(w.loaded + ' · 1');
});

it('finds a long name by its suffix and deselects only that SKU despite a shared EAN', async () => {
  const prefix = 'Professional '.repeat(200);
  const products = ['Amber', 'Cedar'].map((sku) => ({
    ...wax,
    key: sku,
    sku,
    ean: '5901234123457',
    name: prefix + sku,
    priceGrosze: null,
    stock: null,
  }));
  choose(
    new File(
      ['SKU,EAN,Name\n', ...products.map((p) => p.sku + ',' + p.ean + ',' + p.name + '\n')],
      'variants.csv',
    ),
  );
  preview.mockResolvedValueOnce({ ...feed, products });
  fromFile.mockResolvedValueOnce({
    ...result,
    created: 0,
    skipped: [{ key: 'Amber', reason: 'NO_PRICE' }],
  });
  await press(w.file);
  await press(w.next);
  const amber = prefix + 'Amber, —';
  const cedar = prefix + 'Cedar, —';
  expect(control(amber).accessibilityState?.checked).toBe(true);
  await act(async () => mockSearch('  CEDAR  '));
  expect(mockControls.has(amber)).toBe(false);
  await press(cedar);
  await act(async () => mockSearch(''));
  expect(control(amber).accessibilityState?.checked).toBe(true);
  expect(control(cedar).accessibilityState?.checked).toBe(false);
  await press(submit(1));
  expect(fromFile).toHaveBeenCalledWith(
    feed.feedId,
    [{ key: 'Amber', inSalonShop: true, online: false }],
    expect.any(AbortSignal),
  );
  expect(mockTexts).toContain(prefix + 'Amber · ' + w.NO_PRICE);
  expect(mockTexts).toContain(w.skipped + ' · 1');
});

it('retries the middle batch before sending the tail and counts unreadable rows only once', async () => {
  const products = Array.from({ length: 1001 }, (_, i) => ({
    ...wax,
    key: String(i),
    name: 'Wax ' + i,
  }));
  choose(file);
  preview.mockResolvedValueOnce({ ...feed, products, unreadable: 2 });
  fromFile
    .mockResolvedValueOnce({ ...result, created: 500 })
    .mockRejectedValueOnce(new OfflineError())
    .mockResolvedValueOnce({ ...result, created: 0, updated: 500 })
    .mockResolvedValueOnce(result);
  await press(w.file);
  await press(w.next);
  await press(submit(1001));
  expect(fromFile).toHaveBeenCalledTimes(2);
  expect(mockTexts).toContain(t.offline.title);
  expect(mockTexts).toContain(w.loaded + ' · 500');
  expect(mockTexts).not.toContain(w.result);
  await press(t.retry);
  const keys = products.map((p) => p.key);
  expect(fromFile.mock.calls.map(([, rows]) => rows.map((row) => row.key))).toEqual([
    keys.slice(0, 500),
    keys.slice(500, 1000),
    keys.slice(500, 1000),
    keys.slice(1000),
  ]);
  expect(preview).toHaveBeenCalledTimes(1);
  expect(mockTexts).not.toContain(t.offline.title);
  expect(mockTexts).toContain(w.loaded + ' · 1001');
  expect(mockTexts).toContain(w.skipped + ' · 2');
  expect(mockTexts).toContain(w.unreadable + ' · 2');
});
