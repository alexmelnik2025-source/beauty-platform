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

it('keeps the roster available and retries a rates response missing staff', async () => {
  const authed = vi.fn().mockResolvedValueOnce({}).mockResolvedValue({ staff: [] });
  const get = mount({ authed });
  await vi.advanceTimersByTimeAsync(0);
  expect(get('Anna')).toBeDefined();
  const retry = t.reports.commissions + ' · ' + t.day.refresh;
  get(retry)!.onPress!();
  await vi.advanceTimersByTimeAsync(0);
  expect(get(retry)).toBeUndefined();
  expect(authed).toHaveBeenCalledTimes(2);
});

it.each(['members', 'staff'])('allows retry after a stalled %s read', async (key) => {
  const read = vi
    .fn()
    .mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValue([]);
  const get = mount({ [key]: read });
  await vi.advanceTimersByTimeAsync(31000);
  expect(get(t.day.refresh)).toBeDefined();
  get(t.day.refresh)!.onPress!();
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(2);
  expect(get(t.day.refresh)).toBeUndefined();
  expect(get(t.team.newPerson)?.disabled).toBe(false);
});

it.each(['members', 'staff', 'invitations'])('retries a non-list %s response', async (key) => {
  const read = vi.fn().mockResolvedValueOnce({}).mockResolvedValue([]);
  const get = mount({ [key]: read });
  await vi.advanceTimersByTimeAsync(0);
  get(t.day.refresh)!.onPress!();
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(2);
  expect(get(t.day.refresh)).toBeUndefined();
});

it('checks the invitation list after a stalled cancellation without repeating the write', async () => {
  const invitations = vi
    .fn()
    .mockResolvedValueOnce([
      { id: 'i', email: 'a@example.org', locationIds: ['l'], status: 'pending', role: 'staff' },
    ])
    .mockResolvedValue([]);
  const cancelInvitation = vi.fn(() => new Promise(() => {}));
  const get = mount({ invitations, cancelInvitation });
  await vi.advanceTimersByTimeAsync(0);
  const cancel = get(t.team.cancelInvitation)!.onPress!;
  cancel();
  cancel();
  await vi.advanceTimersByTimeAsync(31000);
  expect(invitations).toHaveBeenCalledTimes(2);
  expect(cancelInvitation).toHaveBeenCalledTimes(1);
  expect(get(t.team.cancelInvitation)).toBeUndefined();
  expect(get(t.team.newPerson)?.disabled).toBe(false);
});
