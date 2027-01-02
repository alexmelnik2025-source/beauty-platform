import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { DICTIONARIES, LANGUAGE_NAMES, LOCALES } from '../src/i18n';
import { LanguageRow } from '../src/LanguageRow';

type Control = {
  children?: ReactNode;
  style?: object;
  role?: string;
  onPress: () => void;
  label?: string;
};
const buttons: Control[] = [];
const choices: Control[] = [];
const names: Control[] = [];
let group: Control;
function MockView(props: Control) {
  if (props.role === 'group') group = props;
  return props.children;
}
function MockText(props: Control) {
  names.push(props);
  return null;
}
function MockChoice(props: Control) {
  choices.push(props);
  return props.children;
}
function MockButton(props: Control) {
  buttons.push(props);
  return null;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: MockView,
  Text: MockText,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('../src/ui', () => ({
  Button: MockButton,
  Pressable: MockChoice,
  colors: {},
  ErrorText: () => null,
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
  jest.restoreAllMocks();
});
it.each(LOCALES)('shows all names and marks only %s at 320px and 200%%', async (locale) => {
  const t = DICTIONARIES[locale];
  const onLocale = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
  await act(async () =>
    root.render(createElement(LanguageRow, { label: t.language, locale, onLocale })),
  );
  expect(t.language.trim()).toBeTruthy();
  choices.length = names.length = 0;
  await act(async () => buttons.at(-1)!.onPress());
  expect(LOCALES.slice().sort()).toEqual([
    'bg',
    'cs',
    'da',
    'de',
    'el',
    'en',
    'es',
    'et',
    'fi',
    'fr',
    'hr',
    'hu',
    'it',
    'lt',
    'lv',
    'nl',
    'pl',
    'pt',
    'ro',
    'ru',
    'sk',
    'sl',
    'sq',
    'sv',
    'tr',
    'uk',
  ]);
  expect(group).toMatchObject({ accessibilityLabel: t.language });
  expect(StyleSheet.flatten(group.style)).toMatchObject({ flexWrap: 'wrap' });
  expect(choices).toHaveLength(LOCALES.length);
  LOCALES.forEach((language, index) => {
    const label = (language === 'uk' ? 'UA · ' : '') + LANGUAGE_NAMES[language];
    expect(LANGUAGE_NAMES[language].trim()).toBeTruthy();
    const choice = choices[index]!;
    expect(choice).toMatchObject({
      accessibilityLabel: label,
      accessibilityLanguage: language,
      lang: language,
      accessibilityState: { selected: language === locale },
      'aria-pressed': language === locale,
    });
    expect(StyleSheet.flatten(choice.style)).toMatchObject({ maxWidth: '100%' });
    const name = names[index]!;
    expect([name.children].flat().join('')).toBe(label);
    expect(name).not.toHaveProperty('numberOfLines');
    expect(name).not.toHaveProperty('allowFontScaling', false);
  });
  const target = LOCALES.findIndex((l) => l !== locale);
  const tap = choices[target]!.onPress;
  onLocale.mockRejectedValueOnce(new TypeError('offline'));
  await act(async () => {
    tap();
    tap();
  });
  expect(onLocale).toHaveBeenCalledTimes(1);
  expect(onLocale).toHaveBeenCalledWith(LOCALES[target]);
  const retry = buttons.at(-1)!;
  expect(retry.label).toBe(t.retry);
  await act(async () => retry.onPress());
  expect(onLocale).toHaveBeenCalledTimes(2);
  expect(onLocale).toHaveBeenLastCalledWith(LOCALES[target]);
});
