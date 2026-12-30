import type { PublicHours } from '../src/openNow';
import { MyClientsScreen } from '../src/screens/MyClientsScreen';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { BusinessApi, type Location, type MyClientList } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ClientsNowCard } from '../src/screens/ClientsNowCard';
import type { SalonChoice } from '../src/screens/SalonsScreen';
// Keep only mounted controls and text, including updates from memoized children.
type ElementProps = {
  numberOfLines?: number;
  allowFontScaling?: boolean;
  role?: string;
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  'aria-describedby'?: string;
  nativeID?: string;
  a11yLabel?: string;
  accessibilityRole?: string;
  onPress?: () => void;
};
const mockMounted = new Set<ElementProps>();
function mockElement(props: ElementProps) {
  const React = jest.requireActual<typeof import('react')>('react');
  React.useEffect(() => {
    mockMounted.add(props);
    return () => {
      mockMounted.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 844, fontScale: 2, scale: 1 }),
  Pressable: mockElement,
  View: mockElement,
  TextInput: mockElement,
  Text: mockElement,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockElement,
  Pressable: mockElement,
  Heading: mockElement,
  LoadingCards: mockElement,
  ErrorText: mockElement,
}));

jest.mock('../src/formFields', () => ({ FormField: mockElement }));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: mockElement }));
const t = DICTIONARIES.pl;
const date = '2026-12-23';
const timeZone = 'Europe/Warsaw';
const salon: SalonChoice = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
};
let root: { render(node: ReactNode): void; unmount(): void };
let api: BusinessApi;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
  api = new BusinessApi('', { get: async () => null, set: async () => {} });
  jest.useFakeTimers({ now: Date.parse(date + 'T09:00:00Z') });
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const client = {
  id: 'private-id',
  name: 'Anna Kowalska',
  visits: 2,
  lastVisitAt: '2026-12-22T09:00:00Z',
  phone: 'private-phone',
  email: 'private-email',
  notes: 'private-notes',
};
const location = { onlineBookingEnabled: true, slug: 'studio', phone: 'private-phone' } as Location;
const closed = { timezone: timeZone, openingHours: [], todayHours: { date, intervals: [] } };
const texts = () =>
  [...mockMounted]
    .flatMap((p) => [p.children, p.accessibilityLabel, p.a11yLabel, p.label])
    .filter((v) => typeof v === 'string');
async function list() {
  await act(async () =>
    root.render(h(MyClientsScreen, { api, t, salon, locale: 'pl', timeZone, onBack: jest.fn() })),
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
}
function card(choice: SalonChoice) {
  return act(async () =>
    root.render(h(ClientsNowCard, { api, t, salon: choice, locale: 'pl', reloads: 1 })),
  );
}

it.each([{ id: ' ' }, { name: '  ' }, { visits: -1 }, { lastVisitAt: 1 }])(
  'offers retry without a partial client row for %j',
  async (patch) => {
    jest
      .spyOn(api, 'myClients')
      .mockResolvedValue({ items: [{ ...client, ...patch }], total: 1 } as MyClientList);
    await list();
    expect(texts()).toContain(t.retry);
    expect(texts()).not.toContain(client.name);
  },
);

it('keeps names scalable and private fields out of text and labels on a narrow screen', async () => {
  jest.spyOn(api, 'myClients').mockResolvedValue({ items: [client], total: 1 });
  await list();
  const name = [...mockMounted].find((p) => p.children === client.name);
  expect(name).toBeDefined();
  expect(name?.numberOfLines).toBeUndefined();
  expect(name?.allowFontScaling).not.toBe(false);
  expect(
    [...mockMounted].find((p) => p.accessibilityRole === 'button')?.accessibilityLabel,
  ).toMatch(/^Anna Kowalska, 2 .*22/);
  expect(texts().join(' ')).not.toContain('private-');
});

it('cancels the list on exit and ignores a late page after reopening', async () => {
  let finish!: (page: MyClientList) => void;
  const read = jest
    .spyOn(api, 'myClients')
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValue({ items: [], total: 0 });
  await list();
  await act(async () => root.render(null));
  expect(read.mock.calls[0]?.[3]?.aborted).toBe(true);
  await list();
  await act(async () => finish({ items: [client], total: 1 }));
  expect([...mockMounted].find((p) => p.role === 'status')?.children).toBe(t.mySpace.noClients);
  expect(texts()).not.toContain(client.name);
});

it.each([{}, { onlineBookingEnabled: true, slug: ' ' }])(
  'does not infer booking state or fetch an invalid slug for %j',
  async (partial) => {
    jest.spyOn(api, 'location').mockResolvedValue(partial as Location);
    const read = jest.spyOn(api, 'publicHours').mockResolvedValue(closed);
    await card({ ...salon });
    expect(read).not.toHaveBeenCalled();
    expect(texts()).toContain(t.error.network);
    expect(texts()).not.toContain(t.salon.onlineOff);
  },
);

it.each([
  null,
  {},
  { ...closed, todayHours: { date, intervals: [{ start: '09:00' }] } },
  { ...closed, timezone: '' },
  { ...closed, todayHours: { date } },
])(
  'retries incomplete hours once on double tap and announces a confirmed empty schedule (%j)',
  async (partial) => {
    jest.spyOn(api, 'location').mockResolvedValue(location);
    const read = jest
      .spyOn(api, 'publicHours')
      .mockResolvedValueOnce(partial as PublicHours)
      .mockResolvedValue(closed);
    await card({ ...salon });
    const retry = [...mockMounted].find(
      (p) => p.a11yLabel === t.day.refresh + ': ' + t.clientsNow.label,
    );
    expect(retry).toBeDefined();
    await act(async () => {
      retry!.onPress!();
      retry!.onPress!();
    });
    expect(read).toHaveBeenCalledTimes(2);
    const heading = [...mockMounted].find((p) => p.role === 'heading');
    expect(heading?.['aria-describedby']).toBeTruthy();
    expect(
      [...mockMounted].find((p) => p.nativeID === heading?.['aria-describedby'])?.children,
    ).toBe(t.clientsNow.closedNow);
    expect(texts().join(' ')).not.toContain('private-');
  },
);

it('does not start a public request after leaving the card', async () => {
  let finish!: (value: Location) => void;
  jest.spyOn(api, 'location').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const read = jest.spyOn(api, 'publicHours').mockResolvedValue(closed);
  await card({ ...salon });
  await act(async () => root.render(null));
  await act(async () => finish(location));
  expect(read).not.toHaveBeenCalled();
});

it('ignores late public hours after switching to a salon with booking disabled', async () => {
  let finish!: (value: PublicHours) => void;
  jest
    .spyOn(api, 'location')
    .mockResolvedValueOnce(location)
    .mockResolvedValue({ ...location, onlineBookingEnabled: false });
  jest.spyOn(api, 'publicHours').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await card({ ...salon });
  await card({ ...salon, locationId: 'second' });
  await act(async () => finish(closed));
  expect(texts()).toContain(t.salon.onlineOff);
  expect(texts()).not.toContain(t.clientsNow.closedNow);
});
