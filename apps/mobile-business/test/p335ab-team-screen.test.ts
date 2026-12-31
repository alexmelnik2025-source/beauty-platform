import { Children, isValidElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { TeamScreen } from '../src/screens/TeamScreen';
import { StaffProfileSection } from '../src/screens/StaffProfileSection';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('expo-image-picker', () => ({}));
vi.mock('../src/screens/ProfilePhotos', () => ({ Portfolio: 'Portfolio' }));

// Shallow renders keep hook state and run the real read and lifetime cleanups on exit.
let slots: unknown[], cursor: number, mounting: boolean;
let cleanups: (() => void)[];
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
  useState: state,
  useRef: (current: unknown) => state({ current })[0],
  useCallback: (fn: unknown) => fn,
  useEffect: (effect: () => void | (() => void)) => {
    if (mounting) {
      const cleanup = effect();
      if (cleanup) cleanups.push(cleanup);
    }
  },
  useContext: () => null,
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
}));

type Control = {
  label?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked: boolean };
  children?: ReactNode;
  style?: unknown;
  numberOfLines?: number;
  onPress: () => Promise<void>;
  onChangeText: (text: string) => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

const p = t.staffProfile;
const person = {
  id: 'a',
  displayName: 'Anna Nowak',
  active: true,
  version: 1,
  specialties: [],
  serviceIds: [],
};
const service = { id: 'cut', name: 'Strzyżenie', active: true };
const renamed = { ...person, displayName: 'Ada', version: 2 };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function mount(screen: 'team' | 'profile', overrides: object = {}) {
  slots = [];
  cleanups = [];
  mounting = true;
  const onRenamed = vi.fn(),
    onSaved = vi.fn();
  const api = {
    staff: async () => [person],
    services: async () => [service],
    members: async () => [],
    invitations: async () => [],
    authed: async () => ({ staff: [] }),
    ...overrides,
  } as unknown as BusinessApi;
  const salon = {
    orgId: 'o',
    orgName: 'O',
    locationId: 'l',
    locationName: 'L',
    city: '',
    currency: 'PLN',
    role: 'owner' as const,
  };
  function render() {
    cursor = 0;
    const tree =
      screen === 'team'
        ? TeamScreen({
            api,
            t,
            salon,
            locale: 'pl',
            timeZone: 'Europe/Warsaw',
            onBack: vi.fn(),
            onOpenHours: vi.fn(),
          })
        : StaffProfileSection({ api, t, salon, staffId: 'a', onRenamed, onSaved });
    mounting = false;
    return controls(tree);
  }
  render();
  await settle();
  const find = (text: string) =>
    render().find((c) => c.label === text || c.accessibilityLabel === text) ??
    render().find((c) => c.children === text);
  function edit() {
    find(p.edit)!.onPress();
    find(p.name)!.onChangeText('Ada');
    find(service.name)!.onPress();
    return find(p.save)!.onPress;
  }
  return { find, render, edit, onRenamed, onSaved, leave: () => cleanups.forEach((fn) => fn()) };
}

it('retries a blank roster label instead of exposing an unnamed button', async () => {
  const name = 'Anna Nowak '.repeat(7).trim();
  const staff = vi
    .fn()
    .mockResolvedValueOnce([{ ...person, displayName: ' ' }])
    .mockResolvedValue([{ ...person, displayName: name }]);
  const { find, render } = await mount('team', { staff });
  expect(find(t.day.refresh)).toBeDefined();
  find(t.day.refresh)!.onPress();
  await settle();
  expect(find(name)).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: name });
  expect(render().find((c) => c.children === name)?.numberOfLines).toBeUndefined();
  expect(controls(find(name)?.children)[0]?.style).toMatchObject({ flex: 1, minWidth: 0 });
});

it('distinguishes an empty roster from a failed read', async () => {
  const { find } = await mount('team', { staff: async () => [] });
  expect(find(t.team.none)).toBeDefined();
  expect(find(t.day.refresh)).toBeUndefined();
});

it('shows flexible initials, photo action and no assignments with an empty catalog', async () => {
  const { find, render } = await mount('profile', { services: async () => [] });
  expect(find('AN')).toBeDefined();
  expect(find(p.photoAdd)).toBeDefined();
  expect(find(p.photoRemove)).toBeUndefined();
  expect(find(p.noServices)).toBeDefined();
  expect(
    render().find((c) => Array.isArray(c.style) && c.style[1]?.minWidth === 72)?.style,
  ).toContainEqual(expect.objectContaining({ height: 'auto', width: 'auto' }));
  find(p.edit)!.onPress();
  expect(find(p.active)?.accessibilityLabel).toBe(p.active);
});

it.each([[null], [{ active: true, name: 'Incomplete' }]])(
  'offers retry for an invalid service %j',
  async (bad) => {
    const services = vi.fn().mockResolvedValueOnce([bad]).mockResolvedValue([service]);
    const { find } = await mount('profile', { services });
    expect(find(t.retry)).toBeDefined();
    find(t.retry)!.onPress();
    await settle();
    find(p.edit)!.onPress();
    expect(find(service.name)).toMatchObject({
      accessibilityRole: 'checkbox',
      accessibilityState: { checked: false },
    });
  },
);

it('sends one PATCH on double tap and retries only failed assignments', async () => {
  const staff = vi.fn().mockResolvedValueOnce([person]).mockResolvedValue([renamed]);
  const updateStaff = vi.fn().mockResolvedValue(renamed);
  const setStaffServices = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ ...renamed, serviceIds: ['cut'] });
  const { edit, find, onRenamed } = await mount('profile', {
    staff,
    updateStaff,
    setStaffServices,
  });
  const save = edit();
  await Promise.all([save(), save()]);
  expect(updateStaff).toHaveBeenCalledTimes(1);
  expect(setStaffServices).toHaveBeenCalledTimes(1);
  expect(find(service.name)?.accessibilityState?.checked).toBe(true);
  await find(p.save)!.onPress();
  expect(updateStaff).toHaveBeenCalledTimes(1);
  expect(onRenamed).toHaveBeenCalledTimes(1);
  expect(setStaffServices).toHaveBeenCalledTimes(2);
  expect(setStaffServices).toHaveBeenLastCalledWith('o', 'l', 'a', ['cut']);
  expect(find(p.saved)).toBeDefined();
});

it('does not start a PUT or notify the parent after leaving during PATCH', async () => {
  const setStaffServices = vi.fn();
  const { edit, leave, onRenamed, onSaved } = await mount('profile', {
    updateStaff: async () => renamed,
    setStaffServices,
  });
  const saving = edit()();
  leave();
  await saving;
  expect(setStaffServices).not.toHaveBeenCalled();
  expect(onRenamed).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
});
