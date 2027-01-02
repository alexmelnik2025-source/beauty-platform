import { expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import { DICTIONARIES } from '../src/i18n';
import { CalendarHeader } from '../src/screens/CalendarHeader';

jest.mock('react-native', () => ({
  ...jest.requireActual<typeof import('react-native')>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));
jest.mock('../src/calendarNavigation', () => ({ useCalendarNavigation: () => ({}) }));
jest.mock('../src/screens/WeekStrip', () => ({ WeekStrip: 'WeekStrip' }));
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useId: () => 'hours',
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [initial, jest.fn()],
}));

const t = DICTIONARIES.pl;
type NodeProps = {
  children?: ReactNode;
  testID?: string;
  onPress?: () => void;
};

function findNodes(tree: ReactNode, matches: (props: NodeProps) => boolean): NodeProps[] {
  return Children.toArray(tree).flatMap((node): NodeProps[] => {
    if (!isValidElement<NodeProps>(node)) return [];
    return matches(node.props) ? [node.props] : findNodes(node.props.children, matches);
  });
}

function filters(
  staff: Parameters<typeof CalendarHeader>[0]['staff'],
  staffId: string | null,
  ownStaffId?: string,
) {
  const onStaff = jest.fn();
  const header = CalendarHeader({
    t,
    locale: 'pl',
    staff,
    staffId,
    ownStaffId,
    onStaff,
    canFilter: true,
    date: '2027-01-01',
    today: '2027-01-01',
    hours: '',
    summary: '',
    unread: 0,
    onWeek: jest.fn(),
    onBell: jest.fn(),
    onDate: jest.fn(),
    onSummary: jest.fn(),
    weekPinned: true,
    onPinWeek: jest.fn(),
  });
  const [row] = findNodes(header, (p) => p.testID === 'calendar-filter');
  expect(row).toMatchObject({ horizontal: true });
  return { buttons: findNodes(row!.children, (p) => !!p.onPress), onStaff };
}

it('lets the user clear a stale specialist filter after the staff list empties', () => {
  const { buttons, onStaff } = filters([], 'gone');
  expect(buttons).toMatchObject([
    {
      accessibilityLabel: t.navigation.specialist + ': ' + t.navigation.allStaff,
      accessibilityState: { selected: false },
      'aria-pressed': false,
    },
  ]);
  buttons[0]!.onPress!();
  expect(onStaff.mock.calls).toEqual([[null]]);
});

it('keeps long names distinguishable by their last word at 320px and 200% font scale', () => {
  const prefix = 'Aleksandra Katarzyna Maria Kowalska-';
  const staff = ['Nowak', 'Mazur'].map((suffix) => ({ id: suffix, displayName: prefix + suffix }));
  const { buttons, onStaff } = filters(staff, 'Nowak');
  expect(buttons.slice(1)).toMatchObject(
    staff.map(({ id, displayName }) => ({
      accessibilityRole: 'button',
      accessibilityLabel: t.navigation.specialist + ': ' + displayName,
      accessibilityState: { selected: id === 'Nowak' },
      'aria-pressed': id === 'Nowak',
      style: { maxWidth: 256 },
    })),
  );
  for (const [index, { displayName }] of staff.entries()) {
    const labels = findNodes(buttons[index + 1]!.children, (p) => p.children === displayName);
    expect(labels).toHaveLength(1);
    expect(labels[0]).not.toHaveProperty('numberOfLines');
  }
  buttons[2]!.onPress!();
  expect(onStaff.mock.calls).toEqual([['Mazur']]);
});

it('uses the linked profile id for my visits even with two identical names', () => {
  const { buttons, onStaff } = filters(
    [
      { id: 'one', displayName: 'Ola' },
      { id: 'two', displayName: 'Ola' },
    ],
    null,
    'two',
  );
  expect(buttons[1]).toMatchObject({ accessibilityLabel: t.navigation.specialist + ': Ola' });
  expect(buttons[2]).toMatchObject({ accessibilityLabel: 'Moje wizyty · Ola' });
  expect(findNodes(buttons[2]!.children, (p) => p.children === 'Moje wizyty')).toHaveLength(1);
  buttons[2]!.onPress!();
  buttons[0]!.onPress!();
  expect(onStaff.mock.calls).toEqual([['two'], [null]]);
});
