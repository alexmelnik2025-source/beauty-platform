import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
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
import { DICTIONARIES } from '../src/i18n';
import { BookingDone } from '../src/screens/booking/BookingDone';
import { promoWords } from '../src/screens/booking/promoWords';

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
  onAccessibilityEscape?: () => void;
  style?: unknown;
  'aria-describedby'?: string;
};
const controls = new Set<Control>();
function useControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  });
}
function mockControl(props: Control) {
  useControl(props);
  return props.onPress ? props.children : null;
}
jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    View: (props: Control) => {
      useControl(props);
      return props.children;
    },
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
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
jest.mock('../src/screens/booking/BookedProducts', () => ({ BookedProducts: () => null }));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
    .filter(
      (p) =>
        !p.onPress &&
        (typeof p.children === 'string' ||
          (Array.isArray(p.children) && p.children.every((child) => typeof child === 'string'))),
    )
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
const t = DICTIONARIES.ru;
const words = promoWords.ru;
const discounted = {
  ...visit,
  promoCode: { code: 'NEW', currency: 'PLN', discountGrosze: 1500, percent: null },
} as ClientAppointment;

async function open(appointment: Partial<ClientAppointment> = visit as ClientAppointment) {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const apply = jest.spyOn(api, 'applyPromo').mockResolvedValue(discounted);
  const read = jest.spyOn(api, 'appointment').mockResolvedValue(visit as ClientAppointment);
  const changed = jest.fn();
  await act(async () =>
    root.render(
      h(BookingDone, {
        key: appointment.id,
        api,
        t,
        locale: 'ru',
        salon: { name: 'Studio', addressLine: 'A', city: 'Warsaw' } as PublicLocation,
        booked: { appointment, manageToken: 'token' } as BookingConfirmed,
        products: { chosen: [], result: { confirmed: 0, unconfirmed: 0 }, nameOf: () => undefined },
        onChanged: changed,
        onSessionEnded: jest.fn(),
        onClose: jest.fn(),
        onVisits: jest.fn(),
      }),
    ),
  );
  return { apply, read, changed };
}

async function startPending() {
  const screen = await open();
  let resolve!: (value: ClientAppointment) => void;
  let reject!: (error: Error) => void;
  screen.apply.mockReturnValueOnce(
    new Promise<ClientAppointment>((yes, no) => {
      resolve = yes;
      reject = no;
    }),
  );
  await press(words.have);
  await typeCode('NEW');
  const submit = button(words.apply)!.onPress!;
  await act(async () => {
    submit();
    submit();
  });
  expect(screen.apply).toHaveBeenCalledTimes(1);
  return { ...screen, resolve, reject };
}

it('keeps the promo price without a total discount or phone when the change deadline passed', async () => {
  await open({ ...discounted, canChange: false, end: '2099-05-01T10:30:00Z' });
  expect(labels()).toContain('Cut · Anna · ' + formatPrice(8500, 'PLN', 'ru'));
  expect(labels()).toContain(t.visit.tooLateHint);
  expect(labels()).toContain(words.title + ' NEW');
  expect(button(t.visit.move)).toBeUndefined();
  expect([...controls].some((p) => p.accessibilityLabel?.startsWith(t.visit.callSalon))).toBe(
    false,
  );
});

it('omits the calendar while awaiting approval and stacks change actions at 320px and 200% text', async () => {
  await open({ ...visit, awaitingApproval: true } as ClientAppointment);
  expect(labels()).toContain(t.book.doneTitleWaiting);
  expect(button(t.visit.addToCalendar)).toBeUndefined();
  expect(button(t.visit.cancel)).toBeDefined();
  expect(button(t.visit.move)).toBeDefined();
  expect([...controls].map((p) => p.style)).toContainEqual([
    expect.objectContaining({ flexDirection: 'row', flexWrap: 'wrap' }),
    { flexDirection: 'column' },
  ]);
});

it('replaces an unknown code alert with expiry and accepts a third attempt in the same sheet', async () => {
  const { apply, read, changed } = await open();
  await press(words.have);
  for (const [code, reason, message] of [
    ['TYPO', 'PROMO_NOT_FOUND', words.notFound],
    ['OLD', 'PROMO_EXPIRED', words.expired],
  ] as const) {
    apply.mockRejectedValueOnce(new ApiError(409, 'rejected', reason));
    await typeCode(code);
    await press(words.apply);
    expect([...controls].filter((p) => p.role === 'alert')).toHaveLength(1);
    expect(field()?.['aria-describedby']).toBe(
      [...controls].find((p) => p.role === 'alert')?.nativeID,
    );
    expect(field()).toMatchObject({ accessibilityHint: message, value: code });
    expect(changed).not.toHaveBeenCalled();
  }
  await typeCode('NEW');
  await act(async () => field()!.onSubmitEditing!());
  expect(apply.mock.calls).toEqual([
    ['visit', 'TYPO'],
    ['visit', 'OLD'],
    ['visit', 'NEW'],
  ]);
  expect(read).not.toHaveBeenCalled();
  expect(changed).toHaveBeenCalledTimes(1);
  expect(field()).toBeUndefined();
  expect(labels()).toContain(words.title + ' NEW');
});

it('blocks repeat submission and escape until the server confirms the discount', async () => {
  const { apply, resolve, changed } = await startPending();
  await act(async () => {
    field()!.onSubmitEditing!();
    [...controls].find((p) => p.onAccessibilityEscape)!.onAccessibilityEscape!();
  });
  for (const label of [words.apply, t.book.toVisits, t.visit.move, t.visit.cancel, t.visit.share]) {
    expect(button(label)?.disabled).toBe(true);
  }
  expect(apply).toHaveBeenCalledTimes(1);
  expect(changed).not.toHaveBeenCalled();
  await act(async () => resolve(discounted));
  expect(changed).toHaveBeenCalledTimes(1);
  expect(button(t.book.toVisits)).toBeDefined();
  expect(button(t.book.toVisits)?.disabled).toBeFalsy();
  expect(labels()).toContain(words.title + ' NEW');
});

it('recovers a server error by reading the saved code while a second tap cannot write again', async () => {
  const { apply, reject, read, changed } = await startPending();
  let finish!: (value: ClientAppointment) => void;
  read.mockReturnValueOnce(
    new Promise<ClientAppointment>((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () => reject(new ApiError(503, 'unavailable')));
  expect(read).toHaveBeenCalledWith(visit.id);
  expect(button(words.apply)?.disabled).toBe(true);
  await act(async () => field()!.onSubmitEditing!());
  await act(async () => finish(discounted));
  expect(apply).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(labels()).toContain(words.title + ' NEW');
  expect(field()).toBeUndefined();
});

it('keeps a new booking editable when the previous booking receives a late refusal', async () => {
  const old = await startPending();
  const next = await open({ ...visit, id: 'next' } as ClientAppointment);
  await press(words.have);
  await typeCode('OTHER');
  await act(async () => old.reject(new ApiError(409, 'expired', 'PROMO_EXPIRED')));
  expect(field()).toMatchObject({ value: 'OTHER', 'aria-invalid': false });
  expect(labels()).not.toContain('! ' + words.expired);
  expect(old.changed).not.toHaveBeenCalled();
  expect(next.changed).not.toHaveBeenCalled();
  expect(next.apply).not.toHaveBeenCalled();
  expect(button(words.apply)).toBeDefined();
  expect(button(words.apply)?.disabled).toBeFalsy();
});
