import { act, createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type MyWaitlist, type Availability } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { MyWaitlistScreen } from '../src/screens/MyWaitlistScreen';

const { button, text, container } = vi.hoisted(() => ({
  button: vi.fn(
    (_props: { label?: string; accessibilityLabel?: string; onPress: () => void }) => null,
  ),
  text: vi.fn((_props: { children: ReactNode }) => null),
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

const t = DICTIONARIES.ru;
const client = {
  id: 'entry',
  firstName: 'Eva',
  serviceName: 'Cut',
  serviceId: 'cut',
  date: '2026-10-25',
  createdAt: '2026-10-24T11:00:00Z',
  status: 'waiting' as const,
  anyStaff: false,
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
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
async function mount(row: unknown = client, availability: unknown = free) {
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
  vi.spyOn(api, 'myWaitlist')
    .mockResolvedValueOnce({ items: [row] } as MyWaitlist)
    .mockResolvedValue({ items: [client] });
  vi.spyOn(api, 'availability')
    .mockResolvedValueOnce(availability as Availability)
    .mockResolvedValue(free);
  vi.spyOn(api, 'createAppointment').mockResolvedValue(
    {} as Awaited<ReturnType<BusinessApi['createAppointment']>>,
  );
  await act(async () =>
    root.render(
      createElement(MyWaitlistScreen, {
        api,
        t,
        locale: 'ru',
        timeZone: free.timezone,
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId: 'loc',
          locationName: 'Salon',
          city: 'Warsaw',
          role: 'owner',
          currency: 'PLN',
        },
        staffId: 'staff',
        canBook: true,
        onBooked: vi.fn(),
        onBack: vi.fn(),
      }),
    ),
  );
  return api;
}
function find(label: string) {
  return button.mock.calls
    .map(([props]) => props)
    .reverse()
    .find((p) => (p.label ?? p.accessibilityLabel) === label);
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

it.each([null, { ...client, date: '2026-02-31' }, { ...client, windowFrom: '10:00' }])(
  'allows retry for an invalid entry %j',
  async (row) => {
    await mount(row);
    expect(find(t.mySpace.pick)).toBeUndefined();
    await press(t.retry);
    expect(find(t.mySpace.pick)).toBeDefined();
  },
);
it.each([{}, { ...free, durationMinutes: undefined }])(
  'retries incomplete availability %j',
  async (response) => {
    await mount(client, response);
    await press(t.mySpace.pick);
    expect(text.mock.calls.map(([p]) => p.children)).not.toContain(t.mySpace.noTimes);
    await press(t.retry);
    expect(find('02:30 (GMT+1)')).toBeDefined();
  },
);
it('keeps the selected Warsaw offset through booking and confirmation', async () => {
  const api = await mount();
  await press(t.mySpace.pick);
  const time = '02:30 (GMT+1)';
  await press(time);
  await press(fill(t.mySpace.book, { time }));
  expect(api.createAppointment).toHaveBeenCalledWith(
    'org',
    'loc',
    expect.objectContaining({ start: free.slots[1]!.start }),
  );
  expect(text.mock.calls.some(([p]) => String(p.children).includes(time))).toBe(true);
});

it('accepts a window ending at midnight and a valid empty schedule', async () => {
  await mount({ ...client, windowFrom: '22:00', windowTo: '24:00' }, { ...free, slots: [] });
  await press(t.mySpace.pick);
  expect(text.mock.calls.map(([p]) => p.children)).toContain(t.mySpace.noTimes);
  expect(find(t.retry)).toBeUndefined();
});

it('still offers all-day booking when both window fields are omitted', async () => {
  await mount({ ...client, windowFrom: undefined, windowTo: undefined });
  await press(t.mySpace.pick);
  expect(find('02:30 (GMT+1)')).toBeDefined();
});
