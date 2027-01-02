import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, useLayoutEffect, type ReactNode } from 'react';
import type { ShopStock } from '../../shared/shopStock';
import { stockWords } from '../../shared/shopStockWords';
import { BusinessApi, type Product } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { ProductVisibility } from '../src/screens/ProductVisibility';
import { ShopStockPanel } from '../src/screens/ShopStockPanel';
import { OfflineError } from '../src/network';
import { DeliverySupplierPicker } from '../src/screens/DeliverySupplierPicker';
import { StaffLanguagesField } from '../src/screens/StaffLanguagesField';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import type { Specialist } from '../src/team';

// Keep React state and effects real. Capture only mounted native controls and messages.
type Control = {
  label?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  value?: boolean | string;
  'aria-checked'?: boolean;
  onPress?: () => void;
  onValueChange?: (value: boolean) => void;
  onChangeText?: (value: string) => void;
};
const mounted = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
function mockContainer({ children }: Control) {
  return children;
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: mockContainer,
  Modal: mockContainer,
  KeyboardAvoidingView: mockContainer,
  FlatList: ({
    data,
    renderItem,
  }: {
    data: { value: string; label: string }[];
    renderItem: (row: { item: { value: string; label: string } }) => ReactNode;
  }) => data.map((item) => createElement(Fragment, { key: item.value }, renderItem({ item }))),
  Text: mockControl,
  Switch: mockControl,
  TextInput: mockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  BusinessNetworkContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  Card: mockContainer,
  Button: mockControl,
  Pressable: mockControl,
  ErrorText: mockControl,
}));
jest.mock('../src/FormScrollView', () => ({
  FormCard: mockContainer,
  FormGroup: mockContainer,
  FormButton: mockControl,
}));
jest.mock('../src/formFields', () => ({ FormField: mockControl }));
jest.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: jest.fn() }));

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
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});
const render = (node: ReactNode) => act(async () => root.render(node));
const messages = () =>
  [...mounted].map(({ children }) => (Array.isArray(children) ? children.join('') : children));
const find = (label: string) =>
  [...mounted].find((c) => (c.label ?? c.accessibilityLabel) === label);
function control(label: string) {
  const item = find(label);
  if (!item) throw new Error('Missing control: ' + label);
  return item;
}
const press = (label: string) =>
  act(async () => {
    const item = control(label);
    expect(item.disabled).not.toBe(true);
    await item.onPress!();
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
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const shop = simpleShopWords.pl;
const product: Product = {
  id: 'p',
  name: 'Clay',
  active: true,
  priceGrosze: 2500,
  stockQuantity: null,
  lowStockAt: null,
  effectiveLowStockAt: null,
  lowStock: false,
  purchasePriceGrosze: null,
  supplier: null,
  barcode: null,
  catalogProductId: 'card',
  inSalonShop: true,
  inMarketplace: true,
};
function visibility(changes: Partial<Product> = {}, onReload = jest.fn(async () => {})) {
  return render(
    createElement(ProductVisibility, {
      api,
      salon,
      t,
      locale: 'pl',
      product: { ...product, ...changes },
      more: true,
      catalogReady: true,
      children: null,
      onReload,
    }),
  );
}

it('hides both listings together and retries only the refresh after a successful write', async () => {
  const update = jest
    .spyOn(api, 'updateProduct')
    .mockResolvedValue({ ...product, inSalonShop: false, inMarketplace: false });
  const reload = jest.fn(async () => {}).mockRejectedValueOnce(new Error());
  await visibility({}, reload);
  expect(control(shop.salon).value).toBe(true);
  await act(async () => control(shop.salon).onValueChange!(false));
  expect(update).toHaveBeenCalledWith('org', 'loc', 'p', {
    inSalonShop: false,
    inMarketplace: false,
  });
  expect(messages()).toEqual(expect.arrayContaining([t.salon.saved, t.error.network]));
  expect(find(shop.salon)).toBeUndefined();
  await press(t.retry);
  expect(reload).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenCalledTimes(1);
  expect(find(t.retry)).toBeUndefined();
});

it('keeps marketplace visibility unchanged and editable when publishing fails', async () => {
  const update = jest.spyOn(api, 'updateProduct').mockRejectedValue(new Error());
  const reload = jest.fn(async () => {});
  await visibility({ inMarketplace: false }, reload);
  expect(control(shop.market).disabled).toBe(false);
  await act(async () => control(shop.market).onValueChange!(true));
  expect(update).toHaveBeenCalledWith('org', 'loc', 'p', { inMarketplace: true });
  expect(reload).not.toHaveBeenCalled();
  expect(control(shop.market)).toMatchObject({ value: false, disabled: false });
  expect(messages()).toContain(t.error.network);
});

it('requires a catalog card for publication and reports an empty search', async () => {
  const search = jest.spyOn(api, 'catalogSearch').mockResolvedValue({ products: [] });
  await visibility({ catalogProductId: null, inMarketplace: false });
  expect(control(shop.market).disabled).toBe(true);
  expect(messages()).toContain(t.shop.marketNeedsCard);
  await press(t.shop.pick);
  expect(search).toHaveBeenCalledWith('org', 'loc', 'Clay');
  expect(messages()).toContain(t.shop.nothingFound);
  await press(t.shop.pickClose);
  expect(messages()).not.toContain(t.shop.nothingFound);
});

const w = stockWords.pl;
const stock: ShopStock = {
  version: 'v1',
  stockQuantity: null,
  free: null,
  held: 0,
  pending: null,
  lots: [],
  canAssign: false,
  priceGrosze: 2500,
  compareAtPriceGrosze: null,
};
const panel = () =>
  render(
    createElement(ShopStockPanel, {
      api,
      salon,
      t,
      locale: 'pl',
      productId: 'p',
      onReload: async () => {},
    }),
  );

it('loads untracked stock on demand and closes without another read', async () => {
  const request = jest.spyOn(api, 'shopStock').mockResolvedValue(stock);
  await panel();
  expect(request).not.toHaveBeenCalled();
  await press(w.title);
  expect(messages()).toContain(w.untracked);
  expect(find(w.add)).toBeUndefined();
  await press(w.title);
  expect(messages()).not.toContain(w.untracked);
  expect(request).toHaveBeenCalledTimes(1);
});

it('rereads stock instead of replaying a count after a lost response', async () => {
  const lot = {
    id: 'lot',
    manufacturer: 'Lab',
    code: 'A1',
    quantity: 4,
    held: 1,
    expiresOn: null,
    paoMonths: 12,
    status: 'approved' as const,
  };
  const counted = {
    ...stock,
    stockQuantity: 4,
    held: 1,
    free: 3,
    pending: 0,
    canAssign: true,
    lots: [lot],
  };
  const request = jest
    .spyOn(api, 'shopStock')
    .mockResolvedValueOnce(counted)
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({
      ...counted,
      version: 'v2',
      pending: 1,
      lots: [{ ...lot, quantity: 3 }],
    });
  await panel();
  await press(w.title);
  await press(w.count + ' · A1');
  expect(control(w.quantity).value).toBe('4');
  await act(async () => control(w.quantity).onChangeText!('3'));
  await press(t.products.save);
  expect(messages()).toContain(t.error.network + ' ' + w.reload);
  expect(find(t.products.save)).toBeUndefined();
  await press(t.retry);
  expect(request.mock.calls).toEqual([
    ['org', 'loc', 'p', undefined],
    ['org', 'loc', 'p', { action: 'count', lotId: 'lot', version: 'v1', quantity: 3 }],
    ['org', 'loc', 'p', undefined],
  ]);
  expect(find(t.retry)).toBeUndefined();
  await press(w.count + ' · A1');
  expect(control(w.quantity).value).toBe('3');
});

const staff: Specialist = {
  id: 's',
  locationId: 'loc',
  userId: null,
  displayName: 'Ada',
  handle: 'ada',
  skills: [],
  bio: null,
  languages: [],
  specialties: [],
  customSpecialty: null,
  active: true,
  sortOrder: 0,
  version: 1,
  serviceIds: [],
  photoUrl: null,
  createdAt: '',
  updatedAt: '',
};
const languages = 'Ada · ' + t.team.languages;

it('allows undoing language edits and preserves the selection for retry after a failed save', async () => {
  const save = jest.fn(async () => {}).mockRejectedValueOnce(new Error());
  await render(createElement(StaffLanguagesField, { locale: 'pl', staff, t, onSave: save }));
  await press(languages);
  expect(control('English')['aria-checked']).toBe(false);
  await press('English');
  expect(control(t.profile.save).disabled).toBe(false);
  await press('English');
  expect(control(t.profile.save).disabled).toBe(true);
  await press('Polski');
  await press(t.profile.save);
  expect(messages()).toContain('! ' + t.error.network);
  expect(control('Polski')['aria-checked']).toBe(true);
  await press(t.profile.save);
  expect(save.mock.calls).toEqual([[['pl']], [['pl']]]);
  expect(find('Polski')).toBeUndefined();
});

it('omits empty read-only languages and shows saved codes without an editor', async () => {
  await render(createElement(StaffLanguagesField, { locale: 'pl', staff, t }));
  expect(mounted.size).toBe(0);
  await render(
    createElement(StaffLanguagesField, { locale: 'pl', staff: { ...staff, languages: ['uk'] }, t }),
  );
  expect(control('Mówi: ukraiński').children).toBe('UA');
  expect([...mounted].some((item) => item.onPress)).toBe(false);
});

it('shows an offline error beside the languages and retries the same selection once', async () => {
  const save = jest.fn(async () => {}).mockRejectedValueOnce(new OfflineError());
  await render(createElement(StaffLanguagesField, { locale: 'pl', staff, t, onSave: save }));
  await press(languages);
  await press('English');
  await press(t.profile.save);
  expect(messages()).toContain('! ' + t.offline.title);
  expect(control('English')['aria-checked']).toBe(true);
  const retry = control(t.profile.save).onPress!;
  await act(async () => {
    retry();
    retry();
  });
  expect(save.mock.calls).toEqual([[['en']], [['en']]]);
  expect(find('English')).toBeUndefined();
});

it('accepts only one supplier selection per opening, even before React commits the close', async () => {
  const onChange = jest.fn();
  await render(
    createElement(DeliverySupplierPicker, {
      t,
      suppliers: ['Alfa', 'Beta', 'Gamma', 'Delta', 'Omega'],
      value: '',
      disabled: false,
      onChange,
    }),
  );
  const trigger = t.products.supplier + ': ' + t.products.supplierAll;
  await press(trigger);
  const select = control('Alfa').onPress!;
  await act(async () => {
    select();
    select();
  });
  expect(onChange.mock.calls).toEqual([['Alfa']]);
  await press(trigger);
  await press('Alfa');
  expect(onChange).toHaveBeenCalledTimes(2);
});
