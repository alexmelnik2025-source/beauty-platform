import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Product, type StockDelivery } from '../src/api';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { pl as t } from '../src/locales/pl';
import { DeliveryCard } from '../src/screens/DeliveryCard';
import { fill } from '../src/i18n';
import { StocktakeCard } from '../src/screens/StocktakeCard';

type Control = {
  children?: ReactNode;
  style?: unknown[];
  accessibilityLabel?: string;
  accessibilityHint?: string;
  'aria-invalid'?: boolean;
  disabled?: boolean;
  busy?: boolean;
  editable?: boolean;
  label?: string;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  value?: string;
};
const controls = new Set<Control>();
function ControlSpy(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return props.style ? props.children : null;
}
function container({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: container,
  Text: () => null,
  TextInput: ControlSpy,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/FormScrollView', () => ({
  FormCard: container,
  FormGroup: ControlSpy,
  FormButton: ControlSpy,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: ControlSpy,
  ErrorText: () => null,
  Pressable: () => null,
}));
vi.mock('../src/formFields', () => ({ FieldError: () => null }));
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
const products = ['wax', 'oil'].map(
  (id) => ({ id, name: id, active: true, stockQuantity: 3 }) as Product,
);
const receipt = {
  list: [{ ...products[0]!, stockQuantity: 5 }, products[1]!],
  pieces: 2,
  products: 1,
};

function find(match: (c: Control) => boolean) {
  const item = [...controls].find(match);
  if (!item) throw new Error('Missing control');
  return item;
}

async function setup(kind: 'delivery' | 'stocktake', catalog = products) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi
    .spyOn(api, 'products')
    .mockResolvedValue({ products: catalog, reserved: [], sold30Days: [] });
  vi.spyOn(api, 'stockHistory').mockResolvedValue({ movements: [] });
  const delivery = vi.spyOn(api, 'delivery').mockResolvedValue(receipt);
  const stocktake = vi.spyOn(api, 'stocktake').mockResolvedValue({
    products: catalog.map((p, i) => ({ ...p, stockQuantity: i ? 100000 : 0 })),
    changed: 2,
    missingPieces: 3,
    extraPieces: 99997,
  });
  const onSaved = vi.fn();
  const onRefresh = vi.fn();
  const store = createDraftStore();
  const props = { api, t, salon: { ...salon }, products: catalog, onSaved, onRefresh };
  const open = async (saved = onSaved) =>
    act(async () => {
      const children =
        kind === 'delivery'
          ? createElement(DeliveryCard, { ...props, onSaved: saved, sold30: new Map() })
          : createElement(StocktakeCard, props);
      root.render(createElement(FormDrafts, { store, children }));
    });
  await open();
  const field = (name = 'wax') =>
    find(
      (c) =>
        c.accessibilityLabel ===
          fill(kind === 'delivery' ? t.products.deliveryCame : t.products.stocktakeCount, {
            name,
          }) && !!c.onChangeText,
    );
  const edit = async (value: string, name = 'wax') =>
    act(async () => field(name).onChangeText!(value));
  const button = () => find((c) => c.busy !== undefined && !!c.onPress);
  const press = async () =>
    act(async () => {
      const save = button().onPress!;
      save();
      save();
    });
  return { read, delivery, stocktake, onSaved, onRefresh, field, edit, button, press, open };
}

it.each(['delivery', 'stocktake'] as const)(
  'blocks an empty %s catalog even on repeated presses',
  async (kind) => {
    const card = await setup(kind, []);
    expect(card.button().disabled).toBe(true);
    await card.press();
    expect(card.read).not.toHaveBeenCalled();
    expect(card.delivery).not.toHaveBeenCalled();
    expect(card.stocktake).not.toHaveBeenCalled();
  },
);

it.each(['delivery', 'stocktake'] as const)(
  'labels full-width %s fields at 320px and 200%% and rejects overflow',
  async (kind) => {
    const card = await setup(kind);
    expect(
      [...controls].filter(
        (c) =>
          Array.isArray(c.style) &&
          c.style.some((s) => (s as { width?: string })?.width === '100%'),
      ),
    ).toHaveLength(2);
    await card.edit('100001');
    expect(card.field()['aria-invalid']).toBe(true);
    expect(card.field().accessibilityHint).toBeTruthy();
    expect(card.field('oil')['aria-invalid']).toBe(false);
    expect(card.button().disabled).toBe(true);
    await card.press();
    expect(card.read).not.toHaveBeenCalled();
    expect(card.delivery).not.toHaveBeenCalled();
    await card.edit('100000');
    expect(card.field()['aria-invalid']).toBe(false);
    expect(card.button().disabled).toBe(false);
  },
);

it('blocks blank and zero deliveries even when another line has a quantity', async () => {
  const card = await setup('delivery');
  expect(card.button().disabled).toBe(true);
  await card.press();
  await card.edit('2');
  await card.edit('0', 'oil');
  expect(card.field('oil').accessibilityHint).toBe(t.products.deliveryInvalid);
  expect(card.button().disabled).toBe(true);
  await card.press();
  expect(card.delivery).not.toHaveBeenCalled();
  await card.edit('', 'oil');
  expect(card.button().label).toBe(fill(t.products.deliverySave, { n: '2' }));
  await card.press();
  expect(card.delivery).toHaveBeenCalledTimes(1);
  expect(card.delivery).toHaveBeenCalledWith(
    'org',
    'loc',
    [{ productId: 'wax', quantity: 2 }],
    expect.any(String),
  );
});

it('rechecks stock and retries a failed delivery once with the same key', async () => {
  const card = await setup('delivery');
  card.delivery.mockRejectedValueOnce(new Error('offline'));
  await card.edit('2');
  await card.press();
  expect(card.delivery).toHaveBeenCalledTimes(1);
  expect(card.onSaved).not.toHaveBeenCalled();
  expect(card.field().value).toBe('2');
  expect(card.button().busy).toBe(false);
  await card.press();
  expect(card.read).toHaveBeenCalledTimes(1);
  expect(card.delivery).toHaveBeenCalledTimes(2);
  expect(card.delivery.mock.calls[1]).toEqual(card.delivery.mock.calls[0]);
  expect(card.onSaved).toHaveBeenCalledExactlyOnceWith(receipt);
  expect(card.field().value).toBe('');
});

it('routes a late receipt only to the reopened delivery and keeps the write locked', async () => {
  const card = await setup('delivery');
  let finish!: (value: StockDelivery) => void;
  card.delivery.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await card.edit('2');
  await card.press();
  await act(async () => root.render(null));
  const reopened = vi.fn();
  await card.open(reopened);
  expect(card.field().editable).toBe(false);
  await card.press();
  await act(async () => finish(receipt));
  expect(card.delivery).toHaveBeenCalledTimes(1);
  expect(card.onSaved).not.toHaveBeenCalled();
  expect(reopened).toHaveBeenCalledExactlyOnceWith(receipt);
});

it('retries zero and maximum counts after an incomplete receipt without duplicating writes', async () => {
  const card = await setup('stocktake');
  card.stocktake.mockResolvedValueOnce({
    products: [],
    changed: 2,
    missingPieces: 3,
    extraPieces: 99997,
  });
  await card.edit('0');
  await card.edit('100000', 'oil');
  await card.press();
  expect(card.onSaved).not.toHaveBeenCalled();
  expect(card.field().value).toBe('0');
  expect(card.field('oil').value).toBe('100000');
  expect(card.stocktake).toHaveBeenCalledExactlyOnceWith(
    'org',
    'loc',
    [
      { productId: 'wax', quantity: 0, expectedQuantity: 3 },
      { productId: 'oil', quantity: 100000, expectedQuantity: 3 },
    ],
    expect.any(String),
  );
  await card.press();
  expect(card.read).toHaveBeenCalledTimes(2);
  expect(card.stocktake).toHaveBeenCalledTimes(2);
  expect(card.stocktake.mock.calls[1]).toEqual(card.stocktake.mock.calls[0]);
  expect(card.onSaved).toHaveBeenCalledTimes(1);
});

it('does not submit counts after leaving while the stock check is pending', async () => {
  const card = await setup('stocktake');
  let finish!: () => void;
  card.read.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve({ products, reserved: [], sold30Days: [] });
    }),
  );
  await card.edit('0');
  await card.press();
  expect(card.read).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => finish());
  expect(card.stocktake).not.toHaveBeenCalled();
  expect(card.onSaved).not.toHaveBeenCalled();
  expect(card.onRefresh).not.toHaveBeenCalled();
});
