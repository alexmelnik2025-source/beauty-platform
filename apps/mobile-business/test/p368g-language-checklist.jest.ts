import { expect, it, jest } from '@jest/globals';
import { Children, createElement, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, type TextProps, type ViewProps } from 'react-native';
import type { Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { languageNames } from '../src/languageNames';
import { SPOKEN, toggleLanguage, type SpokenLanguage } from '../src/profile';
import { LanguageChecklist } from '../src/screens/LanguageChecklist';

type Row = ViewProps & { onPress(): void };
const rows = new Map<string, Row>();
function mockRow(props: Row) {
  rows.set(props.accessibilityLabel!, props);
  return null;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  TextInput: () => null,
}));
jest.mock('../src/ui', () => ({ colors: {}, Pressable: mockRow, Button: () => null }));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function render(
  locale: Locale,
  saved: SpokenLanguage[],
  chosen: SpokenLanguage[],
  onToggle: (code: SpokenLanguage) => void = jest.fn(),
) {
  rows.clear();
  renderToStaticMarkup(
    createElement(LanguageChecklist, {
      locale,
      t: DICTIONARIES[locale],
      saved,
      chosen,
      disabled: false,
      onToggle,
    }),
  );
}

it.each(['pl', 'uk', 'ru', 'en'] as const)(
  'pairs each native label with its %s translation only when different, with room to wrap at 320 px and 200%%',
  (locale) => {
    render(
      locale,
      SPOKEN.map(({ code }) => code),
      [],
    );
    for (const { code, name } of SPOKEN) {
      const row = rows.get(name)!;
      const [, column] = Children.toArray(row.children) as ReactElement<ViewProps>[];
      const captions = Children.toArray(column!.props.children) as ReactElement<TextProps>[];
      const translation = languageNames[locale][code];
      expect(translation).toMatch(/\S/);
      expect(captions.map((c) => c.props.children)).toEqual(
        translation === name ? [name] : [name, translation],
      );
      expect(StyleSheet.flatten(column!.props.style)).toMatchObject({ flex: 1, minWidth: 0 });
      expect(StyleSheet.flatten(row.style)).not.toHaveProperty('height');
      for (const { props } of captions) {
        expect(props.numberOfLines).toBeUndefined();
        expect(props.allowFontScaling).not.toBe(false);
        if (props.maxFontSizeMultiplier)
          expect(props.maxFontSizeMultiplier).toBeGreaterThanOrEqual(2);
        expect(StyleSheet.flatten(props.style)).not.toHaveProperty('maxHeight');
      }
    }
  },
);

it('ignores stale codes and keeps only saved or still selected uncommon languages in the short list', () => {
  const saved = ['zz', 'de'] as SpokenLanguage[];
  let chosen = [...saved, 'fr' as const];
  const refresh = () =>
    render('en', saved, chosen, (code) => {
      chosen = toggleLanguage(chosen, code);
    });
  refresh();
  expect(rows.size).toBe(7);
  expect(rows.has('zz')).toBe(false);
  rows.get('Français')!.onPress();
  refresh();
  expect(rows.has('Français')).toBe(false);
  rows.get('Deutsch')!.onPress();
  refresh();
  expect(rows.get('Deutsch')).toMatchObject({
    accessibilityState: { checked: false },
    'aria-checked': false,
  });
  rows.get('Deutsch')!.onPress();
  refresh();
  expect(chosen).toEqual(['de']);
  expect(rows.get('Deutsch')).toMatchObject({
    accessibilityState: { checked: true },
    'aria-checked': true,
  });
});
