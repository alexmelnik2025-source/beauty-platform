import { expect, it, jest } from '@jest/globals';
import type { BusinessApi, Calendar } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { ScheduleScreen } from '../src/screens/ScheduleScreen';
import { ShiftReminderScreen } from '../src/screens/ShiftReminderScreen';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: jest.fn() },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('../src/screens/StaffProfileSection', () => ({}));
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useState: (value: unknown) => [typeof value === 'function' ? value() : value, jest.fn()],
  useRef: (current: unknown) => ({ current }),
  useCallback: (fn: unknown) => fn,
  useEffect: (effect: () => void) => effect(),
  useContext: () => null,
  useId: () => 'field',
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
}));

const mockReads: Promise<unknown>[] = [];
jest.mock('../src/team', () => ({
  useTeamRead: (read: () => Promise<unknown>) => {
    mockReads.push(read());
    return { data: null, error: '' };
  },
}));

it('shares simultaneous opens, retries only failed reads and isolates staff and salon sessions', async () => {
  const workingHours = jest.fn(async () => ({ weekly: [], overrides: [], timezone: 'UTC' }));
  const timeOff = jest.fn(async () => []).mockRejectedValueOnce(new Error('offline'));
  const api = { workingHours, timeOff } as unknown as BusinessApi;
  const salon = {
    orgId: 'o',
    locationId: 'l',
    role: 'owner',
    orgName: 'O',
    locationName: 'L',
    city: '',
    currency: 'PLN',
  } as const;
  const open = (staffId: string, selection = salon, manageTeam = true) => {
    ScheduleScreen({
      api,
      salon: selection,
      manageTeam,
      staffId,
      t,
      locale: 'pl',
      today: '2026-12-24',
      onBack: jest.fn(),
    });
    return Promise.allSettled(mockReads.splice(0));
  };
  await Promise.all([open('a'), open('a')]);
  expect(timeOff).toHaveBeenCalledTimes(1);
  await open('a');
  expect(workingHours).toHaveBeenCalledTimes(1);
  expect(timeOff).toHaveBeenCalledTimes(2);
  await open('b');
  await open('b', { ...salon });
  expect(workingHours).toHaveBeenCalledTimes(3);
  expect(timeOff).toHaveBeenCalledTimes(4);
  await open('a', salon, false);
  await open('a', salon, false);
  expect(workingHours).toHaveBeenCalledTimes(5);
  expect(timeOff).toHaveBeenCalledTimes(6);
});

it('ignores a second refresh until the first settles and releases the guard on failure', async () => {
  const refresh = jest
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(undefined);
  const screen = ShiftReminderScreen({
    t,
    locale: 'pl',
    reminder: { locked: false, end: '17:00', missing: 0, visits: 1 } as NonNullable<
      Calendar['reminder']
    >,
    open: jest.fn(),
    snooze: async () => {},
    refresh,
    refreshing: false,
    error: '',
  });
  const reload = screen.props.refreshControl.props.onRefresh;
  await Promise.allSettled([reload(), reload()]);
  expect(refresh).toHaveBeenCalledTimes(1);
  await reload();
  expect(refresh).toHaveBeenCalledTimes(2);
});
