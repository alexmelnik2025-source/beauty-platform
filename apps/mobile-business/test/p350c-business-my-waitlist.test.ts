import { act, Children, createElement, isValidElement, useEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type AppointmentDetail, type MyWaitlist } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { MyWaitlistScreen } from '../src/screens/MyWaitlistScreen';

type ElementProps = {
  children?: ReactNode;
  role?: string;
  style?: { flexWrap?: string; height?: number };
  numberOfLines?: number;
  allowFontScaling?: boolean;
  accessibilityLiveRegion?: string;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  label?: string;
  a11yLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  onPress?: () => void | Promise<void>;
};

// Keep only mounted controls, including across asynchronous refreshes.
const mounted = new Set<ElementProps>();
function Element(props: ElementProps) {
  useEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return Children.toArray(props.children).filter(isValidElement);
}
const viewport = { width: 320, height: 640, fontScale: 2, scale: 1 };
vi.mock('react-native', () => ({
  useWindowDimensions: () => viewport,
  StyleSheet: { create: (styles: unknown) => styles },
  ScrollView: Element,
  View: Element,
  Text: Element,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: Element,
  Pressable: Element,
  Card: Element,
  Heading: Element,
  ErrorText: Element,
  LoadingCards: Element,
}));
vi.mock('../src/screens/WaitlistSection', () => ({ WaitlistContacts: () => null }));

const t = DICTIONARIES.pl;
const s = t.mySpace;
const client = {
  id: 'entry',
  firstName: 'Aleksandra',
  serviceId: 'cut',
  serviceName: 'Cut',
  date: '2026-12-31',
  createdAt: '2026-12-30T09:00:00Z',
  status: 'waiting' as const,
  anyStaff: false,
  needsPhone: false,
  phone: null,
  email: null,
  windowFrom: null,
  windowTo: null,
};
const slot = {
  date: client.date,
  time: '10:00',
  start: '2026-12-31T09:00:00Z',
  staffIds: ['staff'],
  discountPercent: null,
};
const book = fill(s.book, { time: slot.time });
const pick = (name: string) => fill(s.pickFor, { name });
const saved = {} as AppointmentDetail;

let root: { render(node: ReactNode): void; unmount(): void };
afterEach(async () => {
  await act(async () => root?.unmount());
  vi.unstubAllGlobals();
});

async function setup(items: MyWaitlist['items'] = [client]) {
  vi.stubGlobal('window', {
    HTMLIFrameElement: class {},
    innerWidth: viewport.width,
    innerHeight: viewport.height,
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = await vi.importActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const list = vi
    .spyOn(api, 'myWaitlist')
    .mockResolvedValueOnce({ items })
    .mockResolvedValue({ items: [] });
  const times = vi.spyOn(api, 'availability').mockResolvedValue({
    timezone: 'Europe/Warsaw',
    serviceId: client.serviceId,
    durationMinutes: 30,
    slots: [slot],
  });
  const save = vi.spyOn(api, 'createAppointment').mockResolvedValue(saved);
  const onBooked = vi.fn();
  await act(async () =>
    root.render(
      createElement(MyWaitlistScreen, {
        api,
        t,
        locale: 'pl',
        timeZone: 'Europe/Warsaw',
        staffId: 'staff',
        canBook: true,
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId: 'loc',
          locationName: 'Salon',
          city: 'Warsaw',
          role: 'staff',
          currency: 'PLN',
        },
        onBack: vi.fn(),
        onBooked,
      }),
    ),
  );
  return { list, times, save, onBooked };
}
function text(value: string) {
  return [...mounted].find((p) => p.children === value);
}
function button(label: string) {
  return [...mounted].find(
    (p) => p.onPress && (p.a11yLabel ?? p.accessibilityLabel ?? p.label) === label,
  );
}
async function press(label: string) {
  const control = button(label);
  expect(control?.onPress, label).toBeDefined();
  expect(control?.disabled || control?.busy).toBeFalsy();
  await act(async () => {
    await control!.onPress!();
  });
}
async function select(name = client.firstName) {
  await press(pick(name));
  await press(slot.time);
}
function pendingSave() {
  let finish!: (value: AppointmentDetail) => void;
  const request = new Promise<AppointmentDetail>((resolve) => {
    finish = resolve;
  });
  return { request, finish: () => finish(saved) };
}

it('removes the last client while the empty list refresh is still pending', async () => {
  const { list, onBooked } = await setup();
  let finish!: (value: MyWaitlist) => void;
  list.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await select();
  await press(book);
  expect(list).toHaveBeenCalledTimes(2);
  expect(text(client.firstName)).toBeUndefined();
  expect(button(book)).toBeUndefined();
  expect(button(pick(client.firstName))).toBeUndefined();
  await act(async () => finish({ items: [] }));
  expect(text(s.nobodyWaits)?.role).toBe('status');
  expect(onBooked).toHaveBeenCalledTimes(1);
});

it('keeps similar long names distinguishable and the selected name in the live confirmation', async () => {
  const prefix = 'Aleksandra Maria '.repeat(6);
  const firstName = prefix + 'A';
  const secondName = prefix + 'B';
  const { save } = await setup([
    { ...client, firstName },
    { ...client, id: 'second', firstName: secondName },
  ]);
  for (const name of [firstName, secondName]) {
    expect(button(pick(name))?.label).toBe(s.pick);
    const heading = [...mounted].find((p) =>
      Children.toArray(p.children).some(
        (child) => isValidElement<ElementProps>(child) && child.props.children === name,
      ),
    );
    expect(heading?.style?.flexWrap).toBe('wrap');
    expect(text(name)).toBeDefined();
    expect(text(name)?.numberOfLines).toBeUndefined();
    expect(text(name)?.allowFontScaling).not.toBe(false);
  }
  await select(secondName);
  await press(book);
  expect(save).toHaveBeenCalledWith(
    'org',
    'loc',
    expect.objectContaining({ waitlistEntryId: 'second' }),
  );
  const status = [...mounted].find((p) => p.accessibilityLiveRegion === 'polite');
  expect(status?.role).toBe('status');
  expect(status?.children).toContain(secondName);
  expect(status?.numberOfLines).toBeUndefined();
  expect(status?.style?.height).toBeUndefined();
});

it('wraps a full row of times at 320 px and allows 200% text without a fixed height', async () => {
  const { times } = await setup();
  const slots = Array.from({ length: 6 }, (_, index) => ({
    ...slot,
    time: `${10 + index}:00`,
    start: `${client.date}T${String(9 + index).padStart(2, '0')}:00:00Z`,
  }));
  times.mockResolvedValueOnce({
    timezone: 'Europe/Warsaw',
    serviceId: client.serviceId,
    durationMinutes: 30,
    slots,
  });
  await press(pick(client.firstName));
  const group = [...mounted].find((p) => p.role === 'group' && p.accessibilityLabel === s.pick);
  expect(group?.style?.flexWrap).toBe('wrap');
  let rowWidth = 0;
  for (const { time } of slots) {
    const control = button(time);
    const style = Object.assign({}, ...[control?.style].flat().filter(Boolean));
    rowWidth += style.minWidth;
    expect(style.height).toBeUndefined();
    expect(text(time)).toBeDefined();
    expect(text(time)?.allowFontScaling).not.toBe(false);
    expect(text(time)?.numberOfLines).toBeUndefined();
  }
  expect(rowWidth).toBeGreaterThan(viewport.width);
  await press('15:00');
  expect(button('15:00')?.accessibilityState?.selected).toBe(true);
});

it('retains the selected start after a network failure and retries the same booking', async () => {
  const { save, list, onBooked } = await setup();
  save.mockRejectedValueOnce(new Error('offline'));
  await select();
  await press(book);
  expect(text(t.error.network)).toBeDefined();
  expect(button(slot.time)?.accessibilityState?.selected).toBe(true);
  expect(list).toHaveBeenCalledTimes(1);
  expect(onBooked).not.toHaveBeenCalled();
  await press(book);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
  expect(text(t.error.network)).toBeUndefined();
  expect(onBooked).toHaveBeenCalledTimes(1);
});

it('accepts only one same-tick booking and locks the other client until it finishes', async () => {
  const { save, onBooked } = await setup([client, { ...client, id: 'other', firstName: 'Ewa' }]);
  const pending = pendingSave();
  save.mockReturnValueOnce(pending.request);
  await select();
  const submit = button(book)!.onPress!;
  await act(async () => {
    void submit();
    void submit();
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(button(book)?.busy).toBe(true);
  expect(button(pick('Ewa'))?.disabled).toBe(true);
  expect(button(s.close)?.disabled).toBe(true);
  expect(button(slot.time)?.disabled).toBe(true);
  await act(async () => pending.finish());
  expect(onBooked).toHaveBeenCalledTimes(1);
});

it('ignores a booking response after leaving the screen', async () => {
  const { save, list, onBooked } = await setup();
  const pending = pendingSave();
  save.mockReturnValueOnce(pending.request);
  await select();
  await act(async () => {
    void button(book)!.onPress!();
  });
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => pending.finish());
  expect(onBooked).not.toHaveBeenCalled();
  expect(list).toHaveBeenCalledTimes(1);
});
