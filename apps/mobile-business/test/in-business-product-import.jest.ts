import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { getDocumentAsync } from 'expo-document-picker';
import { ApiError, BusinessApi } from '../src/api';
import { statusCache } from '../src/screens/BaseStatusCard';
import { formatPrice } from '../src/day';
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
        createElement(ProductImportScreen, { api, salon, t, locale: 'ru', onClose: jest.fn() }),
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

it('previews the selected CSV, shows parsed rows and sends only checked keys', async () => {
  expect(control(w.next).disabled).toBe(true);
  await press(w.file);
  expect(preview).toHaveBeenCalledWith(file, 'text/csv', expect.any(AbortSignal));
  expect(preview.mock.calls[0]?.[0]).toBe(file);
  expect(mockTexts).toContain(foundProducts('ru', 2));
  await press(w.next);
  const detail = formatPrice(1250, 'PLN', 'ru') + ' · ' + fill(t.shop.pieces, { n: '3' });
  expect(control('Wax, ' + detail).accessibilityState?.checked).toBe(true);
  await press('Gel, —');
  expect(control(w.all).accessibilityState?.checked).toBe('mixed');
  await press(submit(1));
  expect(fromFile).toHaveBeenCalledWith(
    'feed',
    [{ key: 'wax', inSalonShop: true, online: false }],
    expect.any(AbortSignal),
  );
  expect(mockTexts).toContain(w.loaded + ' · 1');
});

it('counts unreadable rows and missing prices separately in the summary', async () => {
  preview.mockResolvedValueOnce({ ...feed, unreadable: 2 });
  fromFile.mockResolvedValueOnce({ ...result, skipped: [{ key: 'gel', reason: 'NO_PRICE' }] });
  await press(w.file);
  await press(w.next);
  await press(submit(2));
  expect(mockTexts).toContain(w.loaded + ' · 1');
  expect(mockTexts).toContain(w.skipped + ' · 3');
  expect(mockTexts).toContain(w.unreadable + ' · 2');
  expect(mockTexts).toContain(w.NO_PRICE + ' · 1');
});

it('clears a previous preview when an empty file is rejected', async () => {
  await press(w.file);
  expect(control(w.next).disabled).toBeFalsy();
  pick.mockResolvedValueOnce({
    canceled: false,
    assets: [
      {
        name: 'empty.csv',
        lastModified: 0,
        uri: 'blob:empty',
        size: 0,
        file: new File([], 'empty.csv'),
      },
    ],
  });
  preview.mockRejectedValueOnce(new ApiError(400, 'Empty', 'FEED_EMPTY'));
  await press(w.file);
  expect(mockTexts).toContain(w.invalid);
  expect(mockTexts).not.toContain(foundProducts('ru', 2));
  expect(control(w.next).disabled).toBe(true);
  expect(fromFile).not.toHaveBeenCalled();
});

it('allows another file after losing the connection during preview', async () => {
  preview.mockRejectedValueOnce(new OfflineError());
  await press(w.file);
  expect(mockTexts).toContain(t.offline.title);
  expect(control(w.next).disabled).toBe(true);
  await press(w.file);
  expect(mockTexts).not.toContain(t.offline.title);
  expect(control(w.next).disabled).toBeFalsy();
});

it('retries only the unfinished batch after a disconnect', async () => {
  const products = Array.from({ length: 501 }, (_, i) => ({ ...wax, key: String(i) }));
  preview.mockResolvedValueOnce({ ...feed, products });
  fromFile
    .mockResolvedValueOnce({ ...result, created: 500 })
    .mockRejectedValueOnce(new OfflineError());
  await press(w.file);
  await press(w.next);
  await press(submit(501));
  expect(mockTexts).toContain(t.offline.title);
  expect(mockTexts).toContain(w.loaded + ' · 500');
  await press(t.retry);
  expect(fromFile).toHaveBeenCalledTimes(3);
  expect(fromFile).toHaveBeenLastCalledWith(
    'feed',
    [{ key: '500', inSalonShop: true, online: false }],
    expect.any(AbortSignal),
  );
  expect(mockTexts).toContain(w.loaded + ' · 501');
  expect(mockTexts).not.toContain(t.offline.title);
});

it('opens one picker and starts one import on double taps before rerender', async () => {
  preview.mockResolvedValueOnce({ ...feed, products: [wax] });
  let finish!: (value: typeof result) => void;
  fromFile.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await press(w.file, 2);
  expect(pick).toHaveBeenCalledTimes(1);
  expect(preview).toHaveBeenCalledTimes(1);
  await press(w.next);
  await press(submit(1), 2);
  expect(fromFile).toHaveBeenCalledTimes(1);
  expect(control(submit(1)).disabled).toBe(true);
  await act(async () => finish(result));
  expect(mockTexts).toContain(w.result);
});

it('rejects a 20 MiB file before upload even when the picker omits its size', async () => {
  const large = new File([new Uint8Array(20 * 1024 * 1024)], 'large.csv');
  pick.mockResolvedValueOnce({
    canceled: false,
    assets: [
      { name: large.name, lastModified: large.lastModified, uri: 'blob:large', file: large },
    ],
  });
  await press(w.file);
  expect(preview).not.toHaveBeenCalled();
  expect(mockTexts.has(w.large)).toBe(true);
  expect(control(w.next).disabled).toBe(true);
});

it('does not suggest a next step when Base has no products', () => {
  expect(control(w.next).disabled).toBe(true);
  expect(mockTexts).toContain(t.salon.choiceNone);
  expect(mockTexts).not.toContain(foundProducts('ru', 0));
});

it.each([{ ...wax, key: '' }, { ...wax, name: null }, null])(
  'rejects a broken preview row %j and allows another file',
  async (row) => {
    preview.mockResolvedValueOnce({ ...feed, products: [row as typeof wax] });
    await press(w.file);
    expect(control(w.next).disabled).toBe(true);
    expect(mockTexts).toContain(w.invalid);
    await press(w.file);
    expect(control(w.next).disabled).toBeFalsy();
  },
);

it('shows a retryable error instead of missing sync counts and accepts zero on retry', async () => {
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
  syncBase
    .mockResolvedValueOnce({ ...run, changed: undefined } as unknown as typeof run)
    .mockResolvedValueOnce(run);
  await press(t.navigation.more + ': ' + t.shop.base.title);
  await press(t.shop.base.syncNow);
  expect(mockTexts).toContain(t.error.network);
  expect([...mockTexts].join(' ')).not.toContain('undefined');
  await press(t.shop.base.syncNow);
  expect(mockTexts).not.toContain(t.error.network);
  expect([...mockTexts].join(' ')).toContain(fill(t.shop.base.changed, { n: '0' }));
});

it('N88 shows the Base name review on its row and reads it with the zero stock', async () => {
  await press(w.file);
  const renamed = { ...wax, externalId: '1', stock: 0, nameReviewPending: true };
  page.mockResolvedValueOnce({
    page: 1,
    hasMore: false,
    products: [renamed, { ...wax, externalId: '2', name: 'Foam' }],
  });
  await press(t.shop.base.title);
  await press(w.next);
  const pending = w.nameReviewPending;
  expect([...mockTexts].join(' ')).toContain(pending);
  const labels = [...mockControls.keys()].filter((label) => label?.includes(pending));
  expect(labels).toHaveLength(1);
  expect(labels[0]).toContain(wax.name);
  expect(labels[0]).toContain(fill(t.shop.pieces, { n: '0' }));
});

it('allows retry after Base returns a product without a name', async () => {
  await press(w.file);
  page.mockResolvedValueOnce({
    page: 1,
    hasMore: false,
    products: [
      { ...wax, externalId: '1', name: null } as unknown as Awaited<
        ReturnType<Service['page']>
      >['products'][number],
    ],
  });
  await press(t.shop.base.title);
  expect(control(w.next).disabled).toBe(true);
  await press(t.retry);
  expect(mockTexts).toContain(t.salon.choiceNone);
});

it('does not import a file with an unknown unreadable count', async () => {
  preview.mockResolvedValueOnce({ ...feed, unreadable: undefined } as unknown as typeof feed);
  await press(w.file);
  expect(control(w.next).disabled).toBe(true);
  expect(mockTexts).toContain(w.invalid);
});
