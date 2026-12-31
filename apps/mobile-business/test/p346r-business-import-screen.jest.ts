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
  choose(file);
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

// The server parses CSV columns. Both cases reach preview because the file has bytes.
it.each([
  ['headers only', 'id,name,price\n'],
  ['unrecognized columns', 'color,weight\nblue,120'],
])('discards the previous selection when the server finds no products (%s)', async (_, csv) => {
  await press(w.file);
  expect(mockTexts).toContain(foundProducts('ru', 2));
  const replacement = new File([csv], 'replacement.csv');
  choose(replacement);
  preview.mockRejectedValueOnce(new ApiError(422, 'No products', 'FEED_EMPTY'));
  await press(w.file);
  expect(preview).toHaveBeenLastCalledWith(replacement, 'text/csv', expect.any(AbortSignal));
  expect(mockTexts).toContain(w.invalid);
  expect(mockTexts).not.toContain(foundProducts('ru', 2));
  expect(control(w.next).disabled).toBe(true);
  expect(fromFile).not.toHaveBeenCalled();
});

it('counts a repeated CSV row once as unreadable and sends only the retained product', async () => {
  choose(new File(['id,name,price\nwax,Wax,12.50\nwax,Wax,12.50'], 'repeat.csv'));
  preview.mockResolvedValueOnce({ ...feed, products: [wax], unreadable: 1 });
  await press(w.file);
  expect(mockTexts).toContain(foundProducts('ru', 1));
  await press(w.next);
  await press(submit(1));
  expect(fromFile).toHaveBeenCalledTimes(1);
  expect(fromFile).toHaveBeenCalledWith(
    feed.feedId,
    [{ key: wax.key, inSalonShop: true, online: false }],
    expect.any(AbortSignal),
  );
  expect(mockTexts).toContain(w.loaded + ' · 1');
  expect(mockTexts).toContain(w.skipped + ' · 1');
  expect(mockTexts).toContain(w.unreadable + ' · 1');
});

it('rejects duplicate skipped keys even when batch totals match', async () => {
  fromFile
    .mockResolvedValueOnce({
      ...result,
      created: 0,
      skipped: [
        { key: gel.key, reason: 'NO_PRICE' },
        { key: gel.key, reason: 'NO_PRICE' },
      ],
    })
    .mockResolvedValueOnce({ ...result, skipped: [{ key: gel.key, reason: 'NO_PRICE' }] });
  await press(w.file);
  await press(w.next);
  await press(submit(2));
  expect(mockTexts).not.toContain(w.result);
  await press(submit(2));
  expect(mockTexts).toContain(w.loaded + ' · 1');
  expect(mockTexts).toContain(w.skipped + ' · 1');
  expect(mockTexts).toContain('Gel · ' + w.NO_PRICE);
});

it('keeps the selected subset after the first upload fails and retries without another preview', async () => {
  fromFile.mockRejectedValueOnce(new OfflineError());
  await press(w.file);
  await press(w.next);
  await press('Gel, —');
  await press(submit(1));
  expect(mockTexts).toContain(t.offline.title);
  expect(mockTexts).not.toContain(w.result);
  expect(control('Gel, —').accessibilityState?.checked).toBe(false);
  await press(submit(1));
  expect(preview).toHaveBeenCalledTimes(1);
  expect(fromFile).toHaveBeenCalledTimes(2);
  for (const [id, rows] of fromFile.mock.calls) {
    expect(id).toBe(feed.feedId);
    expect(rows).toEqual([{ key: wax.key, inSalonShop: true, online: false }]);
  }
  expect(mockTexts).not.toContain(t.offline.title);
  expect(mockTexts).toContain(w.loaded + ' · 1');
});
