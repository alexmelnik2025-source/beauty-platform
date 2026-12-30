import { Children, isValidElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { type BusinessApi, type Invitation, type StaffList } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { TeamScreen } from '../src/screens/TeamScreen';
import { teamOf, mayRemove, mayCancelInvitation, type Member } from '../src/team';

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
  onChangeText?: (text: string) => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

afterEach(() => {
  vi.useRealTimers();
});

function mount(overrides: object) {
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
        locationId: 'l',
        locationName: 'L',
        city: '',
        currency: 'PLN',
        role: 'owner',
      },
    });
    mounting = false;
    return controls(tree);
  }
  render();
  return (label: string) =>
    render().find((c) => c.label === label || c.accessibilityLabel === label);
}

const member = {
  membershipId: 'm',
  role: 'staff',
  locationIds: ['l'],
  user: { id: 'u', name: 'Anna', email: 'anna@example.org' },
} as Member;
const profile = { id: 'a', active: false, userId: 'u' } as StaffList[number];
const invitation = {
  id: 'i',
  email: 'a@example.org',
  role: 'staff',
  status: 'pending',
  locationIds: ['l'],
} as Invitation;

it('keeps valid access rows when other memberships lack a user, role or salon list', () => {
  const members = [
    null,
    { ...member, user: null },
    { ...member, user: { id: '' } },
    { ...member, role: undefined },
    { ...member, locationIds: null },
    { ...member, locationIds: 'other-l' },
    member,
  ] as Member[];
  expect(teamOf([], members, [], 'l').managers).toEqual([member]);
});

it('does not match partial invitation locations by substring or lose a valid invitation', () => {
  const invitations = [
    null,
    { ...invitation, id: '' },
    { ...invitation, locationIds: undefined },
    { ...invitation, locationIds: 'other-l' },
    invitation,
  ] as Invitation[];
  expect(teamOf([], [], invitations, 'l').invitations).toEqual([invitation]);
});

it('offers no destructive action for missing membership identifiers', () => {
  expect(mayRemove('owner', { ...member, membershipId: '' })).toBe(false);
});
it('does not allow cancellation for an unknown invitation role', () => {
  expect(mayCancelInvitation('owner', 'unknown' as Invitation['role'])).toBe(false);
});

it('drops an inactive profile only after access and pending invitations are gone', () => {
  const revoked = { ...invitation, staffMemberId: 'a', status: 'revoked' } as const;
  expect(teamOf([profile], [member], [], 'l').specialists).toEqual([
    { staff: profile, state: 'account', member },
  ]);
  const detached = { ...profile, userId: null };
  expect(teamOf([detached], [], [revoked], 'l').specialists).toEqual([]);
  const active = { ...detached, active: true };
  expect(teamOf([active], [], [revoked], 'l').specialists).toEqual([
    { staff: active, state: 'none' },
  ]);
});

it('sends one invitation on a double tap and checks a lost response before retrying', async () => {
  const invite = vi.fn().mockRejectedValue(new Error('offline'));
  const invitations = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([invitation]);
  const get = mount({ invite, invitations });
  await vi.advanceTimersByTimeAsync(0);
  get(t.team.newPerson)!.onPress!();
  get(t.team.email)!.onChangeText!(' A@Example.org ');
  const send = get(t.team.send)!.onPress!;
  send();
  send();
  await vi.advanceTimersByTimeAsync(0);
  expect(invite).toHaveBeenCalledTimes(1);
  expect(invite).toHaveBeenCalledWith('o', {
    role: 'staff',
    email: invitation.email,
    locationIds: ['l'],
    locale: 'pl',
  });
  get(t.team.send)!.onPress!();
  await vi.advanceTimersByTimeAsync(0);
  expect(invitations).toHaveBeenCalledTimes(2);
  expect(invite).toHaveBeenCalledTimes(1);
  expect(get(t.team.send)).toBeUndefined();
  expect(get(t.team.cancelInvitation)).toBeDefined();
});
