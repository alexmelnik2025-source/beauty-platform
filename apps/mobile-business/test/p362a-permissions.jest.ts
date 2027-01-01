import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  Children,
  isValidElement,
  createElement,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { StyleSheet } from 'react-native';
import { ApiError, type BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { PermissionsScreen } from '../src/screens/PermissionsScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  label?: string;
  role?: string;
  accessibilityLiveRegion?: string;
  busy?: boolean;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked?: boolean; selected?: boolean; disabled?: boolean };
  children?: ReactNode;
  style?: object;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return Children.toArray(props.children).filter(isValidElement);
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  View: MockControl,
  Text: MockControl,
}));
jest.mock('../src/ui', () => ({
  Button: MockControl,
  Card: MockControl,
  Pressable: MockControl,
  Heading: MockControl,
  ErrorText: MockControl,
  colors: {},
}));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: MockControl }));
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {}, innerWidth: 320, innerHeight: 640 },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const r = t.rights;
const anna = {
  membershipId: 'a',
  user: { name: 'Anna' },
  role: 'staff',
  access: 'specialist',
  status: 'active',
  locationIds: ['loc'],
  version: 1,
  staffCategoryId: null,
  overrides: {},
  permissions: {},
};
const category = {
  id: 'senior',
  name: 'Senior',
  version: 3,
  memberCount: 0,
  permissions: { viewClientNotes: false },
};
const edit = r.change + ': Anna';
const find = (label: string) =>
  [...mounted].find((c) => (c.a11yLabel ?? c.accessibilityLabel ?? c.label) === label);
const message = (text: string) => [...mounted].find((c) => c.children === text);

async function press(label: string, twice = false) {
  const click = find(label)!.onPress!;
  await act(async () => {
    click();
    if (twice) click();
  });
}

async function open(members: () => Promise<unknown>, role = 'owner') {
  const setMemberPermissions = jest.fn<() => Promise<unknown>>();
  const api = {
    permissions: async () => ({
      me: { role: 'owner', permissions: {} },
      permissions: [{ key: 'viewClientNotes', default: false }],
    }),
    members,
    staffCategories: async () => [category],
    setMemberPermissions,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(PermissionsScreen, {
        api,
        t,
        onBack: jest.fn(),
        salon: {
          orgId: 'org',
          orgName: 'Studio',
          locationId: 'loc',
          locationName: 'Studio',
          city: 'Warsaw',
          currency: 'PLN',
          role: role as SalonChoice['role'],
        },
      }),
    ),
  );
  return setMemberPermissions;
}

it('requires a known owner role in the salon even when the catalog grants ownership', async () => {
  await open(async () => [anna], 'future');
  expect(message(r.ownerOnly)).toBeDefined();
  expect(find(edit)).toBeUndefined();
  expect(find(r.addCategory)).toBeUndefined();
  expect(find(r.change + ': Senior')).toBeUndefined();
  expect(find(r.remove + ': Senior')).toBeUndefined();
  await press(r.allPermissions + ': Anna');
  expect(find(r.allPermissions + ': Anna')?.accessibilityState).toMatchObject({ expanded: true });
});

it('announces an empty staff list while keeping existing categories editable', async () => {
  await open(async () => []);
  expect(message(r.noPeople)).toMatchObject({ role: 'status', accessibilityLiveRegion: 'polite' });
  expect(message(r.noCategories)).toBeUndefined();
  expect(find(r.change + ': Senior')).toBeDefined();
  expect(find(t.retry)).toBeUndefined();
});

it('retries only the failed refresh when the edited specialist became the sole owner', async () => {
  const members = jest
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce([anna])
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue([{ ...anna, role: 'owner', version: 2 }]);
  const save = await open(members);
  save.mockRejectedValueOnce(new ApiError(409, 'changed', 'VERSION_CONFLICT'));
  await press(edit);
  await press(r.tune);
  await press(r.names.viewClientNotes + ': ' + r.deny);
  await press(r.save, true);
  expect(save).toHaveBeenCalledWith('org', 'a', {
    version: 1,
    staffCategoryId: null,
    overrides: { viewClientNotes: false },
  });
  expect(members).toHaveBeenCalledTimes(2);
  expect(find(r.save)).toBeUndefined();
  await press(t.retry, true);
  expect(members).toHaveBeenCalledTimes(3);
  expect(save).toHaveBeenCalledTimes(1);
  expect(message(r.changedMeanwhile)).toBeDefined();
  expect(message(r.noPeople)).toBeDefined();
  expect(message(r.saved)).toBeUndefined();
  expect(find(edit)).toBeUndefined();
  expect(find(r.save)).toBeUndefined();
});

it('keeps category and exception selections accessible during a pending save at 320px and 200% text', async () => {
  const save = await open(async () => [anna]);
  let fail!: (reason: Error) => void;
  save.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  await press(edit);
  await press(r.tune);
  const allow = r.names.viewClientNotes + ': ' + r.allow;
  await press(category.name);
  await press(allow);
  await press(r.save, true);
  expect(save).toHaveBeenCalledTimes(1);
  expect(find(r.save)?.busy).toBe(true);
  for (const label of [category.name, allow]) {
    expect(StyleSheet.flatten(find(label)?.style)).toMatchObject({
      width: '100%',
      maxWidth: '100%',
    });
    expect(find(label)?.accessibilityState?.disabled).toBe(true);
  }
  await act(async () => fail(new Error('offline')));
  expect(find(category.name)?.accessibilityState).toMatchObject({
    selected: true,
    disabled: false,
  });
  expect(find(allow)?.accessibilityState).toMatchObject({ checked: true, disabled: false });
  expect(find(r.save)?.busy).toBe(false);
  const changes = { staffCategoryId: category.id, overrides: { viewClientNotes: true } };
  save.mockResolvedValueOnce({
    ...anna,
    ...changes,
    version: 2,
    permissions: { viewClientNotes: true },
  });
  await press(r.save, true);
  expect(save).toHaveBeenCalledTimes(2);
  for (const attempt of [1, 2]) {
    expect(save).toHaveBeenNthCalledWith(attempt, 'org', 'a', { version: 1, ...changes });
  }
  expect(message(r.saved)).toBeDefined();
  expect(find(edit)).toBeDefined();
});
