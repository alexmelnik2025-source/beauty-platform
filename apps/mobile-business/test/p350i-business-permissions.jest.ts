import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import type { BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { PermissionsScreen } from '../src/screens/PermissionsScreen';

type Control = {
  children?: ReactNode;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked?: boolean; disabled?: boolean };
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function MockGroup({ children }: Control) {
  return children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  View: MockGroup,
  Text: MockControl,
  TextInput: MockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: MockControl,
  Pressable: MockControl,
  Card: MockGroup,
  Heading: MockControl,
  ErrorText: MockControl,
}));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: MockGroup }));
jest.mock('../src/screens/BookingLinkScreen', () => ({
  readWhileOpen: (_cache: unknown, _salon: unknown, _signal: unknown, read: () => unknown) =>
    read(),
}));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const r = t.rights;
const notes = r.names.viewClientNotes;
const category = {
  id: 'senior',
  name: 'Senior',
  version: 3,
  memberCount: 0,
  permissions: { viewClientNotes: false },
};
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
async function open(role = 'owner') {
  const updateStaffCategory = jest.fn(async () => ({
    ...category,
    version: 4,
    permissions: { viewClientNotes: true },
  }));
  const api = {
    permissions: async () => ({
      me: { role, permissions: {} },
      permissions: [{ key: 'viewClientNotes', default: false }],
    }),
    members: async () => [
      member,
      { ...member, membershipId: 'b', role: 'future', user: { name: 'Eva' } },
    ],
    staffCategories: async () => [category],
    updateStaffCategory,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(PermissionsScreen, {
        api,
        t,
        salon: {
          orgId: 'org',
          orgName: 'Studio',
          locationId: 'loc',
          locationName: 'Studio',
          city: '',
          currency: 'PLN',
          role: 'owner',
        },
        onBack: jest.fn(),
      }),
    ),
  );
  return updateStaffCategory;
}

function find(label: string) {
  return [...controls].find((c) => (c.accessibilityLabel ?? c.a11yLabel ?? c.label) === label);
}
function texts() {
  return [...controls].map((c) => c.children);
}
async function press(label: string, twice = false) {
  const click = find(label)?.onPress;
  if (!click) throw new Error('Missing button: ' + label);
  await act(async () => {
    click();
    if (twice) click();
  });
}

it('keeps the directory read-only when the server returns an unfamiliar role for the owner', async () => {
  await open('future');
  expect(texts()).toEqual(expect.arrayContaining([r.ownerOnly, 'Anna', category.name]));
  expect(texts()).not.toContain('Eva');
  expect([...controls].map((c) => c.label)).not.toContain(r.change);
  expect(find(r.addCategory)).toBeUndefined();
  expect(find(`${r.remove}: Senior`)).toBeUndefined();
});

it('cancels two checkbox presses in one render without losing an existing edit', async () => {
  await open();
  await press(`${r.change}: Senior`);
  await press(notes, true);
  expect(find(notes)?.accessibilityState?.checked).toBe(false);
  expect(texts()).not.toContain(t.navigation.unsaved);
  await press(notes);
  await press(notes, true);
  expect(find(notes)?.accessibilityState?.checked).toBe(true);
  expect(texts()).toContain(t.navigation.unsaved);
});

it('shows confirmed rights after a network failure and retries the same draft once', async () => {
  const update = await open();
  update.mockRejectedValueOnce(new TypeError('Network request failed'));
  await press(`${r.change}: Senior`);
  await press(notes);
  await press(r.save, true);
  expect(update).toHaveBeenCalledTimes(1);
  expect(texts()).toContain(t.error.network);
  expect(find(notes)).toMatchObject({
    accessibilityRole: 'checkbox',
    accessibilityState: { checked: false, disabled: false },
  });
  await press(r.save);
  const request = ['org', 'senior', 3, { name: 'Senior', permissions: { viewClientNotes: true } }];
  expect(update.mock.calls).toEqual([request, request]);
  expect(texts()).toContain(r.categorySaved);
  expect(texts()).not.toContain(t.error.network);
  await press(`${r.change}: Senior`);
  expect(find(notes)?.accessibilityState?.checked).toBe(true);
  expect(texts()).not.toContain(t.navigation.unsaved);
});

it('gives category and exception choices full rows at 320px with 200% text', async () => {
  await open();
  await press(`${r.change}: Anna`);
  await press(r.tune);
  for (const label of [
    r.defaultPerms,
    'Senior',
    ...[r.asCategory, r.allow, r.deny].map((option) => `${notes}: ${option}`),
  ]) {
    expect(StyleSheet.flatten(find(label)?.style)).toMatchObject({ width: '100%' });
  }
  await press(`${notes}: ${r.allow}`);
  expect(find(`${notes}: ${r.allow}`)).toMatchObject({
    accessibilityRole: 'radio',
    accessibilityState: { checked: true },
  });
  expect(find(`${notes}: ${r.asCategory}`)?.accessibilityState?.checked).toBe(false);
});
