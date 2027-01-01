import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { DICTIONARIES } from '../src/i18n';
import { StaffLanguagesField } from '../src/screens/StaffLanguagesField';
import { staffLanguageCodes } from '../src/staffLanguageCodes';
import type { Specialist } from '../src/team';

type Control = {
  label?: string;
  children?: ReactNode;
  numberOfLines?: number;
  style?: object;
  role?: string;
  accessibilityLabel?: string;
  a11yLabel?: string;
  disabled?: boolean;
  accessibilityState?: { checked?: boolean; selected?: boolean };
  onPress?: () => void;
};
const mounted = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: ({ children }: { children: ReactNode }) => children,
  Text: mockControl,
  TextInput: mockControl,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('../src/ui', () => ({ colors: {}, Button: mockControl, Pressable: mockControl }));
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
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});
const render = (node: ReactNode) => act(async () => root.render(node));
function control(label: string) {
  const matches = [...mounted].filter(
    (c) => (c.a11yLabel ?? c.accessibilityLabel ?? c.label) === label,
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
const press = (label: string) =>
  act(async () => {
    control(label).onPress!();
  });
const t = DICTIONARIES.en;
function field(
  staff: Partial<Omit<Specialist, 'languages'>> & { languages?: string[] },
  onSave?: (languages: string[]) => Promise<void>,
) {
  return createElement(StaffLanguagesField, {
    locale: 'en',
    t,
    staff: staff as Specialist,
    onSave,
  });
}

it('announces the field without a missing name or empty codes', async () => {
  await render(field({ languages: ['', 'xx'] }, async () => {}));
  expect(control(t.team.languages).disabled).toBe(false);
});

it('keeps the full spoken label and wrapping codes at large text sizes', async () => {
  const languages = ['', 'uk', 'xx', 'en', 'uk', 'be', 'ru', 'pl'];
  const label = 'Speaks: Polish, Ukrainian, Russian, Belarusian, English';
  expect(staffLanguageCodes(languages, 'en')).toEqual({ text: 'PL UA RU BY EN', label });
  await render(field({ languages }));
  const codes = control(label);
  expect(codes.children).toBe('PL UA RU BY EN');
  expect(codes.numberOfLines).toBeUndefined();
  expect(codes.style).toMatchObject({ flexShrink: 1 });
  await render(field({}));
  expect(mounted.size).toBe(0);
});

it('submits once, retries the same selection and isolates a late success from another editor', async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const save = jest
    .fn<(languages: string[]) => Promise<void>>()
    .mockRejectedValueOnce(new Error())
    .mockReturnValueOnce(pending);
  const toggle = 'Ada · ' + t.team.languages;
  const ua = 'UA · Українська';
  await render(field({ id: 'a', displayName: 'Ada' }, save));
  await press(toggle);
  await press(ua);
  await act(async () => {
    const submit = control(t.profile.save).onPress!;
    submit();
    submit();
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect([...mounted].some((c) => c.role === 'alert')).toBe(true);
  await press(t.profile.save);
  expect(save.mock.calls).toEqual([[['uk']], [['uk']]]);
  expect(control(ua).disabled).toBe(true);
  await render(field({ id: 'b', displayName: 'Ada' }, save));
  await press(toggle);
  await press('English');
  await act(async () => finish());
  expect(control(ua).accessibilityState?.checked).toBe(false);
  expect(control('English').accessibilityState?.checked).toBe(true);
  expect(control(t.profile.save).disabled).toBe(false);
});
