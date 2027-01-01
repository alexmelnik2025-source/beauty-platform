import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { type BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { StyleSheet, type TextStyle } from 'react-native';
import { ProfileScreen } from '../src/screens/ProfileScreen';

type Control = {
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
const mockRemove = jest.fn();
let mockBack: () => boolean;
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'ios', select: (options: { ios: unknown }) => options.ios },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  BackHandler: {
    addEventListener: (_: string, handler: () => boolean) => {
      mockBack = handler;
      return { remove: mockRemove };
    },
  },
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
  mockRemove.mockClear();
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
async function open(rows: unknown = [me], locale: 'pl' | 'en' | 'ru' | 'uk' = 'en') {
  const staff = jest.fn(async (): Promise<unknown> => [me]).mockResolvedValueOnce(rows);
  const setStaffLanguages = jest.fn<() => Promise<unknown>>();
  const onBack = jest.fn();
  const props = {
    api: { staff, setStaffLanguages } as unknown as BusinessApi,
    t: DICTIONARIES[locale],
    locale,
    salon: { ...salon },
    staffId: 'me',
    onBack,
  };
  const render = () => act(async () => root.render(createElement(ProfileScreen, props)));
  await render();
  return { staff, setStaffLanguages, onBack, render };
}
it('skips an empty entry preceding the signed-in specialist', async () => {
  await open([null, me]);
  await press(en.newVisit.change);
  expect(control('UA · Українська').accessibilityState?.checked).toBe(true);
});
it('retries an incomplete list and removes the hardware back listener on exit', async () => {
  const { staff, onBack } = await open(null);
  await press(en.retry);
  expect(staff).toHaveBeenCalledTimes(2);
  act(() => {
    expect(mockBack()).toBe(true);
    root.render(null);
  });
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(mockRemove).toHaveBeenCalledTimes(1);
});
it('locks the selection immediately on save and shares one pending write across exit and return', async () => {
  const { staff, setStaffLanguages, onBack, render } = await open();
  let finish!: () => void;
  setStaffLanguages.mockReturnValue(
    new Promise((resolve) => {
      finish = () => resolve({ ...me, languages: ['uk', 'en'] });
    }),
  );
  await press(en.newVisit.change);
  await press('English');
  const save = control(en.profile.save).onPress!;
  const toggle = control('Polski').onPress!;
  await act(async () => {
    await Promise.all([save(), save(), toggle()]);
  });
  expect(setStaffLanguages).toHaveBeenCalledTimes(1);
  expect(setStaffLanguages).toHaveBeenCalledWith('org', 'loc', 'me', ['uk', 'en']);
  expect(control('Polski').accessibilityState).toMatchObject({ checked: false, disabled: true });
  await press(en.profile.back);
  expect(onBack).toHaveBeenCalledTimes(1);
  act(() => root.render(null));
  await render();
  expect(staff).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(control('Speaks: Ukrainian, English').children).toBe('UA EN');
});
it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'allows wrapping at 320px and 200%% in %s',
  async (locale) => {
    await open([me], locale);
    const t = DICTIONARIES[locale];
    await press(t.newVisit.change);
    const label = 'UA · Українська';
    expect(control(label).accessibilityState?.checked).toBe(true);
    const text = [...mounted].find((p) => p.children === label);
    const box = [...mounted].find(
      (p) =>
        Array.isArray(p.children) &&
        (p.children[0] as { props?: Control } | undefined)?.props?.children === label,
    );
    expect(StyleSheet.flatten(box?.style)).toMatchObject({ flex: 1, minWidth: 0 });
    expect(text?.numberOfLines).toBeUndefined();
    // Nothing changed yet, so there is nothing to save (owner 01.01.2027).
    expect([...mounted].some((p) => p.accessibilityLabel === t.profile.save)).toBe(false);
  },
);
