import React, { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { CalendarNavigation } from '../src/calendarNavigation';
import { clock } from '../src/calendarTouch';
import { DICTIONARIES, fill } from '../src/i18n';
import { WeekScreen } from '../src/screens/WeekScreen';

type Control = {
  testID?: string;
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function Control(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  ScrollView: Control,
  View: Control,
  Text: Control,
}));
vi.mock('../src/ui', () => ({ Pressable: Control }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.en;
const monday = '2026-12-07';
const sunday = '2026-12-13';
const empty: Calendar = {
  from: monday,
  to: sunday,
  location: {
    id: 'loc',
    name: 'Salon',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    slotStepMinutes: 15,
  },
  appointments: [],
  blocks: [],
  timeOff: [],
  staff: Array.from({ length: 10 }, (_, i) => ({
    id: String(i),
    displayName: 'Staff ' + i,
    days: [{ date: sunday, intervals: [{ start: '09:00', end: '12:00' }] }],
  })),
};
function fullWeek(): Calendar {
  const stamp = (minutes: number) => sunday + 'T' + clock(minutes) + ':00+01:00';
  const appointments = empty.staff.flatMap(({ id }) =>
    Array.from({ length: 12 }, (_, i) => {
      const start = 540 + i * 15;
      return {
        id: id + '-' + i,
        date: sunday,
        time: clock(start),
        start: stamp(start),
        end: stamp(start + 15),
        staff: { id },
        status: 'confirmed',
        service: { name: 'Cut' },
      } as Calendar['appointments'][number];
    }),
  );
  return { ...empty, appointments };
}

async function renderWeek(read: BusinessApi['calendarRange'], today = monday) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'calendarRange').mockImplementation(read);
  const onOpenDay = vi.fn();
  await act(async () =>
    root.render(
      h(CalendarNavigation, {
        timeZone: empty.location.timezone,
        children: h(WeekScreen, {
          api,
          t,
          locale: 'en',
          date: monday,
          today,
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
          onOpenDay,
          onBack: vi.fn(),
        }),
      }),
    ),
  );
  return onOpenDay;
}
const texts = () => [...mounted].flatMap((c) => React.Children.toArray(c.children));
const byId = (id: string) => [...mounted].find((c) => c.testID === id);
function button(name: string) {
  const control = [...mounted].find(
    (c) => c.accessibilityRole === 'button' && (c.testID === name || c.accessibilityLabel === name),
  );
  if (!control?.onPress) throw new Error('Missing button ' + name);
  return control;
}

it('offers the full Sunday shift in an unbooked week and distinguishes it from closed Saturday', async () => {
  await renderWeek(async () => empty);
  expect(texts()).toContain(fill(t.week.total, { n: '0' }));
  expect(texts()).toContain('Sunday 09:00–12:00');
  expect(button('load-day-' + sunday).accessibilityLabel).toContain(' · 0%');
  expect(button('load-2026-12-12-9').accessibilityLabel).toBe('Saturday 09:00, ' + t.week.shut);
  expect(button('load-' + sunday + '-9').accessibilityLabel).toBe(
    'Sunday 09:00, ' + fill(t.week.busy, { busy: '0', total: '10' }),
  );
});

it('keeps 120 visits distinct from ten busy staff in the last group at 320px and 200%', async () => {
  const open = await renderWeek(async () => fullWeek(), '2026-12-14');
  expect(byId('load-visits-' + sunday)?.children).toBe(120);
  expect(texts()).toContain(fill(t.week.total, { n: '120' }));
  const label = button('load-day-' + sunday).accessibilityLabel;
  expect(label).toContain(fill(t.week.visits, { n: '120' }));
  expect(label).toContain('09:00–12:00');
  expect(label).toContain('100%');
  const hour = button('load-' + sunday + '-11');
  expect(hour.accessibilityLabel).toBe(
    'Sunday 11:00, ' + fill(t.week.busy, { busy: '10', total: '10' }),
  );
  act(() => hour.onPress!());
  expect(open).toHaveBeenCalledExactlyOnceWith(sunday);
});

it.each(['success', 'failure'])(
  'ignores a late %s after two quick week changes and a retry',
  async (outcome) => {
    const first = Promise.withResolvers<Calendar>();
    const read = vi
      .fn<BusinessApi['calendarRange']>()
      .mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ ...empty, from: '2026-12-21', to: '2026-12-27', staff: [] });
    await renderWeek(read);
    const next = button(t.week.next).onPress!;
    act(() => {
      next();
      next();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(texts()).toContain(t.error.network);
    const retry = button(t.retry).onPress!;
    await act(async () => {
      retry();
      retry();
    });
    expect(read.mock.calls.map((call) => call.slice(2))).toEqual([
      [monday, sunday],
      ['2026-12-21', '2026-12-27'],
      ['2026-12-21', '2026-12-27'],
    ]);
    expect(byId('load-day-2026-12-21')).toBeDefined();
    await act(async () => {
      if (outcome === 'success') first.resolve(fullWeek());
      else first.reject(new Error('timeout'));
    });
    expect(byId('load-day-2026-12-27')).toBeDefined();
    expect(byId('load-day-' + sunday)).toBeUndefined();
    expect(texts()).toContain(fill(t.week.total, { n: '0' }));
    expect(texts()).not.toContain(t.error.network);
    expect(texts()).not.toContain(t.loading);
  },
);

it('cancels the queued week when leaving and ignores the outstanding response on return', async () => {
  const first = Promise.withResolvers<Calendar>();
  const read = vi
    .fn<BusinessApi['calendarRange']>()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue(empty);
  await renderWeek(read);
  act(() => button(t.week.next).onPress!());
  act(() => root.render(null));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100);
  });
  expect(read).toHaveBeenCalledTimes(1);
  await renderWeek(read);
  expect(texts()).toContain('Sunday 09:00–12:00');
  await act(async () => first.resolve(fullWeek()));
  expect(texts()).toContain(fill(t.week.total, { n: '0' }));
  expect(button('load-day-' + sunday).accessibilityLabel).toContain(' · 0%');
});
