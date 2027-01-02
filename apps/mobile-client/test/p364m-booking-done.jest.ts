import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Linking, StyleSheet, type TextProps } from 'react-native';
import { ClientApi, type BookingConfirmed, type PublicLocation } from '../src/api';
import { API_URL } from '../src/config';
import { formatDay, formatPrice } from '../src/format';
import { DICTIONARIES } from '../src/i18n';
import { BookingDone } from '../src/screens/booking/BookingDone';

type Control = TextProps & { disabled?: boolean; onPress?: () => void };
const mounted = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  });
  return props.onPress ? props.children : null;
}

jest.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => children,
  Text: mockControl,
  Pressable: mockControl,
  Linking: { openURL: jest.fn() },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'android', select: (options: { default: unknown }) => options.default },
  StyleSheet: {
    create: (styles: unknown) => styles,
    flatten: (style: unknown) => (Array.isArray(style) ? Object.assign({}, ...style) : style),
  },
}));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);
jest.mock('../src/screens/booking/BookedProducts', () => ({ BookedProducts: () => null }));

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
  jest.mocked(Linking.openURL).mockReset();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const t = DICTIONARIES.ru;
const salon = {
  name: 'Studio '.repeat(60).trim(),
  addressLine: 'Aleja '.repeat(40) + '12',
  city: 'Warszawa',
};
const visit = {
  id: 'visit',
  status: 'confirmed',
  canChange: true,
  date: '2030-05-01',
  time: '12:00',
  currency: 'PLN',
  service: { name: 'Стрижка и укладка '.repeat(30).trim(), priceGrosze: 10000 },
  staff: { displayName: 'Aleksandra'.repeat(30) },
};
const token = 'visit/a+b?x#1';
async function open(appointment: unknown = visit, manageToken = token) {
  const onClose = jest.fn();
  await act(async () =>
    root.render(
      h(BookingDone, {
        api: new ClientApi('', { get: async () => null, set: async () => {} }),
        locale: 'ru',
        t,
        salon: salon as PublicLocation,
        booked: { appointment, manageToken } as BookingConfirmed,
        products: { chosen: [], result: null, nameOf: () => undefined },
        onChanged: jest.fn(),
        onSessionEnded: jest.fn(),
        onVisits: jest.fn(),
        onClose,
      }),
    ),
  );
  return onClose;
}

function text(value: string) {
  return [...mounted].find(
    ({ children }) => (Array.isArray(children) ? children.join('') : children) === value,
  );
}
function button(label: string) {
  return [...mounted].find((p) => p.onPress && p.accessibilityLabel === label);
}
function press(label: string) {
  const target = button(label);
  if (!target?.onPress || target.disabled) throw new Error(`Unavailable button: ${label}`);
  target.onPress();
}

it.each(['date', 'time'])(
  'omits a partial timestamp without %s and lets the client close',
  async (field) => {
    const close = await open({ ...visit, [field]: undefined });
    expect(text(t.error.generic)?.role).toBe('alert');
    expect(text(t.book.doneTitle)).toBeUndefined();
    expect(button(t.visit.addToCalendar)).toBeUndefined();
    for (const { children } of mounted) {
      const label = Array.isArray(children) ? children.join('') : children;
      if (typeof label === 'string') {
        expect(label).not.toContain(visit.time);
        expect(label).not.toContain(formatDay(visit.date, 'ru'));
      }
    }
    await act(async () => press(t.salon.closePhoto));
    expect(close).toHaveBeenCalledTimes(1);
  },
);

it('preserves the full timestamp but hides protected actions for a blank token', async () => {
  await open(visit, '  ');
  expect(text(t.error.generic)?.role).toBe('alert');
  expect(text(`${visit.time} · ${formatDay(visit.date, 'ru')}`)).toBeDefined();
  for (const label of [t.visit.addToCalendar, t.visit.move, t.visit.cancel, t.visit.share]) {
    expect(button(label)).toBeUndefined();
  }
});

it('allows long names and address to wrap at 320px with 200% text', async () => {
  await open();
  const brand = text(salon.name.toUpperCase());
  expect(StyleSheet.flatten(brand?.style)).toMatchObject({ flex: 1, minWidth: 0 });
  const details = text(
    `${visit.service.name} · ${visit.staff.displayName} · ${formatPrice(10000, 'PLN', 'ru')}`,
  );
  const address = text(`${salon.addressLine}, ${salon.city}`);
  for (const line of [brand, details, address]) {
    expect(line).toBeDefined();
    expect(line?.numberOfLines).toBeUndefined();
    expect(line?.allowFontScaling).not.toBe(false);
    expect(StyleSheet.flatten(line?.style)?.lineHeight).toBeUndefined();
  }
  expect(button(t.salon.closePhoto)).toBeDefined();
});

it('reports a failed calendar launch and opens the encoded link only once on double retry', async () => {
  const retry = Promise.withResolvers<void>();
  const launch = jest
    .mocked(Linking.openURL)
    .mockRejectedValueOnce(new Error('No calendar handler'))
    .mockReturnValueOnce(retry.promise);
  await open();
  const add = t.visit.addToCalendar;
  await act(async () => press(add));
  expect(text(t.error.generic)?.role).toBe('alert');
  expect(text(t.visit.calendarAdded)).toBeUndefined();
  expect(text(t.book.doneTitle)).toBeDefined();

  await act(async () => {
    press(add);
    press(add);
  });
  const url = `${API_URL}/v1/public/appointments/visit%2Fa%2Bb%3Fx%231/calendar.ics`;
  expect(launch.mock.calls).toEqual([[url], [url]]);
  expect(text(t.error.generic)).toBeUndefined();
  expect(text(t.visit.calendarAdded)).toBeUndefined();
  await act(async () => retry.resolve());
  expect(text(t.visit.calendarAdded)?.role).toBe('status');
  expect(text(t.error.generic)).toBeUndefined();
});
