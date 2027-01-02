import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import type { Calendar, StaffList } from '../src/api';
import { calendarForTeam } from '../src/calendarColumns';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { TeamHoursScreen } from '../src/screens/TeamHoursScreen';
import { dragWords } from '../src/staffDrag';

type Row = {
  accessibilityLabel: string;
  accessibilityActions: { name: string; label: string }[];
};
type Touch = ReturnType<typeof touch>;
type ViewProps = {
  children?: ReactNode;
  onLayout?: (e: { nativeEvent: { layout: { y: number; height: number } } }) => void;
  onResponderGrant?: (event: Touch) => void;
  onResponderMove?: (event: Touch) => void;
  onResponderRelease?: (event: Touch) => void;
  onResponderTerminate?: () => void;
};
const mockRows: Row[] = [];
const mockHandles: ViewProps[] = [];
const mockLayouts: NonNullable<ViewProps['onLayout']>[] = [];
jest.mock('react-native', () => ({
  StyleSheet: { create: (s: unknown) => s },
  Platform: { OS: 'ios' },
  Vibration: { vibrate: jest.fn() },
  View: (props: ViewProps) => {
    if (props.onLayout) mockLayouts.push(props.onLayout);
    if (props.onResponderGrant) mockHandles.push(props);
    return props.children;
  },
  Text: () => null,
}));
jest.mock('../src/FormScrollView', () => ({
  FormScrollView: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../src/formDrafts', () => ({ useFormDraft: () => [null] }));
jest.mock('../src/formFields', () => ({}));
jest.mock('../src/screens/ScheduleScreen', () => ({}));
jest.mock('../src/screens/HistoryScreen', () => ({
  withNetworkTimeout: (request: Promise<unknown>) => request,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: () => null,
  Heading: () => null,
  Pressable: (props: Row) => {
    mockRows.push(props);
    return null;
  },
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const salon = { orgId: 'org', locationId: 'loc', role: 'owner' } as const;
const team = ['Ada', 'Ewa', 'Jan', 'Ola'].map((displayName, sortOrder) => ({
  id: String(sortOrder),
  displayName,
  sortOrder,
  active: displayName !== 'Ola',
})) as StaffList;

function touch(pageY: number) {
  return { nativeEvent: { pageX: 24, pageY } };
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  mockLayouts.length = mockRows.length = mockHandles.length = 0;
});

function renderTeam(rows: StaffList, locale: (typeof LOCALES)[number] = 'pl') {
  jest.useFakeTimers();
  const show = jest.fn();
  const reorderStaff = jest.fn(async (_org: string, _loc: string, ids: string[]) =>
    rows.map((row) => ({ ...row, sortOrder: ids.indexOf(row.id) })),
  );
  jest.spyOn(React, 'useState').mockReturnValueOnce([rows, show]);
  renderToStaticMarkup(
    createElement(TeamHoursScreen, {
      api: { reorderStaff },
      t: DICTIONARIES[locale],
      locale,
      salon,
      today: '2027-01-02',
      onBack: jest.fn(),
    } as unknown as React.ComponentProps<typeof TeamHoursScreen>),
  );
  mockLayouts.forEach((layout, i) =>
    layout({ nativeEvent: { layout: { y: i * 60, height: 50 } } }),
  );
  return { show, reorderStaff };
}

it('keeps a solo profile named without move actions or a handle and retains its shift', () => {
  const solo = team.slice(0, 1);
  renderTeam(solo);
  expect(mockRows).toMatchObject([{ accessibilityLabel: 'Ada', accessibilityActions: [] }]);
  expect(mockHandles).toHaveLength(0);
  const day = {
    staff: [{ id: '0', displayName: ' ', days: [{ date: '2027-01-02' }] }],
    appointments: [],
  } as unknown as Calendar;
  expect(calendarForTeam(day, solo, salon, null).staff).toEqual([
    { ...day.staff[0], displayName: 'Ada' },
  ]);
});

it.each(LOCALES)('ends the available moves before the inactive profile in %s', (locale) => {
  renderTeam(team, locale);
  expect(mockRows.slice(-2)).toMatchObject([
    {
      accessibilityLabel: 'Jan',
      accessibilityActions: [{ name: 'moveUp', label: dragWords[locale].up }],
    },
    { accessibilityLabel: 'Ola', accessibilityActions: [] },
  ]);
  expect(mockHandles).toHaveLength(3);
});

it.each([
  { edge: -500, ids: ['1', '0', '2', '3'] },
  { edge: 900, ids: ['0', '2', '1', '3'] },
])(
  'discards a cancelled preview and applies only the final drop at y=$edge to calendar columns',
  async ({ edge, ids }) => {
    const { show, reorderStaff } = renderTeam(team);
    const handle = mockHandles[1]!;
    handle.onResponderGrant!(touch(85));
    jest.advanceTimersByTime(450);
    handle.onResponderMove!(touch(-edge));
    handle.onResponderTerminate!();
    handle.onResponderRelease!(touch(-edge));
    expect(show).not.toHaveBeenCalled();
    expect(reorderStaff).not.toHaveBeenCalled();

    handle.onResponderGrant!(touch(85));
    jest.advanceTimersByTime(450);
    handle.onResponderMove!(touch(-edge));
    handle.onResponderRelease!(touch(edge));
    await jest.advanceTimersByTimeAsync(0);
    expect(reorderStaff).toHaveBeenCalledTimes(1);
    expect(reorderStaff).toHaveBeenCalledWith('org', 'loc', ids);
    expect(show).toHaveBeenCalledTimes(2);
    const saved = show.mock.calls[1]![0] as StaffList;
    const day = {
      staff: team.map(({ id, displayName }) => ({
        id,
        displayName,
        days: [
          {
            date: '2027-01-02',
            intervals: [{ start: '0' + (6 + Number(id)) + ':00', end: '16:00' }],
          },
        ],
      })),
      appointments: [],
    } as unknown as Calendar;
    const calendar = calendarForTeam(day, saved, salon, null);
    expect(calendar.staff).toEqual(ids.slice(0, 3).map((id) => day.staff[Number(id)]));
  },
);
