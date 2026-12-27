import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ApiError,
  ClientApi,
  type BookingConfirmed,
  type ClientAppointment,
  type PublicLocation,
} from '../src/api';
import { formatPrice } from '../src/format';
import { DICTIONARIES, fill } from '../src/i18n';
import { BookingDone } from '../src/screens/booking/BookingDone';
import { bookingDoneWords } from '../src/screens/booking/bookingDoneWords';
import { promoWords } from '../src/screens/booking/promoWords';
import { visitProductsWords } from '../src/screens/visitProductsWords';

// Keep only mounted controls so closing the sheet removes its field and errors.
type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress?: () => void;
  onChangeText?: (value: string) => void;
  onSubmitEditing?: () => void;
  value?: string;
  role?: string;
  nativeID?: string;
  'aria-describedby'?: string;
};
const controls = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  });
  return props.onPress ? props.children : null;
}
jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    View: children,
    ScrollView: children,
    Modal: children,
    KeyboardAvoidingView: children,
    Text: mockControl,
    Pressable: mockControl,
    TextInput: mockControl,
    Platform: { OS: 'android', select: (options: { default: unknown }) => options.default },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: { create: (s: unknown) => s },
  };
});
jest.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
  useKeyboardFooter: () => ({ inset: 0 }),
}));
jest.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
jest.mock('../src/screens/VisitProductsCard', () => ({ useVisitQuantity: () => ({}) }));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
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
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const labels = () =>
  [...controls]
    .filter((p) => !p.onPress)
    .map(({ children }) => (Array.isArray(children) ? children.join('') : children));
const button = (label: string) =>
  [...controls].find((p) => p.onPress && p.accessibilityLabel === label);
const field = () => [...controls].find((p) => p.onChangeText);
const typeCode = async (value: string) => {
  await act(async () => field()!.onChangeText!(value));
};
async function press(label: string) {
  const target = button(label);
  expect(target).toBeDefined();
  expect(target!.disabled).toBeFalsy();
  await act(async () => target!.onPress!());
}

const visit = {
  id: 'visit',
  status: 'confirmed',
  canChange: true,
  date: '2030-05-01',
  time: '12:00',
  currency: 'PLN',
  service: { name: 'Cut', priceGrosze: 10000 },
  staff: { displayName: 'Anna' },
};
const discounted = {
  ...visit,
  promoCode: { code: 'MAY', currency: 'PLN', discountGrosze: 1500, percent: null },
} as ClientAppointment;
const wax = {
  id: 'a',
  productId: 'wax',
  name: 'Wax',
  status: 'reserved',
  quantity: 2,
  unitPriceGrosze: 1000,
  totalGrosze: 2000,
  photoId: null,
  createdAt: '2030-04-01T10:00:00Z',
} as const;

describe.each(['pl', 'en', 'uk', 'ru'] as const)('BookingDone in %s', (locale) => {
  const t = DICTIONARIES[locale],
    words = promoWords[locale];
  const money = (amount: number) => formatPrice(amount, 'PLN', locale);
  async function open(products = false, promo = false) {
    const api = new ClientApi('', { get: async () => null, set: async () => {} });
    jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
    const apply = jest.spyOn(api, 'applyPromo').mockResolvedValue(discounted);
    const read = jest.spyOn(api, 'appointment').mockResolvedValue(visit as ClientAppointment);
    const list = jest.spyOn(api, 'visitProducts').mockResolvedValue({
      currency: 'PLN',
      totalGrosze: products ? 2000 : 0,
      available: [],
      reservations: products ? [wax] : [],
      canChange: false,
    });
    const changed = jest.fn();
    await act(async () =>
      root.render(
        h(BookingDone, {
          api,
          t,
          locale,
          salon: { name: 'Studio', addressLine: 'A', city: 'Warsaw' } as PublicLocation,
          booked: {
            appointment: promo ? discounted : visit,
            manageToken: 'token',
          } as BookingConfirmed,
          products: {
            chosen: products ? ['wax', 'wax'] : [],
            result: { confirmed: products ? 2 : 0, unconfirmed: 0 },
            nameOf: () => undefined,
          },
          onChanged: changed,
          onSessionEnded: jest.fn(),
          onClose: jest.fn(),
          onVisits: jest.fn(),
        }),
      ),
    );
    expect(list).toHaveBeenCalledWith(visit.id);
    return { apply, read, changed };
  }
  function expectPromo() {
    expect(labels()).toEqual(
      expect.arrayContaining([
        'Cut · Anna · ' + money(8500),
        words.title + ' MAY',
        fill(words.discount, { amount: money(1500) }),
      ]),
    );
    expect(button(words.have)).toBeUndefined();
    expect(field()).toBeUndefined();
  }
  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])('shows products=%s and promo=%s', async (products, promo) => {
    await open(products, promo);
    expect(labels()).toContain(t.book.doneTitle);
    for (const line of [
      bookingDoneWords[locale].reserved,
      'Wax × 2',
      fill(visitProductsWords[locale].payment, { amount: money(2000) }),
    ]) {
      expect(labels().includes(line)).toBe(products);
    }
    if (promo) expectPromo();
    else {
      expect(labels()).toContain('Cut · Anna · ' + money(10000));
      expect(labels()).not.toContain(words.title + ' MAY');
      expect(button(words.have)).toBeDefined();
    }
  });
  it('trims input and updates the service price without losing products', async () => {
    const { apply, changed } = await open(true);
    await press(words.have);
    expect(field()).toMatchObject({ value: '', accessibilityLabel: words.title });
    await typeCode('   ');
    expect(button(words.apply)?.disabled).toBe(true);
    await act(async () => field()!.onSubmitEditing!());
    expect(apply).not.toHaveBeenCalled();
    await typeCode('  may  ');
    await press(words.apply);
    expect(apply).toHaveBeenCalledWith(visit.id, 'may');
    expect(changed).toHaveBeenCalledTimes(1);
    expectPromo();
    expect(labels()).toContain('Wax × 2');
  });
  it.each([
    ['PROMO_NOT_FOUND', words.notFound],
    ['PROMO_EXPIRED', words.expired],
    ['PROMO_USED_UP', words.usedUp],
    ['PROMO_FIRST_VISIT_ONLY', words.firstVisitOnly],
  ])('links %s to the field until cleared', async (code, message) => {
    const { apply, changed, read } = await open();
    apply.mockRejectedValueOnce(new ApiError(409, 'rejected', code));
    await press(words.have);
    await typeCode('OLD');
    await act(async () => field()!.onSubmitEditing!());
    expect(field()).toMatchObject({
      value: 'OLD',
      'aria-invalid': true,
      accessibilityHint: message,
    });
    const alert = [...controls].find((p) => p.role === 'alert');
    expect(alert?.nativeID).toBeTruthy();
    expect(field()!['aria-describedby']).toBe(alert?.nativeID);
    expect(labels()).toContain('! ' + message);
    expect(read).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    await typeCode('');
    expect(field()).toMatchObject({ value: '', 'aria-invalid': false });
    expect(labels()).not.toContain('! ' + message);
    expect(button(words.apply)?.disabled).toBe(true);
  });
  it('checks a lost response again before retrying and avoids a duplicate write', async () => {
    const { apply, read, changed } = await open();
    apply.mockRejectedValueOnce(new TypeError('offline'));
    await press(words.have);
    await typeCode('MAY');
    await press(words.apply);
    expect(read).toHaveBeenCalledWith(visit.id);
    expect(labels()).toContain('! ' + t.error.network);
    expect(field()?.value).toBe('MAY');
    expect(changed).not.toHaveBeenCalled();
    read.mockResolvedValueOnce(discounted);
    await press(words.apply);
    expect(read).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledTimes(1);
    expectPromo();
  });
});
