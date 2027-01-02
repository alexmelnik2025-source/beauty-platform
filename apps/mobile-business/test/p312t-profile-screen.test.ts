import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ProfileScreen } from '../src/screens/ProfileScreen';

type Control = {
  role?: string;
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress?: () => unknown;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  View: control,
  TextInput: control,
  Text: (props: Control) => {
    control(props);
    return null;
  },
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Card: control,
  Heading: () => null,
  Pressable: control,
  Button: ({ label, ...props }: Control & { label: string }) =>
    control({ ...props, accessibilityLabel: label }),
}));
vi.mock('../src/FormScrollView', () => ({ FormScrollView: control }));
vi.mock('../src/screens/BookingLinkScreen', () => ({ ActionError: () => null }));
vi.mock('../src/screens/ProfilePhotos', () => ({ Portfolio: () => null }));
vi.mock('../src/screens/RateSteps', () => ({ RateProgress: () => null }));
vi.mock('../src/screens/SalonsScreen', () => ({ salonSelectionKey: () => '1' }));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.en;
function button(label: string) {
  const match = [...controls].find((c) => c.accessibilityLabel === label);
  expect(match, label).toBeDefined();
  return match!.onPress!;
}
async function press(label: string) {
  await act(async () => {
    await button(label)();
  });
}

const me = { id: 'me', displayName: 'Ada', languages: [] };
async function openProfile(
  initial: unknown,
  reply?: unknown,
  role: 'owner' | 'manager' | 'staff' = 'staff',
  onGoal?: () => void,
) {
  const staff = vi.fn().mockResolvedValueOnce([initial]).mockResolvedValue([me]);
  const setStaffLanguages = vi
    .fn()
    .mockResolvedValueOnce(reply)
    .mockResolvedValue({ ...me, languages: ['en'] });
  const api = { staff, setStaffLanguages } as unknown as BusinessApi;
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role,
    orgName: 'Studio',
    locationName: 'Studio',
    city: 'Warsaw',
    currency: 'PLN',
  };
  await act(async () =>
    root.render(
      createElement(ProfileScreen, {
        api,
        t,
        salon,
        onGoal,
        staffId: 'me',
        locale: 'en',
        onBack: vi.fn(),
      }),
    ),
  );
  return { staff, setStaffLanguages };
}
it.each([
  { languages: undefined },
  { languages: {} },
  { languages: ['xx'] },
  { displayName: null },
])('allows retry after an incomplete profile %#', async (invalid) => {
  const { staff } = await openProfile({ ...me, ...invalid });
  await press(t.retry);
  expect(staff).toHaveBeenCalledTimes(2);
  await press(t.newVisit.change);
  button('English');
});
const status = () => [...controls].find((c) => c.role === 'status')?.children;
it.each([null, me, { ...me, id: 'other', languages: ['en'] }])(
  'preserves edits when the save response does not confirm the selection %#',
  async (reply) => {
    const { setStaffLanguages } = await openProfile(me, reply);
    await press(t.newVisit.change);
    await press('English');
    await press(t.profile.save);
    expect(status()).toBeUndefined();
    await press(t.profile.save);
    expect(setStaffLanguages).toHaveBeenNthCalledWith(2, 'org', 'loc', 'me', ['en']);
    expect(status()).toBe(t.profile.saved);
  },
);

it.each(['owner', 'manager'] as const)(
  'opens the personal goal from the linked %s profile',
  async (role) => {
    const onGoal = vi.fn();
    await openProfile(me, undefined, role, onGoal);
    await press('My goal');
    expect(onGoal).toHaveBeenCalledOnce();
  },
);
