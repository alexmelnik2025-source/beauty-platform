import { act, Children, createElement, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { DayScreen } from '../src/screens/DayScreen';
import { CalendarHeader } from '../src/screens/CalendarHeader';
import { BusinessNetwork } from '../src/network';
import { Button, LoadingCards, Pressable } from '../src/ui';

let resume: (state: string) => void;
let page: ReactNode;
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  AppState: {
    addEventListener: (_: string, cb: typeof resume) => {
      resume = cb;
      return { remove: vi.fn() };
    },
  },
  View: ({ children }: { children: ReactNode }) => children,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('expo-camera', () => ({}));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/calendarNavigation', () => ({ useCalendarJump: vi.fn() }));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual('../src/ui')),
  BusinessTabBar: () => null,
  NewVisitButton: () => null,
}));
vi.mock('../src/BusinessTabPager', () => ({
  BusinessTabPager: ({ children }: { children: { calendar: ReactNode } }) => {
    page = children.calendar;
    return null;
  },
}));

// Run the screen's real effects and updates, stopping at the pager before native layout.
type Root = { render(node: ReactNode): void; unmount(): void };
const { createRoot } = await vi.importActual<{ createRoot(container: object): Root }>(
  'react-dom/client',
);
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T18:14:50Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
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
  vi.useRealTimers();
});

type Props = {
  children?: ReactNode;
  date?: string;
  today?: string;
  onDate?: (date: string) => void;
  label?: string;
  onPress?: () => Promise<void>;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  numberOfLines?: number;
};
function find(type: unknown, node = page): Props | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Props>(child)) continue;
    if (
      child.type === type ||
      child.props.children === type ||
      (typeof type === 'string' &&
        Array.isArray(child.props.children) &&
        child.props.children.includes(type))
    )
      return child.props;
    const match = child.props.children && find(type, child.props.children);
    if (match) return match;
  }
}
const date = '2026-12-31';
function day(id = 'a', from = date): Calendar {
  return {
    from,
    to: from,
    location: { id, name: id, timezone: 'Asia/Kathmandu', currency: 'PLN', slotStepMinutes: 15 },
    staff: [],
    appointments: [],
    blocks: [],
    timeOff: [],
  };
}
function setup(locale = LOCALES[0]!) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const calendar = vi.spyOn(api, 'calendar').mockImplementation(async (_, id, d) => day(id, d));
  vi.spyOn(api, 'staff').mockResolvedValue([]);
  vi.spyOn(api, 'me').mockRejectedValue(new Error());
  vi.spyOn(api, 'permissions').mockRejectedValue(new Error());
  vi.spyOn(api, 'report').mockRejectedValue(new Error());
  vi.spyOn(api, 'timeBlocks').mockResolvedValue([]);
  vi.spyOn(api, 'unreadNotifications').mockResolvedValue({ unread: 7 });
  const t = DICTIONARIES[locale];
  async function mount(locationId = 'a', timeZone = 'Asia/Kathmandu') {
    const salon = {
      orgId: 'org',
      role: 'owner' as const,
      orgName: 'Org',
      locationId,
      locationName: locationId,
      currency: 'PLN',
      city: '',
    };
    await act(async () =>
      root.render(
        createElement(DayScreen, {
          api,
          salon,
          timeZone,
          locale,
          t,
          canChangeSalon: true,
          onChangeSalon: vi.fn(),
          onSignOut: vi.fn(),
          onLocale: vi.fn(),
        }),
      ),
    );
  }
  return { calendar, mount, t };
}

const tomorrow = '2027-01-01';
const service = 'Strzyżenie z modelowaniem i pielęgnacją włosów';
function booked() {
  const response = day();
  response.appointments.push({
    id: 'v',
    date,
    time: '23:15',
    start: date + 'T17:30Z',
    end: date + 'T18:00Z',
    service: { name: service },
    status: 'confirmed',
    priceGrosze: 0,
  } as Calendar['appointments'][number]);
  return response;
}

it.each(['resolve', 'reject'])('ignores a late %s after choosing another day', async (result) => {
  const { calendar, mount, t } = setup();
  let finish!: () => void;
  calendar.mockReturnValueOnce(
    new Promise((resolve, reject) => {
      finish = () => (result === 'resolve' ? resolve(booked()) : reject(new Error()));
    }),
  );
  await mount();
  await act(async () => find(CalendarHeader)!.onDate!(tomorrow));
  expect(calendar.mock.calls[0]![3]?.aborted).toBe(true);
  await act(async () => finish());
  expect(find(CalendarHeader)?.date).toBe(tomorrow);
  expect(find(t.day.empty)).toBeDefined();
  expect(find(service)).toBeUndefined();
  expect(find(Button)).toBeUndefined();
});

it('retries only the failed read and follows salon midnight on resume', async () => {
  const { calendar, mount, t } = setup();
  const network = new BusinessNetwork();
  calendar.mockImplementationOnce((_, _id, _date, signal) =>
    network.send(
      async () => {
        throw new TypeError('offline');
      },
      true,
      signal,
    ),
  );
  calendar.mockImplementationOnce((_, _id, _date, signal) =>
    network.send(async () => booked(), true, signal),
  );
  await mount();
  expect(find(t.day.empty)).toBeUndefined();
  expect(network.snapshot()?.retry).toBeDefined();
  await act(async () => {
    network.reconnect();
    network.reconnect();
  });
  expect(find(service)).toBeDefined();
  expect(network.snapshot()).toBeNull();
  vi.setSystemTime(new Date('2026-12-31T18:15:00Z'));
  await act(async () => resume('active'));
  expect(calendar.mock.calls.map((call) => call[2])).toEqual([date, date, tomorrow]);
  expect(find(CalendarHeader)).toMatchObject({ date: tomorrow, today: tomorrow });
  expect(find(service)).toBeUndefined();
});

it.each(LOCALES)(
  'keeps salon time and a wrapping, labelled visit at 320 px / 200%% in %s without a response zone',
  async (locale) => {
    const { mount, calendar, t } = setup(locale);
    const response = booked();
    Reflect.deleteProperty(response.location, 'timezone');
    calendar.mockResolvedValueOnce(response);
    await mount();
    expect(find(Pressable)).toMatchObject({
      accessibilityRole: 'button',
      accessibilityLabel: '23:15 ' + t.day.walkIn + ' · ' + service,
    });
    expect(find(service)).toBeDefined();
    expect(find(service)?.numberOfLines).toBeUndefined();
    expect(find('23:45')?.children).toEqual(['23:15', '–', '23:45']);
  },
);

it.each([
  { blocks: [null] },
  { staff: [{ id: 's', displayName: 'Anna', days: [{ date, intervals: [null] }] }] },
])('offers retry for a broken calendar row %#', async (partial) => {
  const { mount, calendar, t } = setup();
  calendar.mockResolvedValueOnce({ ...day(), ...partial } as unknown as Calendar);
  await mount();
  expect(find(Button)?.label).toBe(t.retry);
  expect(find(LoadingCards)).toBeUndefined();
  await act(async () => find(Button)!.onPress!());
  expect(find(t.day.empty)).toBeDefined();
});
