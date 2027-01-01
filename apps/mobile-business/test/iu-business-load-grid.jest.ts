import { describe, expect, jest, test } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import type { BusinessApi, Calendar } from '../src/api';
import type { LoadDay } from '../src/calendarLoad';
import { loadThemes } from '../src/colors';
import { addDays, dayTitle } from '../src/day';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { calendarLoadWords } from '../src/locales/calendarLoadWords';
import { LoadGrid } from '../src/screens/LoadGrid';
import { WeekScreen } from '../src/screens/WeekScreen';

jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ width: 390 }),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  View: 'View',
  Text: 'Text',
  Image: 'Image',
  ScrollView: 'ScrollView',
  RefreshControl: 'RefreshControl',
}));
jest.mock('../src/ui', () => ({ Pressable: 'Pressable' }));
jest.mock('../src/calendarNavigation', () => ({
  useCalendarNavigation: () => ({ mode: 'month', timeZone: 'UTC', jump: { current: null } }),
}));

// Preserve the screen's state and week cache between the request and its response.
let slots: unknown[];
let cursor: number;
function mockState(initial: unknown) {
  const index = cursor++;
  if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
  return [
    slots[index],
    (next: unknown) => {
      slots[index] = typeof next === 'function' ? next(slots[index]) : next;
    },
  ];
}
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  memo: (component: unknown) => component,
  useId: () => 'range',
  useState: (initial: unknown) => mockState(initial),
  useMemo: (create: () => unknown) => mockState(create)[0],
  useEffect: (run: () => void, deps: unknown[]) => {
    const index = cursor++;
    const previous = slots[index] as unknown[] | undefined;
    if (!previous || deps.some((value, i) => value !== previous[i])) run();
    slots[index] = deps;
  },
}));

type NodeProps = {
  testID?: string;
  children?: ReactNode;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  style?: unknown;
  resizeMode?: string;
};
function nodes(tree: ReactNode): NodeProps[] {
  return Children.toArray(tree).flatMap((child) => {
    if (!isValidElement<NodeProps>(child)) return [];
    if (typeof child.type === 'function') {
      const render = child.type as (props: NodeProps) => ReactNode;
      return nodes(render(child.props));
    }
    return [child.props, ...nodes(child.props.children)];
  });
}
function background(cell: NodeProps) {
  return nodes(cell.children)
    .flatMap(({ style }) => [style].flat(Infinity))
    .find(
      (style): style is { backgroundColor: string } =>
        !!style && typeof style === 'object' && 'backgroundColor' in style,
    )?.backgroundColor;
}

const theme = loadThemes.light;
const monday = '2026-12-07';
const labels = {
  pl: ['wolne', 'mało', 'dużo', 'pełno', 'zamknięte'],
  uk: ['вільно', 'мало', 'багато', 'усе зайнято', 'зачинено'],
  ru: ['свободно', 'мало', 'много', 'всё занято', 'закрыто'],
  en: ['free', 'low', 'high', 'full', 'closed'],
  lt: ['laisva', 'mažai', 'daug', 'pilna', 'uždaryta'],
  de: ['frei', 'gering', 'hoch', 'ausgebucht', 'geschlossen'],
  fr: ['libre', 'faible', 'élevée', 'complet', 'fermé'],
  es: ['libre', 'baja', 'alta', 'completo', 'cerrado'],
  it: ['libero', 'bassa', 'alta', 'completo', 'chiuso'],
  pt: ['livre', 'baixa', 'alta', 'completa', 'encerrado'],
};
const levels = [
  [0, 'empty'],
  [1, 'low'],
  [32, 'low'],
  [33, 'medium'],
  [59, 'medium'],
  [60, 'high'],
  [99, 'high'],
  [100, 'full'],
  [null, 'empty'],
] as const;

describe.each(Object.keys(labels) as (keyof typeof labels)[])('salon occupancy in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const w = t.week;
  const props = { large: false, locale, w, theme, today: monday, timeZone: 'UTC' };
  const days: LoadDay[] = Array.from({ length: 14 }, (_, i) => {
    const percent = levels[i]?.[0] ?? null;
    return {
      date: addDays(monday, i),
      percent,
      working: percent === null ? 0 : 1,
      visits: 0,
      waiting: 0,
      span: null,
      free: [],
      hours: Array.from({ length: 24 }, () => ({ busy: 0, working: 0 })),
    };
  });

  test('month colours change at the occupancy thresholds and only closed days have stripes', () => {
    const grid = nodes(LoadGrid({ ...props, month: '2026-12-01', days, onOpenDay: jest.fn() }));
    expect(
      grid
        .map((n) => n.children)
        .filter((value) => typeof value === 'string')
        .slice(-5),
    ).toEqual(labels[locale]);
    levels.forEach(([percent, shade], i) => {
      const date = days[i]!.date;
      const button = grid.find((n) => n.testID === 'load-day-' + date)!;
      expect(background(button)).toBe(theme[shade]);
      expect(nodes(button.children).some((n) => n.resizeMode === 'repeat')).toBe(percent === null);
      const status =
        percent === null ? w.closed : fill(w.working, { n: '1' }) + ' · ' + percent + '%';
      const title = dayTitle(date, locale) + (i === 0 ? ' · ' + w.today : '');
      expect(button.accessibilityLabel).toBe(title + ': ' + w.free + ' · ' + status);
    });
  });

  test('hour cells describe busy staff and open the selected hour', () => {
    const onOpenDay = jest.fn();
    const week = days.slice(0, 7).map((day) => ({ ...day, hours: [...day.hours] }));
    week[0]!.hours[9] = { working: 5, busy: 3 };
    const grid = nodes(LoadGrid({ ...props, days: week, month: null, onOpenDay }));
    const hour = grid.find((n) => n.testID === 'load-' + monday + '-9')!;
    expect(background(hour)).toBe(theme.high);
    expect(hour.accessibilityLabel).toContain('09:00, ' + fill(w.busy, { busy: '3', total: '5' }));
    expect(grid.find((n) => n.testID === 'load-2026-12-08-9')?.accessibilityLabel).toContain(
      '09:00, ' + w.shut,
    );
    hour.onPress!();
    expect(onOpenDay).toHaveBeenCalledWith(monday, 9);
  });

  test('a failed week shows a retry, then an empty month opens only dates within that month', async () => {
    const empty = {
      location: { timezone: 'UTC' },
      staff: [],
      appointments: [],
      blocks: [],
      timeOff: [],
    } as unknown as Calendar;
    const calendarRange = jest
      .fn<BusinessApi['calendarRange']>()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue(empty);
    const onOpenDay = jest.fn<(date: string) => void>();
    const screen = {
      api: { calendarRange } as unknown as BusinessApi,
      t,
      locale,
      date: monday,
      today: '2027-01-01',
      salon: {
        orgId: 'o',
        orgName: 'Salon',
        locationId: 'l',
        locationName: 'Salon',
        city: '',
        role: 'owner',
        currency: 'PLN',
      },
      viewport: { current: null },
      renderGrid: () => null,
      onOpenDay,
      onBack: () => {},
    } as const;
    slots = [];
    function render() {
      cursor = 0;
      return nodes(WeekScreen(screen));
    }
    const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
    const initial = render();
    const words = calendarLoadWords[locale];
    expect(initial.find((n) => n.accessibilityRole === 'header')?.children).toBe(words.title);
    expect(initial.some((n) => n.accessibilityLabel === words.backToToday)).toBe(true);
    expect(initial.some((n) => n.children === t.loading)).toBe(true);
    await settle();
    const failed = render();
    expect(failed.find((n) => n.accessibilityRole === 'alert')?.children).toBe(t.error.network);
    expect(failed.some((n) => n.testID === 'load-map' || n.children === t.loading)).toBe(false);
    failed.find((n) => n.accessibilityLabel === t.retry)!.onPress!();
    render();
    await settle();
    const loaded = render();
    expect(
      loaded.some((n) => n.accessibilityRole === 'alert' || n.accessibilityLabel === t.retry),
    ).toBe(false);
    const buttons = loaded.filter((n) => n.testID?.startsWith('load-day-'));
    expect(buttons.map((n) => n.testID)).toEqual(
      Array.from({ length: 31 }, (_, i) => 'load-day-' + addDays('2026-12-01', i)),
    );
    for (const button of buttons) {
      expect(button.accessibilityLabel).toContain(w.closed);
      expect(button.accessibilityLabel).not.toContain('%');
      expect(background(button)).toBe(theme.empty);
    }
    buttons[30]!.onPress!();
    expect(onOpenDay.mock.calls).toEqual([['2026-12-31']]);
  });
});
