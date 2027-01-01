import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { type BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { StyleSheet, type TextStyle } from 'react-native';
import { StaffLanguagesField } from '../src/screens/StaffLanguagesField';
import type { Specialist } from '../src/team';
import { ProfileScreen } from '../src/screens/ProfileScreen';

type Control = {
  nativeID?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  accessibilityHint?: string;
  children?: ReactNode;
  accessibilityLabel?: string;
  role?: string;
  accessibilityState?: { checked?: boolean; disabled?: boolean };
  style?: TextStyle;
  numberOfLines?: number;
  onPress?: () => Promise<void>;
};
const mounted = new Set<Control>();
function useMounted(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function MockView(props: Control) {
  useMounted(props);
  return props.children;
}
function MockText(props: Control) {
  useMounted(props);
  return null;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'ios', select: (options: { ios: unknown }) => options.ios },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  View: MockView,
  Pressable: MockView,
  Text: MockText,
  Image: MockText,
  TextInput: MockText,
  ScrollView: MockView,
  ActivityIndicator: () => null,
}));
jest.mock('../src/FormScrollView', () => ({
  ...jest.requireActual<object>('../src/FormScrollView'),
  FormScrollView: MockView,
}));
jest.mock('../src/screens/ProfilePhotos', () => ({ Portfolio: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: MockView }));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      innerWidth: 320,
      innerHeight: 640,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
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

function control(label: string) {
  const matches = [...mounted].filter((p) => p.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
function press(label: string) {
  return act(async () => {
    await control(label).onPress!();
  });
}

const { en } = DICTIONARIES;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'staff' as const,
  orgName: 'Studio',
  locationName: 'Studio',
  city: 'Warsaw',
  currency: 'PLN',
};
const me = { id: 'me', displayName: 'Eva', languages: ['uk'] };
function byRole(role: string) {
  return [...mounted].find((p) => p.role === role);
}
function checkError(message: string) {
  const alert = byRole('alert');
  expect(alert?.children).toEqual(['! ', message]);
  expect(alert?.nativeID).toBeTruthy();
  expect(byRole('group')).toMatchObject({
    'aria-invalid': true,
    'aria-describedby': alert?.nativeID,
  });
  expect(control('English').accessibilityHint).toBe(message);
}
function profile(api: Partial<BusinessApi>) {
  return act(async () =>
    root.render(
      createElement(ProfileScreen, {
        api: api as BusinessApi,
        salon: { ...salon },
        staffId: me.id,
        locale: 'en',
        t: en,
        onBack: jest.fn(),
      }),
    ),
  );
}
it('clears a previous load error when refreshed salon data supplies the profile', async () => {
  const staff = jest
    .fn<BusinessApi['staff']>()
    .mockResolvedValueOnce([])
    .mockResolvedValue([me as Specialist]);
  await profile({ staff });
  control(en.retry);
  await profile({ staff });
  control(en.newVisit.change);
  expect([...mounted].some((p) => p.accessibilityLabel === en.retry)).toBe(false);
});
it('keeps the language error attached until a retry confirms the complete profile', async () => {
  const updated = { ...me, languages: ['uk', 'en'] };
  const setStaffLanguages = jest
    .fn<BusinessApi['setStaffLanguages']>()
    .mockResolvedValueOnce({ id: me.id, languages: updated.languages } as Specialist)
    .mockResolvedValue(updated as Specialist);
  await profile({ staff: async () => [me as Specialist], setStaffLanguages });
  await press(en.newVisit.change);
  await press('English');
  await press(en.profile.save);
  checkError(en.error.generic);
  const retry = control(en.profile.save).onPress!;
  await act(async () => {
    retry();
    retry();
  });
  expect(setStaffLanguages.mock.calls).toEqual(
    Array(2).fill(['org', 'loc', 'me', updated.languages]),
  );
  expect(byRole('alert')).toBeUndefined();
  expect(byRole('status')?.children).toBe(en.profile.saved);
});
function field(onSave: () => Promise<void>, id = 'a', locale: 'en' | 'ru' = 'en') {
  return act(async () =>
    root.render(
      createElement(StaffLanguagesField, {
        staff: { id, displayName: id } as Specialist,
        locale,
        t: DICTIONARIES[locale],
        onSave,
      }),
    ),
  );
}
async function startWrite() {
  let fail!: () => void;
  const save = jest
    .fn(async () => {})
    .mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          fail = () => reject(new Error());
        }),
    );
  await field(save);
  await press('a · ' + en.team.languages);
  await press('English');
  return { save, fail: () => fail() };
}
it('locks the submitted choices before the disabled state renders and retries by the field', async () => {
  const { save, fail } = await startWrite();
  const submit = control(en.profile.save).onPress!;
  const toggle = control('Polski').onPress!;
  await act(async () => {
    submit();
    submit();
    toggle();
  });
  expect(control('Polski').accessibilityState).toMatchObject({ checked: false, disabled: true });
  await act(async () => fail());
  checkError(en.error.network);
  await press(en.profile.save);
  expect(save.mock.calls).toEqual([[['en']], [['en']]]);
});
it('keeps the field error in the current locale and leaves room for 200% text at 320px', async () => {
  const { save, fail } = await startWrite();
  await press(en.profile.save);
  await act(async () => fail());
  await field(save, 'a', 'ru');
  const label = 'UA · Українська';
  const text = [...mounted].find((p) => p.children === label);
  const box = [...mounted].find(
    (p) =>
      Array.isArray(p.children) &&
      (p.children[0] as { props?: Control } | undefined)?.props?.children === label,
  );
  expect(StyleSheet.flatten(box?.style)).toMatchObject({ flex: 1, minWidth: 0 });
  expect(text?.numberOfLines).toBeUndefined();
  expect(control(label).accessibilityState?.checked).toBe(false);
  checkError(DICTIONARIES.ru.error.network);
});
it('ignores a late failure after moving to another specialist', async () => {
  const { save, fail } = await startWrite();
  await press(en.profile.save);
  await field(save, 'b');
  await act(async () => fail());
  expect(byRole('alert')).toBeUndefined();
  await press('b · ' + en.team.languages);
  expect(control('English').accessibilityState?.checked).toBe(false);
});
