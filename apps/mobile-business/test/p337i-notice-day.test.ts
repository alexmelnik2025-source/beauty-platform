import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi } from '../src/api';
import type { DayVisit } from '../src/day';
import { DICTIONARIES } from '../src/i18n';
import { SalonReadCache } from '../src/screens/HistoryScreen';
import { NoticeDayScreen } from '../src/screens/NoticeDayScreen';

type Control = {
  accessibilityLabel?: string;
  onPress?: () => Promise<void>;
  children?: ReactNode;
  role?: string;
  numberOfLines?: number;
  allowFontScaling?: boolean;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return props.onPress ? props.children : null;
}
function container({ children }: Control) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  ScrollView: container,
  View: container,
  Pressable: control,
  Text: control,
}));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.pl;
const date = '2026-12-31';
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  currency: 'PLN',
  city: '',
  locationName: 'Salon',
  orgName: 'Org',
} as const;
const name = 'Aleksandra '.repeat(12).trim();
const location = { timezone: 'Europe/Warsaw' };
const appointment = {
  id: 'visit',
  date,
  time: '11:00',
  customer: { name, birthdayToday: true },
  staff: { displayName: 'Eva' },
  service: { name: 'Cut' },
  awaitingApproval: true,
};
const day = { location, appointments: [appointment] };
async function mount(calendar: ReturnType<typeof vi.fn>) {
  const days = new SalonReadCache<DayVisit[]>();
  const onVisit = vi.fn();
  await act(async () =>
    root.render(
      createElement(NoticeDayScreen, {
        api: { calendar } as unknown as BusinessApi,
        salon,
        date,
        days,
        t,
        locale: 'pl',
        onBack: vi.fn(),
        onVisit,
      }),
    ),
  );
  return { days, onVisit };
}

it('retries denied access once and announces the empty day', async () => {
  const calendar = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(403, 'Denied'))
    .mockResolvedValueOnce({ location, appointments: [] });
  const { days } = await mount(calendar);
  expect([...controls]).toContainEqual(
    expect.objectContaining({ children: t.notifications.dayLoadError }),
  );
  const retry = [...controls].find((item) => item.accessibilityLabel === t.retry)!.onPress!;
  await act(async () => {
    await Promise.all([retry(), retry()]);
  });
  expect(calendar).toHaveBeenCalledTimes(2);
  expect([...controls]).toContainEqual(
    expect.objectContaining({ role: 'status', children: t.day.empty }),
  );
  expect(days.peek(salon, date)).toBeUndefined();
});

it('ignores a late calendar response after leaving the day', async () => {
  let finish!: (value: typeof day) => void;
  const calendar = vi.fn().mockReturnValue(
    new Promise<typeof day>((resolve) => {
      finish = resolve;
    }),
  );
  const { days } = await mount(calendar);
  act(() => root.render(null));
  expect(calendar.mock.calls[0]?.[3]?.aborted).toBe(true);
  await act(async () => finish(day));
  expect(days.peek(salon, date)).toBeUndefined();
});

it('keeps the full accessible visit label and opens the visit only once on double tap', async () => {
  const { onVisit } = await mount(vi.fn().mockResolvedValue(day));
  const label = ['11:00', name, 'Cut', 'Eva', t.visit.awaitingApproval, t.visit.birthdayToday].join(
    ', ',
  );
  const visible = [...controls].find((item) => item.children === `11:00 ⏳ 🎂 ${name} · Cut`);
  expect(visible).toBeDefined();
  expect(visible?.numberOfLines).toBeUndefined();
  expect(visible?.allowFontScaling).not.toBe(false);
  const press = [...controls].find((item) => item.accessibilityLabel === label)!.onPress!;
  await act(async () => {
    await Promise.all([press(), press()]);
  });
  expect(onVisit.mock.calls).toEqual([['visit']]);
});

it('does not cache a broken visit link and offers a retry', async () => {
  const { days } = await mount(
    vi.fn().mockResolvedValue({ location, appointments: [{ ...appointment, id: ' ' }] }),
  );
  expect(days.peek(salon, date)).toBeUndefined();
  expect(
    [...controls].filter((item) => item.onPress).map((item) => item.accessibilityLabel),
  ).toEqual([t.notifications.back, t.retry]);
});
