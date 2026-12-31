import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  createElement as h,
  useImperativeHandle,
  useLayoutEffect,
  type ReactNode,
  type Ref,
} from 'react';
import { createRoot } from 'react-dom/client';
import {
  AccessibilityInfo,
  type GestureResponderEvent,
  type PressableProps,
  type TextProps,
} from 'react-native';
import { ClientApi, type ClientPerson, type PublicLocation } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { formatDay, formatPrice } from '../src/format';
import { HomeSalonCard } from '../src/screens/home/HomeSalonCard';
import { BookingScreen } from '../src/screens/BookingScreen';

jest.mock('../src/storage', () => ({ bookingRulesStore: { accepted: async () => true } }));
jest.mock('../src/clientMarket', () => ({ useSalonMarket: () => ({ ready: false }) }));
jest.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
  useKeyboardFooter: () => ({ inset: 0 }),
}));
jest.mock('expo-image-picker', () => ({}));

// Keep only mounted controls, including when a step reuses a button with new props.
const controls = new Set<PressableProps>();
const texts = new Set<TextProps>();
jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    ...jest.requireActual<object>('react-native-web'),
    Platform: { OS: 'android', select: (options: { default: unknown }) => options.default },
    AccessibilityInfo: { sendAccessibilityEvent: jest.fn(), announceForAccessibility: jest.fn() },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
    ScrollView: children,
    View: children,
    TextInput: () => null,
    Image: () => null,
    ActivityIndicator: () => null,
    Pressable(props: PressableProps) {
      useLayoutEffect(() => {
        controls.add(props);
        return () => {
          controls.delete(props);
        };
      }, [props]);
      return typeof props.children === 'function'
        ? props.children({ pressed: false })
        : props.children;
    },
    Text(props: TextProps & { ref?: Ref<TextProps> }) {
      useImperativeHandle(props.ref, () => props, [props]);
      useLayoutEffect(() => {
        texts.add(props);
        return () => {
          texts.delete(props);
        };
      }, [props]);
      return null;
    },
  };
});

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2027-01-11T07:00:00Z') });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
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
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.clearAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function button(label: string | RegExp) {
  const matches = [...controls].filter((p) =>
    typeof label === 'string'
      ? p.accessibilityLabel === label
      : label.test(p.accessibilityLabel ?? ''),
  );
  expect(matches.map((p) => p.accessibilityLabel)).toHaveLength(1);
  const control = matches[0]!;
  expect(control.role ?? control.accessibilityRole).toBe('button');
  expect(control.disabled).toBeFalsy();
  expect(control.onPress).toEqual(expect.any(Function));
  return control;
}
async function press(label: string | RegExp) {
  const control = button(label);
  await act(async () => {
    control.onPress?.({} as GestureResponderEvent);
  });
}

const recent = { slug: 'studio', name: 'Studio Luna' };
const salon = {
  ...recent,
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  categories: [],
  services: [
    {
      id: 'cut',
      name: 'Haircut',
      priceGrosze: 10000,
      priceFromGrosze: 10000,
      priceToGrosze: 10000,
      durationMinutes: 30,
    },
  ],
  staff: ['Ola', 'Ewa'].map((displayName) => ({
    id: displayName,
    displayName,
    serviceIds: ['cut'],
    prices: [],
    languages: [],
    portfolio: [],
  })),
} as unknown as PublicLocation;
const slot = {
  date: '2027-01-12',
  time: '11:30',
  start: '2027-01-12T10:30:00Z',
  staffIds: ['Ewa'],
  discountPercent: 20,
};
const today = { ...slot, date: '2027-01-11', start: '2027-01-11T10:30:00Z' };

it.each(['pl', 'ru'] as const)(
  'reads the booking path and announces a changed day and held time once (%s)',
  async (locale) => {
    const t = DICTIONARIES[locale];
    const b = t.book;
    const api = Object.create(ClientApi.prototype) as ClientApi;
    jest
      .spyOn(api, 'clientContact')
      .mockResolvedValue({ email: 'anna@example.org', name: 'Anna Nowak', phone: '+48600100200' });
    jest
      .spyOn(ClientApi.prototype, 'availability')
      .mockResolvedValue({
        timezone: salon.timezone,
        serviceId: 'cut',
        slots: [today, slot],
        durationMinutes: 30,
      });
    jest.spyOn(api, 'releaseHold').mockResolvedValue();
    jest
      .spyOn(api, 'hold')
      .mockResolvedValue({
        ...slot,
        holdId: 'hold',
        holdToken: 'token',
        expiresAt: '2027-01-11T07:10:00Z',
        end: '2027-01-12T11:00:00Z',
        staffId: 'Ewa',
        staffName: 'Ewa',
        serviceName: 'Haircut',
        priceGrosze: 8000,
        listPriceGrosze: 10000,
        happyHourPercent: 20,
        currency: 'PLN',
      });
    const onOpen = jest.fn();
    await act(async () =>
      root.render(h(HomeSalonCard, { salon: recent, variant: 'recent', locale, t, onOpen })),
    );
    await press(recent.name);
    expect(onOpen).toHaveBeenCalledWith(recent);
    await act(async () =>
      root.render(
        h(BookingScreen, {
          api,
          salon,
          t,
          locale,
          person: { id: 'anna', email: 'anna@example.org' } as ClientPerson,
          onBack: jest.fn(),
          onFinished: jest.fn(),
          onChanged: jest.fn(),
          onSignedIn: jest.fn(),
          onSessionEnded: jest.fn(),
        }),
      ),
    );
    const price = formatPrice(10000, 'PLN', locale);
    button(b.back);
    button(t.salon.closePhoto);
    expect(button(/^Haircut,/).accessibilityLabel).toContain(price);
    await press(/^Haircut,/);
    expect(button(/^Ewa,/).accessibilityState?.selected).toBe(false);
    await press(/^Ewa,/);
    await press('Ewa');
    expect(
      [...controls].filter((p) => p.accessibilityLabel === 'Ewa' && p.accessibilityState?.selected),
    ).toHaveLength(1);
    expect(button('Ola').accessibilityState?.selected).toBe(false);
    const first = formatDay(today.date, locale);
    const second = formatDay(slot.date, locale);
    expect(button(first).accessibilityState?.selected).toBe(true);
    await press(second);
    expect(button(first).accessibilityState?.selected).toBe(false);
    expect(button(second).accessibilityState?.selected).toBe(true);
    await press('11:30 · ' + t.visit.price + ' ' + price + ' · ' + t.visit.discount + ' −20%');
    expect(api.hold).toHaveBeenCalledWith(
      recent.slug,
      expect.objectContaining({ serviceId: 'cut', staffId: 'Ewa', start: slot.start }),
      expect.any(String),
    );
    button(b.reserve);
    expect([...texts].find((p) => p.testID === 'booking-selection')).toMatchObject({
      'aria-live': 'polite',
      children: ['11:30', ' · ', second],
    });
    expect([...texts].find((p) => p.role === 'group')?.accessibilityLabel).toBe(
      `Haircut, Ewa, ${t.visit.price} ${price}, ${t.visit.discount} −20%, ${t.visit.toPay} ${formatPrice(8000, 'PLN', locale)}`,
    );
    await press(b.back);
    expect(button('11:30').accessibilityState?.selected).toBe(true);
    await press(b.back);
    expect(button(/^Ewa,/).accessibilityState?.selected).toBe(true);
    await press(b.back);
    expect(button(/^Haircut,/).accessibilityState?.selected).toBe(true);
    expect(jest.mocked(AccessibilityInfo.sendAccessibilityEvent).mock.calls).toEqual(
      [
        b.pickService,
        b.chooseMaster,
        b.pickTime,
        b.summary,
        b.pickTime,
        b.chooseMaster,
        b.pickService,
      ].map((children) => [
        expect.objectContaining({ accessible: true, role: 'heading', children }),
        'focus',
      ]),
    );
    expect(jest.mocked(AccessibilityInfo.announceForAccessibility).mock.calls).toEqual([
      [first],
      [second],
      [second + ' · 11:30'],
    ]);
  },
);
