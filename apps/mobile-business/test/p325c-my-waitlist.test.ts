import { act, createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type MyWaitlist } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { MyWaitlistScreen } from '../src/screens/MyWaitlistScreen';

const { button, text, container } = vi.hoisted(() => ({
  button: vi.fn(
    (_props: {
      style?: unknown;
      a11yLabel?: string;
      label?: string;
      accessibilityLabel?: string;
      onPress: () => void;
    }) => null,
  ),
  text: vi.fn((_props: { style?: unknown; children: ReactNode }) => null),
  container: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  ScrollView: container,
  View: container,
  Text: text,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: container,
  Button: button,
  Pressable: button,
  ErrorText: text,
  Heading: text,
  LoadingCards: () => null,
}));
vi.mock('../src/screens/WaitlistSection', () => ({ WaitlistContacts: () => null }));

const t = DICTIONARIES.uk;
const client = {
  id: 'entry',
  firstName: 'Eva'.repeat(30),
  serviceName: 'Cut',
  serviceId: 'cut',
  date: '2026-10-25',
  createdAt: '2026-10-24T11:00:00Z',
  status: 'waiting' as const,
  anyStaff: true,
  needsPhone: false,
  phone: null,
  email: null,
  windowFrom: null,
  windowTo: null,
};
const free = {
  timezone: 'Europe/Warsaw',
  serviceId: 'cut',
  durationMinutes: 30,
  slots: ['00', '01'].map((hour) => ({
    date: client.date,
    time: '02:30',
    start: `${client.date}T${hour}:30:00Z`,
    staffIds: ['staff'],
    discountPercent: null,
  })),
};

let root: { render(node: ReactNode): void; unmount(): void };
afterEach(async () => {
  await act(async () => root?.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: 'Warsaw',
  role: 'staff' as const,
  currency: 'PLN',
};
async function setup() {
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
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const list = vi.spyOn(api, 'myWaitlist').mockResolvedValue({ items: [client] });
  const times = vi.spyOn(api, 'availability').mockResolvedValue(free);
  const render = async (staffId = 'staff', location = salon) => {
    text.mockClear();
    button.mockClear();
    await act(async () =>
      root.render(
        createElement(MyWaitlistScreen, {
          api,
          t,
          locale: 'uk',
          timeZone: free.timezone,
          salon: location,
          staffId,
          canBook: true,
          onBooked: vi.fn(),
          onBack: vi.fn(),
        }),
      ),
    );
  };
  return { list, times, render };
}
function find(label: string) {
  return button.mock.calls
    .map(([p]) => p)
    .reverse()
    .find((p) => (p.label ?? p.accessibilityLabel) === label);
}
function messages() {
  return text.mock.calls.map(([p]) => p.children);
}
async function press(label: string) {
  const action = find(label);
  expect(action, label).toBeDefined();
  button.mockClear();
  text.mockClear();
  await act(async () => {
    await action!.onPress();
  });
}

it('keeps an empty retry result when the timed-out list arrives late', async () => {
  const { list, render } = await setup();
  vi.useFakeTimers();
  let resolve!: (list: MyWaitlist) => void;
  list
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValueOnce({ items: [] });
  await render();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30001);
  });
  expect(messages()).not.toContain(t.mySpace.nobodyWaits);
  await press(t.retry);
  expect(messages()).toContain(t.mySpace.nobodyWaits);
  await act(async () => resolve({ items: [client] }));
  expect(find(t.mySpace.pick)).toBeUndefined();
  expect(list).toHaveBeenCalledTimes(2);
});

it.each(['staff', 'salon'])(
  'drops old cards on a %s switch even if the new read fails',
  async (scope) => {
    const { list, render } = await setup();
    await render();
    expect(find(t.mySpace.pick)?.a11yLabel).toBe(
      fill(t.mySpace.pickFor, { name: client.firstName }),
    );
    list.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ items: [] });
    if (scope === 'staff') await render('other');
    else await render('staff', { ...salon, locationId: 'other' });
    expect(list).toHaveBeenCalledTimes(2);
    expect(messages()).not.toContain(client.firstName);
    expect(find(t.mySpace.pick)).toBeUndefined();
    await press(t.retry);
    expect(messages()).toContain(t.mySpace.nobodyWaits);
  },
);

it('offers retry for a fractional duration instead of reporting no free times', async () => {
  const { times, render } = await setup();
  times.mockResolvedValueOnce({ ...free, durationMinutes: 0.5 });
  await render();
  await press(t.mySpace.pick);
  expect(messages()).not.toContain(t.mySpace.noTimes);
  await press(t.retry);
  expect(find('02:30 (GMT+1)')).toBeDefined();
});

it('bounds long names, staff tags and offset times to the card for 320 px at 200% text', async () => {
  const { render } = await setup();
  await render();
  const styleOf = (label: string) => text.mock.calls.find(([p]) => p.children === label)?.[0].style;
  expect(styleOf(client.firstName)).toMatchObject({ flexShrink: 1, maxWidth: '100%' });
  expect(styleOf(t.mySpace.anyone)).toMatchObject({ maxWidth: '100%' });
  await press(t.mySpace.pick);
  expect(find('02:30 (GMT+1)')?.style).toContainEqual(
    expect.objectContaining({ maxWidth: '100%', minHeight: 44 }),
  );
});
