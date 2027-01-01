import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, useLayoutEffect, useState, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import type { Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { languageNames } from '../src/languageNames';
import { SPOKEN, type SpokenLanguage } from '../src/profile';
import { LanguagePicker } from '../src/screens/LanguagePicker';
import { StaffLanguagesField } from '../src/screens/StaffLanguagesField';
import type { Specialist } from '../src/team';

type Control = {
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  style?: object;
  disabled?: boolean;
  onPress(): void;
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
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  TextInput: () => null,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('../src/ui', () => ({ colors: {}, Button: MockControl, Pressable: MockControl }));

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
});

function control(label: string) {
  const matches = [...controls].filter(
    (c) => (c.a11yLabel ?? c.accessibilityLabel ?? c.label) === label,
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
async function press(label: string) {
  const button = control(label);
  expect(button.disabled).not.toBe(true);
  await act(async () => button.onPress());
}

async function mount(initial: string[], initialLocale: Locale) {
  const save = jest
    .fn<(languages: SpokenLanguage[]) => Promise<void>>()
    .mockResolvedValue(undefined);
  function Editor() {
    const [languages, setLanguages] = useState(initial);
    const [locale, setLocale] = useState(initialLocale);
    const t = DICTIONARIES[locale];
    return createElement(
      Fragment,
      null,
      createElement(LanguagePicker, { locale, t, onLocale: setLocale }),
      createElement(StaffLanguagesField, {
        locale,
        t,
        staff: { id: 'a', displayName: 'Ada', languages } as Specialist,
        onSave: async (chosen) => {
          await save(chosen);
          setLanguages(chosen);
        },
      }),
    );
  }
  await act(async () => root.render(createElement(Editor)));
  return save;
}

it('selects every spoken language from empty and announces the saved list at 320px', async () => {
  const save = await mount([], 'en');
  const t = DICTIONARIES.en;
  const title = 'Ada · ' + t.team.languages;
  await press(title);
  expect(control(t.profile.save).disabled).toBe(true);
  await press(t.settings.languages.all);
  const boxes = () => [...controls].filter((c) => c.accessibilityRole === 'checkbox');
  expect(boxes()).toHaveLength(SPOKEN.length);
  for (const { name } of [...SPOKEN].reverse()) {
    expect(control(name)).toMatchObject({
      accessibilityState: { checked: false },
      'aria-checked': false,
    });
    await press(name);
  }
  await press(t.profile.save);
  expect(save.mock.calls).toEqual([[SPOKEN.map(({ code }) => code)]]);
  const summary =
    title + ' · Speaks: ' + SPOKEN.map(({ code }) => languageNames.en[code]).join(', ');
  expect(StyleSheet.flatten(control(summary).style)).toMatchObject({
    flexWrap: 'wrap',
    minHeight: 44,
  });
  expect(boxes()).toHaveLength(0);
  await press(summary);
  expect(boxes()).toHaveLength(SPOKEN.length);
  for (const { name } of SPOKEN) {
    expect(control(name)).toMatchObject({
      accessibilityState: { checked: true },
      'aria-checked': true,
    });
  }
});

it('keeps the last removal across an interface language change and saves no unknown codes', async () => {
  const save = await mount(['xx', 'uk'], 'pl');
  const { pl, en } = DICTIONARIES;
  await press('Ada · ' + pl.team.languages + ' · Mówi: ukraiński');
  await press('UA · Українська');
  await press(pl.language + ': Polski');
  expect(StyleSheet.flatten(control('EN · English').style)).toMatchObject({
    maxWidth: '100%',
    minHeight: 44,
  });
  await press('EN · English');
  expect(control(en.language + ': English')).toMatchObject({ expanded: false });
  const title = 'Ada · ' + en.team.languages;
  expect(control(title + ' · Speaks: Ukrainian')).toMatchObject({ 'aria-expanded': true });
  expect(control('UA · Українська')).toMatchObject({ accessibilityState: { checked: false } });
  expect(save).not.toHaveBeenCalled();
  await press(en.profile.save);
  expect(save.mock.calls).toEqual([[[]]]);
  expect(control(title)).toMatchObject({ 'aria-expanded': false });
  await press(title);
  expect(control('UA · Українська')).toMatchObject({ 'aria-checked': false });
  expect(control(en.profile.save).disabled).toBe(true);
});
