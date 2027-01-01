import { expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import { ApiError, type BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { PermissionsScreen } from '../src/screens/PermissionsScreen';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: jest.fn() },
}));
jest.mock('../src/screens/BookingLinkScreen', () => ({
  readWhileOpen: (_cache: unknown, _salon: unknown, _signal: unknown, read: () => unknown) =>
    read(),
}));

// Keep hook state between handler calls without mounting native views.
const slots: unknown[] = [];
let cursor = 0;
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
  useState: (initial: unknown) => mockState(initial),
  useRef: (current: unknown) => mockState({ current })[0],
  useMemo: (read: () => unknown) => read(),
  useCallback: (fn: unknown) => fn,
  useContext: () => null,
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
  useEffect: (effect: () => void) => {
    if (cursor++ >= slots.length) {
      slots.push(true);
      effect();
    }
  },
}));

type Control = {
  children?: ReactNode;
  label?: string;
  name?: string;
  member?: unknown;
  onEdit?: (member: unknown) => void;
  onPress?: () => void;
  onSave?: () => unknown;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

it.each(['reception', 'specialist_pro'])(
  'retries only the failed read when a colleague selected %s',
  async (access) => {
    slots.length = 0;
    const member = {
      membershipId: 'a',
      role: 'staff',
      access: 'specialist',
      status: 'active',
      locationIds: ['loc'],
      user: { name: 'Anna' },
      version: 1,
      staffCategoryId: null,
      overrides: {},
    };
    const members = jest
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce([member])
      .mockRejectedValueOnce(new ApiError(503, 'Unavailable'))
      .mockResolvedValue([{ ...member, access, version: 2 }]);
    const setMemberPermissions = jest.fn(async () => {
      throw new ApiError(409, 'Conflict', 'VERSION_CONFLICT');
    });
    const api = {
      permissions: async () => ({ me: { role: 'owner', permissions: {} }, permissions: [] }),
      staffCategories: async () => [],
      members,
      setMemberPermissions,
    } as unknown as BusinessApi;
    const screen = PermissionsScreen({
      api,
      t,
      salon: {
        orgId: 'org',
        orgName: 'Studio',
        locationId: 'loc',
        locationName: 'Studio',
        city: 'Warszawa',
        currency: 'PLN',
        role: 'owner',
      },
      onBack: jest.fn(),
    });
    function render() {
      cursor = 0;
      return controls(screen.type(screen.props));
    }
    render();
    await settle();
    const anna = render().find((c) => c.member === member)!;
    anna.onEdit!(member);
    render().find((c) => c.name === t.rights.levels.reception)!.onPress!();
    render().find((c) => c.label === t.rights.save)!.onSave!();
    await settle();
    expect(render().map((c) => c.label)).toContain(t.retry);
    render().find((c) => c.label === t.retry)!.onSave!();
    await settle();
    expect(members).toHaveBeenCalledTimes(3);
    expect(setMemberPermissions).toHaveBeenCalledTimes(1);
    if (access === 'reception') {
      expect(render().find((c) => c.member)?.member).toMatchObject({ access, version: 2 });
    } else {
      // A different choice needs explicit confirmation against the current version.
      render().find((c) => c.label === t.rights.save)!.onSave!();
      await settle();
      expect(setMemberPermissions).toHaveBeenNthCalledWith(
        2,
        'org',
        'a',
        expect.objectContaining({ version: 2, access: 'reception' }),
      );
    }
  },
);
