import { Children, isValidElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { TeamScreen } from '../src/screens/TeamScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: vi.fn() },
}));

// Keep the screen's hook state across shallow renders and run its initial reads once.
let slots: unknown[], cursor: number, mounting: boolean;
function state(initial: unknown) {
  const index = cursor++;
  if (mounting) slots[index] = typeof initial === 'function' ? initial() : initial;
  return [
    slots[index],
    (next: unknown) => {
      slots[index] = typeof next === 'function' ? next(slots[index]) : next;
    },
  ];
}
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => state(initial),
  useRef: (current: unknown) => state({ current })[0],
  useCallback: (fn: unknown) => fn,
  useEffect: (effect: () => void) => {
    if (mounting) effect();
  },
  useContext: () => null,
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
}));

type Control = {
  label?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  children?: ReactNode;
  onPress?: () => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

afterEach(() => {
  vi.useRealTimers();
});

function mount(overrides: object, role: 'owner' | 'manager' | 'staff' = 'owner') {
  vi.useFakeTimers();
  slots = [];
  mounting = true;
  const api = {
    staff: async () => [{ id: 'a', active: true, displayName: 'Anna' }],
    members: async () => [],
    invitations: async () => [],
    authed: async () => ({ staff: [] }),
    ...overrides,
  } as unknown as BusinessApi;
  function render() {
    cursor = 0;
    const tree = TeamScreen({
      api,
      t,
      locale: 'pl',
      timeZone: 'Europe/Warsaw',
      onBack: vi.fn(),
      onOpenHours: vi.fn(),
      salon: {
        orgId: 'o',
        orgName: 'O',
        locationId: 'loc-1',
        locationName: 'L',
        city: '',
        currency: 'PLN',
        role,
      },
    });
    mounting = false;
    return controls(tree);
  }
  render();
  return (label: string) =>
    render().find(
      (c) => c.label === label || c.accessibilityLabel === label || c.children === label,
    );
}

const member = {
  membershipId: 'm',
  role: 'manager',
  locationIds: ['loc-1'],
  user: { id: 'u', name: 'Alex', email: 'alex@example.test' },
};
const invitation = {
  id: 'i',
  role: 'manager',
  status: 'pending',
  locationIds: ['loc-1'],
  email: 'invite@example.test',
};

it.each([
  ['members', { ...member, locationIds: 'loc-10' }],
  ['invitations', { ...invitation, locationIds: 'loc-10' }],
  ['members', { ...member, user: null }],
  ['invitations', { ...invitation, email: null }],
  ['staff', null],
  ['staff', { id: 'b', displayName: 'Other', active: true, locationId: 'loc-10' }],
] as const)(
  'rejects malformed or misdirected %s rows and retries only the failed read',
  async (key, bad) => {
    const read = vi.fn().mockResolvedValueOnce([bad]).mockResolvedValue([]);
    const other = vi.fn().mockResolvedValue([]);
    const get = mount({ [key]: read, [key === 'members' ? 'invitations' : 'members']: other });
    await vi.advanceTimersByTimeAsync(0);
    expect(get('Alex')).toBeUndefined();
    expect(get('Other')).toBeUndefined();
    expect(get(invitation.email)).toBeUndefined();
    expect(get(t.day.refresh)).toBeDefined();
    if (key !== 'staff') expect(get(t.team.newPerson)?.disabled).toBe(true);
    get(t.day.refresh)!.onPress!();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
    expect(other).toHaveBeenCalledTimes(1);
    expect(get(t.day.refresh)).toBeUndefined();
    expect(get(t.team.newPerson)?.disabled).toBe(false);
  },
);

it('loads only the roster for staff', async () => {
  const restricted = vi.fn().mockResolvedValue([]);
  const get = mount({ members: restricted, invitations: restricted, authed: restricted }, 'staff');
  await vi.advanceTimersByTimeAsync(0);
  expect(restricted).not.toHaveBeenCalled();
  expect(get('Anna')?.onPress).toBeUndefined();
  expect(get('Anna')).toBeDefined();
  expect(get(t.team.newPerson)).toBeUndefined();
  expect(get(t.rights.open)).toBeUndefined();
});

it.each(['owner', 'manager'] as const)(
  'limits %s actions and only shows local contacts',
  async (role) => {
    const get = mount(
      {
        members: async () => [
          member,
          {
            ...member,
            membershipId: 'other',
            locationIds: ['loc-10'],
            user: { ...member.user, id: 'other', name: 'Other' },
          },
        ],
        invitations: async () => [
          invitation,
          { ...invitation, id: 'other', locationIds: ['loc-10'], email: 'other@example.test' },
        ],
      },
      role,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(get('Alex')).toBeDefined();
    expect(get('Other')).toBeUndefined();
    expect(get(invitation.email)).toBeDefined();
    expect(get('other@example.test')).toBeUndefined();
    expect(get(t.team.cancelInvitation)?.disabled).toBe(role === 'manager');
    expect(!!get(t.team.remove)).toBe(role === 'owner');
  },
);
