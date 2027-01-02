import { checkoutCopy } from '@beauty/api-client/checkout';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { StyleSheet, Text, View } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type UsedProducts, type VisitProducts } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MoveProductsCard } from '../src/screens/MoveProductsCard';
import { UsedProductsCard } from '../src/screens/UsedProductsCard';
import { Button } from '../src/ui';
import { quantityChange } from '../src/visitQuantity';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: vi.fn(({ children }: { children: ReactNode }) => children),
  Text: vi.fn(() => null),
  ActivityIndicator: () => null,
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({ colors: {}, Button: vi.fn(() => null), ErrorText: () => null }));

const t = DICTIONARIES.en;
const s = t.visitProducts;
const oil = {
  id: 'oil',
  name: 'Conditioning oil for long and curly hair',
  priceGrosze: 1200,
  available: true,
  brand: null,
  photoId: null,
};
let root: ReturnType<typeof createRoot>;
let api: ClientApi;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const buttons = () => vi.mocked(Button).mock.calls.map(([props]) => props);
const texts = () => vi.mocked(Text).mock.calls.map(([props]) => props);
function stackedRows() {
  return vi
    .mocked(View)
    .mock.calls.filter(([props]) => StyleSheet.flatten(props.style)?.flexDirection === 'column');
}
async function press(label: string, times = 1) {
  const button = buttons().find((p) => p.label === label || p.a11yLabel === label);
  expect(button).toBeDefined();
  expect(button!.disabled).toBeFalsy();
  vi.mocked(Button).mockClear();
  vi.mocked(Text).mockClear();
  vi.mocked(View).mockClear();
  await act(async () => {
    for (let i = 0; i < times; i++) button!.onPress();
  });
}

function row(id: string, quantity: number): VisitProducts['reservations'][number] {
  return {
    id,
    quantity,
    productId: oil.id,
    name: oil.name,
    unitPriceGrosze: oil.priceGrosze,
    totalGrosze: quantity * oil.priceGrosze,
    status: 'reserved',
    photoId: null,
    createdAt: '',
  };
}
function list(...reservations: VisitProducts['reservations']): VisitProducts {
  return {
    reservations,
    currency: 'PLN',
    available: [oil],
    canChange: true,
    totalGrosze: reservations.reduce((sum, r) => sum + r.totalGrosze, 0),
  };
}
async function showMove() {
  const empty = vi.fn(() => null);
  const onBook = vi.fn();
  await act(async () =>
    root.render(
      h(MoveProductsCard, {
        api,
        t,
        locale: 'en',
        visitId: 'visit',
        serviceId: 'cut',
        staffId: 'anna',
        emptyAction: h(empty),
        onBook,
      }),
    ),
  );
  return { empty, onBook };
}

it.each([0, 1.5])(
  'rejects a replacement of %s pieces and waits for a confirmed empty visit before ordinary rebooking',
  async (quantity) => {
    const original = row('original', 3);
    const before = list(original);
    const invalid = list(original, row('new', quantity));
    vi.spyOn(api, 'reserveProduct').mockResolvedValue(invalid);
    const remove = vi.spyOn(api, 'unreserveProduct');
    const change = quantityChange(before, oil.id, -1);
    await expect(change.run(api, 'visit', before)).rejects.toThrow('Incomplete visit products');
    expect(remove).not.toHaveBeenCalled();

    const read = vi
      .spyOn(api, 'visitProducts')
      .mockResolvedValueOnce(invalid)
      .mockResolvedValueOnce(list());
    const { empty, onBook } = await showMove();
    expect(empty).not.toHaveBeenCalled();
    expect(buttons().map((p) => p.label)).toEqual([t.retry]);
    await press(t.retry);
    expect(read).toHaveBeenCalledTimes(2);
    expect(empty).toHaveBeenCalledTimes(1);
    expect(buttons()).toHaveLength(0);
    expect(onBook).not.toHaveBeenCalled();
  },
);

it('keeps three held pieces when two exceed stock, then transfers only the confirmed replacement after retry', async () => {
  const original = row('original', 3);
  const replacement = row('new', 2);
  const before = list(original);
  const reserve = vi
    .spyOn(api, 'reserveProduct')
    .mockRejectedValueOnce(new ApiError(409, 'Insufficient stock', 'OUT_OF_STOCK'))
    .mockResolvedValueOnce(list(original, replacement));
  const remove = vi.spyOn(api, 'unreserveProduct').mockResolvedValue(list(replacement));
  const change = quantityChange(before, oil.id, -1);
  const reduce = () => change.run(api, 'visit', before);
  await expect(reduce()).rejects.toMatchObject({ code: 'OUT_OF_STOCK' });
  expect(remove).not.toHaveBeenCalled();
  const [updated, second] = await Promise.all([reduce(), reduce()]);
  expect(second).toBe(updated);
  expect(reserve.mock.calls).toEqual([
    ['visit', 'oil', 2],
    ['visit', 'oil', 2],
  ]);
  expect(remove.mock.calls).toEqual([['visit', 'original']]);

  vi.spyOn(api, 'visitProducts').mockResolvedValue({ ...updated, canChange: false });
  const { empty, onBook } = await showMove();
  expect(empty).not.toHaveBeenCalled();
  expect(stackedRows()).toHaveLength(1);
  expect(texts().map((p) => p.children)).toContain(oil.name + ' × 2');
  await press(s.moveBook, 2);
  expect(onBook.mock.calls).toEqual([
    [{ serviceId: 'cut', staffId: 'anna', productIds: ['oil', 'oil'] }],
  ]);
});

it('announces a pickup sellout once and still lets the client choose another used product', async () => {
  const first = {
    ...oil,
    reservedForNext: false,
  };
  const other = { ...first, id: 'wax', name: 'Wax' };
  const data: UsedProducts = {
    currency: 'PLN',
    products: [first, other],
    nextVisit: null,
    rebook: { serviceId: 'cut', staffId: 'anna' },
  };
  vi.spyOn(api, 'usedProducts').mockResolvedValue(data);
  let rejectPickup!: (error: ApiError) => void;
  const pickup = vi.spyOn(api, 'orderPickup').mockReturnValue(
    new Promise((_, reject) => {
      rejectPickup = reject;
    }),
  );
  const save = vi.spyOn(api, 'reserveForNext').mockResolvedValue({
    ...data,
    products: [
      { ...first, available: false },
      { ...other, reservedForNext: true },
    ],
  });
  await act(async () =>
    root.render(
      h(UsedProductsCard, { api, t, locale: 'en', visitId: 'done', onBookNext: vi.fn() }),
    ),
  );
  await press(s.buy + ': ' + oil.name);
  await press(checkoutCopy.en.order + ': ' + oil.name, 2);
  expect(pickup.mock.calls).toEqual([['done', 'oil']]);
  expect(save).not.toHaveBeenCalled();
  expect(buttons().find((p) => p.a11yLabel === s.saveForNext + ': Wax')?.disabled).toBe(true);
  vi.mocked(Button).mockClear();
  await act(async () => rejectPickup(new ApiError(409, 'Sold out', 'OUT_OF_STOCK')));
  expect(stackedRows()).toHaveLength(1);
  expect(
    texts().filter(
      (p) =>
        p.role === 'status' &&
        p.accessibilityLiveRegion === 'polite' &&
        String(p.children).includes(s.unavailable),
    ),
  ).toHaveLength(1);
  expect(buttons().filter((p) => p.a11yLabel?.endsWith(': ' + oil.name))).toEqual([
    expect.objectContaining({ a11yLabel: s.saveForNext + ': ' + oil.name, disabled: true }),
  ]);
  await press(s.saveForNext + ': Wax');
  expect(save.mock.calls).toEqual([['done', 'wax']]);
  expect(
    texts().some((p) => p.role === 'status' && String(p.children).includes(s.chosenForNext)),
  ).toBe(true);
});
