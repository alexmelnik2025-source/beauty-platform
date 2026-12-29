import React, {
  act,
  createElement as h,
  useLayoutEffect,
  type ReactNode,
  type ReactElement,
} from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { CalendarNavigation } from '../src/calendarNavigation';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { OfflineError } from '../src/network';
import { WeekScreen } from '../src/screens/WeekScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress?: () => void;
  refreshControl?: ReactElement<{ onRefresh: () => void }>;
};
const mounted = new Set<Control>();
function Control(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  ScrollView: Control,
  Text: Control,
  View: Control,
}));
vi.mock('../src/ui', () => ({ Pressable: Control }));
vi.mock('../src/screens/LoadGrid', () => ({ LoadGrid: () => null }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const date = '2026-12-28';
const empty: Calendar = {
  from: date,
  to: '2027-01-03',
  location: {
    id: 'loc',
    name: 'Salon',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    slotStepMinutes: 15,
  },
  staff: [],
  appointments: [],
  blocks: [],
  timeOff: [],
};
async function week(locale: keyof typeof DICTIONARIES, failure?: Error) {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi
    .spyOn(api, 'calendarRange')
    .mockImplementation(async (_, __, from, to) => ({ ...empty, from, to }));
  if (failure) read.mockRejectedValueOnce(failure);
  await act(async () =>
    root.render(
      h(CalendarNavigation, {
        timeZone: empty.location.timezone,
        children: h(WeekScreen, {
          api,
          locale,
          t: DICTIONARIES[locale],
          date,
          today: date,
          salon: {
            orgId: 'org',
            orgName: 'Org',
            locationId: 'loc',
            locationName: 'Salon',
            city: '',
            role: 'owner',
            currency: 'PLN',
          },
          viewport: { current: null },
          renderGrid: () => null,
          onOpenDay: vi.fn(),
          onBack: vi.fn(),
        }),
      }),
    ),
  );
  return read;
}
const texts = () => [...mounted].map((c) => c.children);
const press = (label: string) =>
  act(async () => {
    [...mounted].find((c) => c.accessibilityLabel === label)!.onPress!();
  });

it.each(LOCALES)('offers a retry after an interrupted week read in %s', async (locale) => {
  const t = DICTIONARIES[locale];
  const read = await week(locale, new OfflineError());
  expect(texts()).not.toContain(t.loading);
  expect(texts()).toContain(t.error.network);
  await press(t.retry);
  expect(read.mock.calls).toEqual([
    ['org', 'loc', date, empty.to],
    ['org', 'loc', date, empty.to],
  ]);
  expect(texts()).not.toContain(t.error.network);
});

it('rechecks the shared week when opening the month after a failed refresh', async () => {
  const read = await week('ru');
  read.mockRejectedValueOnce(new Error('timeout'));
  await act(async () => {
    [...mounted].find((c) => c.refreshControl)!.refreshControl!.props.onRefresh();
  });
  expect(texts()).toContain(DICTIONARIES.ru.error.network);
  read.mockClear();
  await press(DICTIONARIES.ru.week.month);
  expect(read).toHaveBeenCalledWith('org', 'loc', date, empty.to);
});
