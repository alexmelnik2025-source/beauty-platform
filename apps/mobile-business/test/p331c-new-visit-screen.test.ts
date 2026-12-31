import { act, Children, createElement, isValidElement, type ReactNode } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { pl } from '../src/locales/pl';
import type { MyRights } from '../src/newVisit';
import { NewVisitScreen } from '../src/screens/NewVisitScreen';

type Control = {
  children?: ReactNode;
  action?: ReactNode;
  error?: ReactNode;
  busy?: boolean;
  accessibilityLabel?: string;
  a11yLabel?: string;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  onLayout?: (e: { nativeEvent: { layout: { height: number } } }) => void;
  style?: ViewStyle;
  contentStyle?: ViewStyle;
};
let page: Control;
vi.mock('../src/screens/VisitActionLayout', () => ({
  VisitActionLayout: (props: Control) => {
    page = props;
    return null;
  },
}));
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));
vi.mock('../src/settleHold', () => ({ useSettleHold: () => {} }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  FlatList: () => null,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2, scale: 1 }),
}));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  root = createRoot({
    nodeType: 1,
    tagName: 'DIV',
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function controls(node = page.children): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child)
      ? [child.props, ...(child.props.children ? controls(child.props.children) : [])]
      : [],
  );
}
function field(label: string) {
  return controls().find((c) => c.accessibilityLabel === label)!;
}
function save() {
  return controls(page.action)[0]!;
}
const date = '2027-01-15';
const visit = { id: 'saved', date };
const slots = {
  durationMinutes: 30,
  slots: [{ date, time: '11:00', start: date + 'T10:00:00Z', staffIds: ['anna'] }],
};
const submitted = {
  ...visit,
  customer: { name: 'Ewa', phone: '+48600500400' },
  source: 'manual',
  status: 'confirmed',
  staff: { id: 'anna' },
  service: { id: 'cut' },
  start: slots.slots[0]!.start,
  note: null,
  paymentMethod: null,
};
async function setup(locale: (typeof LOCALES)[number] = 'pl', time = '11:00') {
  const created = vi.fn();
  const createAppointment = vi.fn().mockResolvedValue(visit);
  const calendar = vi.fn().mockResolvedValue({ appointments: [] });
  const availability = vi.fn().mockResolvedValue(slots);
  const api = {
    services: async () => [
      {
        id: 'cut',
        active: true,
        name: 'Cut',
        staffIds: ['anna'],
        durationMinutes: 30,
        priceGrosze: 9000,
      },
    ],
    staff: async () => [{ id: 'anna', active: true, displayName: 'Anna', serviceIds: ['cut'] }],
    availability,
    createAppointment,
    calendar,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(NewVisitScreen, {
        api,
        locale,
        t: DICTIONARIES[locale],
        today: date,
        date,
        timeZone: 'Europe/Warsaw',
        salon: {
          orgId: 'o',
          orgName: 'O',
          locationId: 'l',
          locationName: 'L',
          role: 'owner',
          city: 'Warsaw',
          currency: 'PLN',
        },
        me: { role: 'owner', permissions: {} } as MyRights,
        mineId: null,
        preset: {
          serviceId: 'cut',
          staffId: 'anna',
          date,
          time,
          client: { name: 'Ewa', phone: '+48600500400', email: '' },
        },
        onBack: vi.fn(),
        onCreated: created,
      }),
    ),
  );
  return { created, createAppointment, calendar, availability };
}

it('locks the same handler immediately and ignores a late completion after leaving', async () => {
  const { created, createAppointment } = await setup();
  let resolve!: (value: typeof visit) => void;
  createAppointment.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const press = save().onPress!;
  await act(async () => {
    press();
    press();
  });
  expect(createAppointment).toHaveBeenCalledTimes(1);
  expect(save().busy).toBe(true);
  await act(async () => root.render(null));
  await act(async () => resolve(visit));
  expect(created).not.toHaveBeenCalled();
});

it.each([null, {}, { id: ' ', date }, { id: 'v' }])(
  'checks the calendar before repeating an incomplete save %j',
  async (reply) => {
    const { created, createAppointment, calendar } = await setup();
    createAppointment.mockResolvedValueOnce(reply);
    await act(async () => save().onPress!());
    expect(created).not.toHaveBeenCalled();
    expect(page.error).toBeTruthy();
    await act(async () => save().onPress!());
    expect(calendar).toHaveBeenCalledWith('o', 'l', date);
    expect(created).toHaveBeenCalledWith(visit);
  },
);

it('keeps local and server errors on the phone and clears them on edit', async () => {
  const { createAppointment } = await setup();
  const phone = () => field(pl.newVisit.phone);
  act(() => phone().onChangeText!('12'));
  await act(async () => save().onPress!());
  expect(phone().error).toBe(pl.newVisit.badPhone);
  expect(createAppointment).not.toHaveBeenCalled();
  act(() => phone().onChangeText!('+48600500400'));
  createAppointment.mockRejectedValueOnce(new ApiError(409, '', 'CUSTOMER_PHONE_EXISTS'));
  await act(async () => save().onPress!());
  expect(phone().error).toBe(pl.clientCard.phoneExists);
  expect(page.error).toBeNull();
  act(() => phone().onChangeText!('+48600500401'));
  expect(phone().error).toBeFalsy();
});

it.each(LOCALES)(
  'uses two columns and visible labels at 320px with doubled text (%s)',
  async (locale) => {
    await setup(locale, '');
    const measure = controls().find((c) => c.children === 'M')!;
    act(() => measure.onLayout!({ nativeEvent: { layout: { height: 40 } } }));
    const cell = controls().find(
      (c) => isValidElement<Control>(c.children) && c.children.props.accessibilityLabel === '11:00',
    )!;
    const { width, padding } = StyleSheet.flatten(cell.style)!;
    expect(width).toBe('50%');
    const available = 320 - 2 * Number(page.contentStyle?.padding);
    const buttonWidth = (available * parseFloat(String(width))) / 100 - 2 * Number(padding);
    expect(buttonWidth).toBeGreaterThanOrEqual(44);
    const text = controls(field('11:00').children)[0]!;
    expect(StyleSheet.flatten(text.style)?.maxWidth).toBe('100%');
    expect(controls().some((c) => c.children === DICTIONARIES[locale].newVisit.name)).toBe(true);
    expect(field('11:00').onPress).toBeDefined();
  },
);

it('ignores a delayed failure for the day that was left', async () => {
  const { availability } = await setup('pl', '');
  let reject!: (error: Error) => void;
  availability.mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  const change = (label: string) => controls().find((c) => c.a11yLabel === label)!.onPress!();
  await act(async () => change(pl.newVisit.nextDay));
  expect(availability).toHaveBeenLastCalledWith(
    'o',
    'l',
    expect.objectContaining({ date: '2027-01-16' }),
  );
  await act(async () => change(pl.newVisit.previousDay));
  await act(async () => reject(new Error('offline')));
  expect(field('11:00').onPress).toBeDefined();
});

it('recovers a lost confirmation without posting the same visit again', async () => {
  const { created, createAppointment, calendar } = await setup();
  createAppointment.mockRejectedValueOnce(new Error('offline'));
  await act(async () => save().onPress!());
  expect(page.error).toBeTruthy();
  calendar.mockResolvedValueOnce({ appointments: [submitted] });
  await act(async () => save().onPress!());
  expect(created).toHaveBeenCalledWith(expect.objectContaining(visit));
  expect(createAppointment).toHaveBeenCalledTimes(1);
});

it.each([
  ['no answer', new Error('timed out')],
  ['500', new ApiError(500, '', 'INTERNAL_ERROR')],
])(
  'J098: opens the first visit if the slow server saves it during the retry (%s)',
  async (_, e) => {
    const { created, createAppointment, calendar } = await setup();
    createAppointment
      .mockRejectedValueOnce(e)
      .mockRejectedValueOnce(new ApiError(409, '', 'SLOT_TAKEN'));
    await act(async () => save().onPress!());
    // The first check comes too early, the second one after the server has finished.
    calendar
      .mockResolvedValueOnce({ appointments: [] })
      .mockResolvedValueOnce({ appointments: [submitted] });
    await act(async () => save().onPress!());
    expect(created).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(visit));
    expect(createAppointment).toHaveBeenCalledTimes(2);
  },
);

it('J098: still offers other times when somebody else has taken this one', async () => {
  vi.stubGlobal('document', { activeElement: null });
  const { created, createAppointment, calendar, availability } = await setup();
  createAppointment
    .mockRejectedValueOnce(new Error('timed out'))
    .mockRejectedValueOnce(new ApiError(409, '', 'SLOT_TAKEN'));
  calendar.mockResolvedValue({
    appointments: [{ ...submitted, customer: { name: 'Ola', phone: '+48600500401' } }],
  });
  await act(async () => save().onPress!());
  await act(async () => save().onPress!());
  expect(created).not.toHaveBeenCalled();
  expect(availability).toHaveBeenCalledTimes(2);
  expect(field('11:00').onPress).toBeDefined();
});

it('J098: a limit answer keeps the form and the next tap saves once', async () => {
  const { created, createAppointment } = await setup();
  createAppointment.mockRejectedValueOnce(new ApiError(429, '', 'RATE_LIMITED'));
  await act(async () => save().onPress!());
  expect(controls(page.error).map((c) => c.children)).toContain(pl.error.tooMany);
  expect(field(pl.newVisit.phone)).toBeDefined();
  await act(async () => save().onPress!());
  expect(created).toHaveBeenCalledExactlyOnceWith(visit);
});
