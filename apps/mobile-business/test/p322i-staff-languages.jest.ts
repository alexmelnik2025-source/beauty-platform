import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { DICTIONARIES, LANGUAGE_NAMES, LOCALES } from '../src/i18n';
import { StaffLanguagesField } from '../src/screens/StaffLanguagesField';
import { LanguagePicker } from '../src/screens/LanguagePicker';
import { staffLanguageCodes } from '../src/staffLanguageCodes';
import type { Specialist } from '../src/team';

type Control = {
  label?: string;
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
it.each([
  { languages: ['xx', 'uk', 'uk'], summary: ' · Speaks: Ukrainian', checked: true },
  { languages: {}, summary: '', checked: false },
  { languages: 'uk', summary: '', checked: false },
])('requires a real edit before saving $languages', async ({ languages, summary, checked }) => {
  const onSave = jest.fn(async () => {});
  await render(
    createElement(StaffLanguagesField, {
      locale: 'en',
      t,
      staff: { displayName: 'Ada', languages } as Specialist,
      onSave,
    }),
  );
  await press('Ada · ' + t.team.languages + summary);
  expect(control('UA · Українська').accessibilityState?.checked).toBe(checked);
  expect(control(t.profile.save).disabled).toBe(true);
  await press('English');
  await press(t.profile.save);
  expect(onSave).toHaveBeenCalledWith(checked ? ['uk', 'en'] : ['en']);
});
const spoken = {
  pl: 'Mówi: ukraiński, białoruski',
  uk: 'Розмовляє: українською, білоруською',
  ru: 'Говорит: по-украински, по-белорусски',
  en: 'Speaks: Ukrainian, Belarusian',
  lt: 'Kalba: ukrainiečių, baltarusių',
  de: 'Spricht: Ukrainisch, Belarussisch',
  fr: 'Parle: ukrainien, biélorusse',
  es: 'Habla: ucraniano, bielorruso',
  it: 'Parla: ucraino, bielorusso',
  pt: 'Fala: ucraniano, bielorrusso',
};

it.each(Object.keys(spoken) as (keyof typeof spoken)[])(
  'reads the specialist’s languages once in %s',
  (locale) => {
    expect(staffLanguageCodes(['be', 'uk', 'xx', 'uk'], locale)).toEqual({
      text: 'UA BY',
      label: spoken[locale],
    });
  },
);

it.each(LOCALES)('announces the selected interface language in %s', async (locale) => {
  const onLocale = jest.fn();
  const dictionary = DICTIONARIES[locale];
  await render(createElement(LanguagePicker, { locale, t: dictionary, onLocale }));
  await press(dictionary.language + ': ' + LANGUAGE_NAMES[locale]);
  for (const language of LOCALES) {
    const label =
      (language === 'uk' ? 'UA' : language.toUpperCase()) + ' · ' + LANGUAGE_NAMES[language];
    expect(control(label).accessibilityState?.selected).toBe(language === locale);
  }
  const choose = control(locale === 'uk' ? 'EN · English' : 'UA · Українська').onPress!;
  await act(async () => {
    choose();
    choose();
  });
  expect(onLocale).toHaveBeenCalledTimes(1);
  expect(onLocale).toHaveBeenCalledWith(locale === 'uk' ? 'en' : 'uk');
});
