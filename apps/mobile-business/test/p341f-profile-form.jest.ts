import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { type BusinessApi, type StaffList } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { StyleSheet, type TextStyle } from 'react-native';
import { FormField } from '../src/formFields';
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
  AccessibilityInfo: { announceForAccessibilityWithOptions: jest.fn() },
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
it('connects each checkbox to its error and restores the hint after editing at 320px and 200%', async () => {
  const setStaffLanguages = jest
    .fn<BusinessApi['setStaffLanguages']>()
    .mockResolvedValue({ id: me.id } as StaffList[number]);
  await profile({ staff: async () => [me] as StaffList, setStaffLanguages });
  await press(en.newVisit.change);
  await press('English');
  const save = control(en.profile.save).onPress!;
  await act(async () => {
    await Promise.all([save(), save()]);
  });
  expect(setStaffLanguages).toHaveBeenCalledTimes(1);
  const alert = byRole('alert');
  expect(alert?.children).toEqual(['! ', en.error.generic]);
  expect(alert?.numberOfLines).toBeUndefined();
  const label = 'UA · Українська';
  const text = [...mounted].find((p) => p.children === label);
  expect(text?.numberOfLines).toBeUndefined();
  const box = [...mounted].find(
    (p) =>
      Array.isArray(p.children) &&
      (p.children[0] as { props?: Control } | undefined)?.props?.children === label,
  );
  expect(StyleSheet.flatten(box?.style)).toMatchObject({ flex: 1, minWidth: 0 });
  expect(control(label)).toMatchObject({
    accessibilityHint: en.error.generic,
    'aria-describedby': alert?.nativeID,
    'aria-invalid': true,
  });
  await press(label);
  expect(byRole('alert')).toBeUndefined();
  expect(control('English')['aria-describedby']).toBe(
    [...mounted].find((p) => p.children === en.profile.languagesHint)?.nativeID,
  );
  expect(control('English')['aria-invalid']).toBe(false);
});

it('keeps a filled input named when its placeholder disappears and respects an explicit label', () => {
  const placeholder = 'Email';
  const error = en.newVisit.badEmail;
  const render = (accessibilityLabel?: string) =>
    act(() =>
      root.render(
        createElement(FormField, {
          value: 'x',
          placeholder,
          accessibilityLabel,
          error,
          'aria-describedby': 'help',
        }),
      ),
    );
  render();
  expect(control(placeholder)['aria-describedby']).toBe('help ' + byRole('alert')?.nativeID);
  render('Contact email');
  expect(control('Contact email').accessibilityHint).toBe(error);
});
