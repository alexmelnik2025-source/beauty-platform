import { act, Children, createElement, isValidElement, type ReactNode } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import type { MyRights } from '../src/newVisit';
import { NewVisitScreen } from '../src/screens/NewVisitScreen';

type Control = {
  children?: ReactNode;
  action?: ReactNode;
  error?: ReactNode;
  contentStyle?: ViewStyle;
  disabled?: boolean;
  checked?: boolean;
  label?: string;
  field?: string;
  onChange?: () => void;
  accessibilityState?: { selected: boolean };
  accessibilityRole?: string;
  accessibilityLabel?: string;
  a11yLabel?: string;
  onPress?: () => void;
  onLayout?: (e: { nativeEvent: { layout: { height: number } } }) => void;
  style?: ViewStyle;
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
  Keyboard: { dismiss: vi.fn() },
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
const date = '2027-10-31';
const visit = { id: 'saved', date };
const available = {
  timezone: 'Europe/Warsaw',
  durationMinutes: 30,
  slots: [{ date, time: '11:00', start: date + 'T10:00:00Z', staffIds: ['anna'] }],
};
async function setup(availability = vi.fn().mockResolvedValue(available)) {
  const created = vi.fn();
  const createAppointment = vi.fn().mockResolvedValue(visit);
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
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(NewVisitScreen, {
        api,
        locale: 'pl',
        t: pl,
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
          time: '',
          client: { name: 'Ewa', phone: '+48600500400', email: '' },
        },
        onBack: vi.fn(),
        onCreated: created,
      }),
    ),
  );
  return { created, createAppointment, availability };
}

const n = pl.newVisit;
const timeGroup = () => controls().find((c) => c.label === n.time)!;
const press = async (label: string) => {
  const button = controls().find((c) => (c.accessibilityLabel ?? c.a11yLabel) === label);
  expect(button?.disabled).not.toBe(true);
  await act(async () => button!.onPress!());
};

it.each([false, true])(
  'submits the chosen confirmation option (%s) and keeps reminders visible',
  async (skip) => {
    const { createAppointment } = await setup();
    const checkbox = () => controls().find((c) => c.label === 'Nie wysyłaj potwierdzenia')!;
    expect(checkbox().checked).toBe(false);
    await act(async () => checkbox().onPress!());
    expect(checkbox().checked).toBe(true);
    if (!skip) await act(async () => checkbox().onPress!());
    await press('11:00');
    expect(
      controls().some(
        (c) => typeof c.children === 'string' && c.children.startsWith('Przypomnienia'),
      ),
    ).toBe(true);
    await act(async () => save().onPress!());
    expect(createAppointment).toHaveBeenCalledTimes(1);
    expect(createAppointment.mock.calls[0]![2].skipConfirmation).toBe(skip || undefined);
  },
);

it.each([
  { slots: [] },
  { durationMinutes: 30 },
  { slots: [{ ...available.slots[0], staffIds: ['other'] }] },
])('shows no times and rejects saving without a time for %j', async (reply) => {
  const { createAppointment } = await setup(vi.fn().mockResolvedValue(reply));
  expect(controls().some((c) => c.children === n.noTimes)).toBe(true);
  expect(field('11:00')).toBeUndefined();
  await act(async () => save().onPress!());
  expect(timeGroup().error).toBe(n.pickTime);
  expect(createAppointment).not.toHaveBeenCalled();
});

it('refreshes after a conflict and submits the replacement once on a double tap', async () => {
  const { availability, createAppointment, created } = await setup();
  const replacement = { ...available.slots[0], time: '12:00', start: date + 'T11:00:00Z' };
  availability.mockResolvedValueOnce({ ...available, slots: [replacement] });
  createAppointment.mockRejectedValueOnce(new ApiError(409, '', 'SLOT_TAKEN'));
  await press('11:00');
  await act(async () => save().onPress!());
  expect(timeGroup().error).toBe(n.problem.taken);
  expect(page.error).toBeNull();
  expect(created).not.toHaveBeenCalled();
  expect(field('11:00')).toBeUndefined();
  await press('12:00');
  expect(timeGroup().error).toBeFalsy();
  const submit = save().onPress!;
  await act(async () => {
    submit();
    submit();
  });
  expect(createAppointment).toHaveBeenCalledTimes(2);
  const original = createAppointment.mock.calls[0]![2];
  expect(original).toMatchObject({
    serviceId: 'cut',
    staffId: 'anna',
    customer: { name: 'Ewa' },
    start: available.slots[0]!.start,
  });
  expect(createAppointment).toHaveBeenLastCalledWith('o', 'l', {
    ...original,
    start: replacement.start,
  });
  expect(created).toHaveBeenCalledExactlyOnceWith(visit);
});

it('keeps the retried day when the first day succeeds late', async () => {
  let complete!: (result: typeof available) => void;
  const next = '2027-11-01';
  const slot = { ...available.slots[0], date: next, time: '14:00', start: next + 'T13:00:00Z' };
  const availability = vi
    .fn()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    )
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...available, slots: [slot] });
  const { createAppointment } = await setup(availability);
  expect(save().disabled).toBe(true);
  await press(n.nextDay);
  expect(save().disabled).toBe(true);
  await press(`${pl.day.refresh}: ${n.time}`);
  expect(availability).toHaveBeenLastCalledWith('o', 'l', expect.objectContaining({ date: next }));
  await press('14:00');
  await act(async () => complete(available));
  expect(save().disabled).toBe(false);
  await act(async () => save().onPress!());
  expect(createAppointment).toHaveBeenCalledExactlyOnceWith(
    'o',
    'l',
    expect.objectContaining({ start: slot.start }),
  );
});

it('distinguishes both 02:30 buttons at 320 px with doubled text and saves the second instant', async () => {
  const slots = ['00', '01'].map((hour) => ({
    date,
    time: '02:30',
    start: date + 'T' + hour + ':30:00Z',
    staffIds: ['anna'],
  }));
  const { createAppointment } = await setup(vi.fn().mockResolvedValue({ ...available, slots }));
  const measure = controls().find((c) => c.children === 'M')!;
  act(() => measure.onLayout!({ nativeEvent: { layout: { height: 40 } } }));
  const early = '02:30 (GMT+2)';
  const late = '02:30 (GMT+1)';
  for (const label of [early, late]) {
    const button = field(label);
    const cell = controls().find(
      (c) => isValidElement<Control>(c.children) && c.children.props === button,
    )!;
    const { width, padding } = StyleSheet.flatten(cell.style)!;
    const rowWidth = 320 - 2 * Number(page.contentStyle?.padding);
    const cellWidth = (rowWidth * parseFloat(String(width))) / 100;
    expect(width).toBe('50%');
    expect(cellWidth - 2 * Number(padding)).toBeGreaterThanOrEqual(44);
    expect(button.accessibilityRole).toBe('button');
    expect(StyleSheet.flatten(button.style)?.minHeight).toBeGreaterThanOrEqual(44);
    const text = controls(button.children)[0]!;
    expect(text.children).toBe(label);
    expect(StyleSheet.flatten(text.style)?.maxWidth).toBe('100%');
  }
  await press(late);
  act(() => controls().find((c) => c.field === n.time)!.onChange!());
  expect(field(early).accessibilityState?.selected).toBe(false);
  expect(field(late).accessibilityState?.selected).toBe(true);
  await act(async () => save().onPress!());
  expect(createAppointment).toHaveBeenCalledExactlyOnceWith(
    'o',
    'l',
    expect.objectContaining({ start: slots[1]!.start }),
  );
});
