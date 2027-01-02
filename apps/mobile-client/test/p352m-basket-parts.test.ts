import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type MarketBasket, type PlacedMarketOrder } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import { BasketFooter } from '../src/screens/market/BasketFooter';
import { AcceptedOrder, SharedParts } from '../src/screens/market/BasketParts';
import { SharedBasket } from '../src/screens/market/sharedBasket';
import { marketText } from '../src/shop';

type Action = { children: ReactNode; accessibilityLabel: string; onPress: () => void };
const view = vi.fn(
  (props: { children: ReactNode; accessibilityLabel?: string; style?: unknown }) => props.children,
);
const press = vi.fn((props: Action) => props.children);
vi.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'android' },
    StyleSheet: { create: (s: unknown) => s },
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    View: (props: Parameters<typeof view>[0]) => view(props),
    Text: children,
  };
});
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: ({ label }: { label: string }) => label,
  Pressable: (props: Action) => press(props),
}));
vi.mock('../src/screens/PickupTime', () => ({ PickupPicker: () => null }));
vi.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));

const words = basketParts.pl;
beforeEach(() => {
  vi.clearAllMocks();
});

it('removes the last unlinked item without leaving a price or controls at 320px and 200% text', async () => {
  const empty: MarketBasket = {
    revision: 2,
    country: 'PL',
    currency: 'PLN',
    parts: [],
    unavailable: [],
    calculation: null,
    totalGrosze: 0,
  };
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'marketBasket').mockResolvedValue({
    ...empty,
    revision: 1,
    totalGrosze: 101,
    parts: [
      {
        salon: { slug: 'west', name: 'West', addressLine: '', city: '', postalCode: '' },
        pickup: { at: null, timezone: 'Europe/Warsaw', lapsed: false },
        subtotalGrosze: 101,
        items: [
          {
            marketOfferId: 'oil',
            name: 'Oil',
            brand: null,
            variantLabel: null,
            photoId: null,
            seller: 'West',
            catalogProductId: null,
            quantity: 1,
            priceGrosze: 101,
            previousPriceGrosze: null,
            totalGrosze: 101,
          },
        ],
      },
    ],
  });
  const write = vi.spyOn(api, 'setBasketItem').mockResolvedValue(empty);
  const storage = () => ({ get: async () => undefined, set: async () => {} });
  const actions = new SharedBasket({
    api,
    personId: 'user',
    guest: [],
    store: { merge: storage(), order: storage() },
    onMerged: vi.fn(),
    onEnded: vi.fn(),
  });
  const change = vi.spyOn(actions, 'change');
  const draw = () =>
    render(
      h(SharedParts, {
        locale: 'pl',
        t: DICTIONARIES.pl,
        shared: { ...actions.snapshot(), actions },
        single: true,
        onOpen: vi.fn(),
      }),
    );
  expect(draw()).toBe('');
  await actions.load();
  const html = draw();
  expect(html).toContain('1,01 zł');
  expect(html).toContain('Zwrot w 14 dni');
  expect(html).toContain('Regulamin Market');
  expect(html).not.toContain(words.due);
  expect(
    view.mock.calls.find(([p]) => p.accessibilityLabel === 'Oil, West, 1,01 zł')?.[0].style,
  ).toContainEqual({ flexBasis: '100%' });
  const [remove, increase] = press.mock.calls;
  expect(press).toHaveBeenCalledTimes(2);
  expect(remove![0].accessibilityLabel).toBe(marketText.pl.remove + ': Oil, West');
  expect(increase![0].accessibilityLabel).toContain('Oil, West');
  remove![0].onPress();
  await change.mock.results[0]!.value;
  expect(write.mock.calls).toEqual([['oil', 0, 1]]);
  press.mockClear();
  expect(draw()).toBe('');
  expect(press).not.toHaveBeenCalled();
});

it('keeps the in-card total and pickup hint while submission locks and then releases the button', () => {
  const onPress = vi.fn();
  const draw = (busy: boolean) =>
    render(
      h(BasketFooter, {
        inCard: true,
        busy,
        label: words.order,
        hint: words.chooseTime,
        total: { label: words.total, amount: '10,01 zł' },
        onPress,
      }),
    );
  expect(draw(true)).toBe(words.total + '10,01 zł' + words.chooseTime + words.order);
  expect(press.mock.calls[0]![0]).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true, busy: true },
  });
  draw(false);
  const retry = press.mock.calls[1]![0];
  expect(retry).toMatchObject({
    disabled: false,
    accessibilityState: { disabled: false, busy: false },
    accessibilityLabel: words.order,
  });
  retry.onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
});

type Order = PlacedMarketOrder['order'];
const createdAt = '2026-01-01T10:00:00Z';
function part(id: string, salonSlug: string, totalGrosze: number): Order['parts'][number] {
  return {
    id,
    salonSlug,
    totalGrosze,
    locationId: salonSlug,
    status: 'accepted',
    createdAt,
    name: 'Client',
    email: null,
    phone: null,
    street: null,
    postalCode: null,
    city: null,
    country: 'PL',
    currency: 'PLN',
    paymentMethod: 'at_salon',
    salonName: 'Studio',
    salonAddress: salonSlug,
    shippingGrosze: 0,
    carrier: null,
    trackingNumber: null,
    items: [],
    seller: id,
  };
}
it('adds sellers by salon slug down to the last grosz even when two salons share a name', () => {
  const order: Order = {
    id: 'order',
    createdAt,
    currency: 'PLN',
    totalGrosze: 1202,
    toPayGrosze: 1202,
    parts: [part('a', 'East', 999), part('b', 'West', 201), part('c', 'East', 2)],
  };
  const html = render(h(AcceptedOrder, { order, locale: 'pl' }));
  expect(html).toContain(words.inTwo);
  expect(html.split(words.payment)).toHaveLength(3);
  expect(html).toContain('East' + words.payment + '10,01 zł');
  expect(html).toContain('West' + words.payment + '2,01 zł');
});
