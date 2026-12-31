import { act, Children, createElement, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { DayScreen } from '../src/screens/DayScreen';
import { CalendarHeader } from '../src/screens/CalendarHeader';
import { Button, LoadingCards } from '../src/ui';

let resume: (state: string) => void;
const listeners = new Set<typeof resume>();
let page: ReactNode;
let choose: (tab: string) => void;
let retry: { accessibilityLabel: string; accessibilityRole: string; onPress: () => Promise<void> };
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  Pressable: (props: typeof retry) => {
    retry = props;
    return null;
  },
  AppState: {
    addEventListener: (_: string, cb: typeof resume) => {
      resume = cb;
      listeners.add(cb);
      return { remove: () => listeners.delete(cb) };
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
  BusinessTabBar: (props: { onSelect: typeof choose }) => {
    choose = props.onSelect;
    return null;
  },
  NewVisitButton: () => null,
}));
vi.mock('../src/BusinessTabPager', () => ({
  BusinessTabPager: ({ children }: { children: { calendar: ReactNode } }) => {
    page = children.calendar;
    const button = find(Button);
    return button?.label && button.onPress
      ? createElement(Button, { label: button.label, onPress: button.onPress })
      : null;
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
  vi.setSystemTime(new Date('2026-12-31T22:59:50Z'));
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
  unread?: number;
  numberOfLines?: number;
};
function find(type: unknown, node = page): Props | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Props>(child)) continue;
    if (child.type === type || child.props.children === type) return child.props;
    const match = child.props.children && find(type, child.props.children);
    if (match) return match;
  }
}
const date = '2026-12-31';
function day(id = 'a', from = date): Calendar {
  return {
    from,
    to: from,
    location: { id, name: id, timezone: 'Europe/Warsaw', currency: 'PLN', slotStepMinutes: 15 },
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
  const unread = vi.spyOn(api, 'unreadNotifications').mockResolvedValue({ unread: 7 });
  const t = DICTIONARIES[locale];
  async function mount(locationId = 'a', timeZone = 'Europe/Warsaw') {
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
  return { calendar, mount, t, unread };
}
it.each(['timer', 'resume'])('follows Warsaw midnight on %s', async (trigger) => {
  const { mount, calendar } = setup();
  await mount();
  expect(find(CalendarHeader)?.date).toBe(date);
  await act(async () => {
    if (trigger === 'timer') await vi.advanceTimersByTimeAsync(30000);
    else {
      vi.setSystemTime(new Date('2026-12-31T23:00:01Z'));
      resume('active');
    }
  });
  expect(calendar.mock.calls.map((call) => call[2])).toEqual([date, '2027-01-01']);
  expect(find(CalendarHeader)).toMatchObject({ date: '2027-01-01', today: '2027-01-01' });
});
it.each(['clients', 'shop', 'more'])(
  'J093: opens the calendar on the new day after a night on the %s tab',
  async (tab) => {
    const { mount } = setup();
    await mount();
    await act(async () => choose(tab));
    await act(async () => vi.advanceTimersByTimeAsync(30000).then(() => {}));
    await act(async () => choose('calendar'));
    expect(find(CalendarHeader)).toMatchObject({ date: '2027-01-01', today: '2027-01-01' });
  },
);
it('J093: one refresh and one subscription are left after a whole day of use', async () => {
  const { mount, calendar } = setup();
  await mount();
  for (let i = 0; i < 40; i++)
    await act(async () => find(CalendarHeader)!.onDate!(i % 2 ? date : '2026-12-15'));
  expect(listeners.size).toBe(1);
  calendar.mockClear();
  for (let i = 0; i < 3; i++)
    await act(async () => vi.advanceTimersByTimeAsync(30000).then(() => {}));
  expect(calendar).toHaveBeenCalledTimes(3);
});
it('keeps a browsed day at midnight', async () => {
  const { mount } = setup();
  await mount();
  await act(async () => find(CalendarHeader)!.onDate!('2026-12-15'));
  await act(async () => vi.advanceTimersByTimeAsync(30000).then(() => {}));
  expect(find(CalendarHeader)).toMatchObject({ date: '2026-12-15', today: '2027-01-01' });
});
it('isolates a new salon while the previous calendar is pending', async () => {
  const { mount, calendar, unread } = setup();
  let finish!: (value: Calendar) => void;
  calendar.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await mount();
  expect(find(CalendarHeader)?.unread).toBe(7);
  unread.mockResolvedValue({ unread: 0 });
  await mount('b', 'Asia/Tokyo');
  expect(calendar.mock.calls[0]![3]?.aborted).toBe(true);
  await act(async () => finish(day()));
  expect(find(CalendarHeader)).toMatchObject({ date: '2027-01-01', unread: 0 });
});
it('clears unread counts even when the new salon uses the same time zone and fails to load', async () => {
  const { mount, unread } = setup();
  await mount();
  expect(find(CalendarHeader)?.unread).toBe(7);
  unread.mockRejectedValueOnce(new Error());
  await mount('b');
  expect(find(CalendarHeader)?.unread).toBe(0);
});

it('accepts a single day without redundant end date or location id', async () => {
  const { mount, calendar, t } = setup();
  const response = day();
  Reflect.deleteProperty(response, 'to');
  Reflect.deleteProperty(response.location, 'id');
  calendar.mockResolvedValueOnce(response);
  await mount();
  expect(find(t.day.empty)).toBeDefined();
});

it.each(LOCALES)('offers retry then shows an empty day in %s', async (locale) => {
  const { mount, calendar, t } = setup(locale);
  calendar.mockRejectedValueOnce(new Error());
  await mount();
  expect(find(t.day.empty)).toBeUndefined();
  expect(find(Button)?.label).toBe(t.retry);
  await act(async () => {
    expect(retry).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: t.retry });
    await Promise.all([retry.onPress(), retry.onPress()]);
  });
  expect(calendar).toHaveBeenCalledTimes(2);
  expect(find(LoadingCards)).toBeUndefined();
  expect(find(t.day.empty)).toBeDefined();
  expect(find(t.day.empty)?.numberOfLines).toBeUndefined();
});
it.each([day('b'), day('a', '2027-01-01'), { ...day(), staff: null }])(
  'rejects a mismatched or incomplete day %#',
  async (response) => {
    const { mount, calendar, t } = setup();
    calendar.mockResolvedValueOnce(response as Calendar);
    await mount();
    expect(find(Button)?.label).toBe(t.retry);
    expect(find(t.day.empty)).toBeUndefined();
  },
);
it('allows long visit details to wrap at 320 px with large text', async () => {
  const { mount, calendar } = setup();
  const service = 'Bardzo długa nazwa usługi fryzjerskiej';
  const response = day();
  response.appointments.push({
    id: 'visit',
    date,
    time: '11:00',
    start: date + 'T10:00Z',
    end: date + 'T11:00Z',
    service: { name: service },
    status: 'confirmed',
    priceGrosze: 0,
  } as Calendar['appointments'][number]);
  calendar.mockResolvedValueOnce(response);
  await mount();
  expect(find(service)).toBeDefined();
  expect(find(service)?.numberOfLines).toBeUndefined();
});
