import { beforeEach, expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import {
  StyleSheet,
  type GestureResponderEvent,
  type ViewProps,
  type TextProps,
  type PressableProps,
  type SwitchProps,
} from 'react-native';
import type { Location } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';
import { WhoSettlesSection } from '../src/screens/WhoSettlesSection';

const views: ViewProps[] = [];
const texts: TextProps[] = [];
const radios: PressableProps[] = [];
const switches: SwitchProps[] = [];
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: (props: ViewProps) => {
    views.push(props);
    return props.children;
  },
  Text: (props: TextProps) => {
    texts.push(props);
    return props.children;
  },
  Switch: (props: SwitchProps) => {
    switches.push(props);
    return null;
  },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: (props: PressableProps) => {
    radios.push(props);
    return props.children;
  },
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
beforeEach(() => {
  views.length = texts.length = radios.length = switches.length = 0;
});
function render(draft: SalonDraft, t = DICTIONARIES.en) {
  renderToStaticMarkup(createElement(WhoSettlesSection, { draft, t }));
}
const modes = ['managers', 'reminder', 'required'] as const;
const w = DICTIONARIES.en.accounting;

it.each([0, 1, 50])('offers one salon-wide choice for a team of size %i', (size) => {
  // Staff is not a section prop. Extra roster data must not change the salon settings.
  const staff = Array.from({ length: size }, (_, i) => ({
    id: String(i),
    name: 'Specialist ' + i,
  }));
  const values = {
    ...settingsForm({ settlementMode: 'reminder', countCash: false } as Location),
    staff,
  };
  const draft = new SalonDraft(values);
  render(draft);
  expect(views.filter((v) => v.accessibilityRole === 'radiogroup')).toHaveLength(1);
  expect(radios.map((r) => r.accessibilityLabel)).toEqual([w.managers, w.reminder, w.required]);
  expect(
    radios.filter((r) => r.accessibilityState?.checked).map((r) => r.accessibilityLabel),
  ).toEqual([w.reminder]);
  expect(switches).toHaveLength(1);
  expect(draft.edits).toEqual({});
});

it('does not silently replace an unknown server mode until the owner chooses a known one', () => {
  const draft = new SalonDraft(
    settingsForm({
      settlementMode: 'future',
      controlledAccounting: true,
      countCash: false,
    } as unknown as Location),
  );
  render(draft);
  expect(radios.map((r) => r['aria-checked'])).toEqual([false, false, false]);
  expect(radios.map((r) => r.accessibilityState?.checked)).toEqual([false, false, false]);
  expect(draft.values.settlementMode).toBe('future');
  expect(draft.edits).toEqual({});
  const choice = radios.find((r) => r.accessibilityLabel === w.managers);
  choice?.onPress?.({} as GestureResponderEvent);
  expect(draft.edits).toEqual({ settlementMode: 'managers' });
  expect(draft.values.countCash).toBe(false);
});

it.each(LOCALES)('names the group, options and cash switch for screen readers in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const a = t.accounting;
  render(new SalonDraft(settingsForm({} as Location)), t);
  expect(views).toContainEqual(
    expect.objectContaining({ accessibilityRole: 'radiogroup', accessibilityLabel: a.mode }),
  );
  expect(radios).toMatchObject(
    modes.map((mode) => ({
      accessibilityRole: 'radio',
      accessibilityLabel: a[mode],
      accessibilityHint: a[`${mode}Hint`],
    })),
  );
  expect(switches).toMatchObject([{ accessibilityLabel: a.count, accessibilityHint: a.countHint }]);
  const labels = [...radios, ...switches].map((control) => control.accessibilityLabel);
  expect(new Set(labels).size).toBe(4);
  for (const label of labels) {
    expect(label?.trim()).toBeTruthy();
    expect(texts.map((text) => text.children)).toContain(label);
  }
});

it('lets all four label and hint pairs share the remaining width at 320 px', () => {
  render(new SalonDraft(settingsForm({} as Location)));
  const columns = views.filter((v) => StyleSheet.flatten(v.style)?.flex === 1);
  expect(columns).toHaveLength(4);
  for (const column of columns) {
    expect(StyleSheet.flatten(column.style)?.width).toBeUndefined();
  }
  for (const label of [
    w.managers,
    w.managersHint,
    w.reminder,
    w.reminderHint,
    w.required,
    w.requiredHint,
    w.count,
    w.countHint,
  ]) {
    const text = texts.find((item) => item.children === label);
    expect(text).toBeDefined();
    expect(text?.numberOfLines).toBeUndefined();
    expect(text?.allowFontScaling).not.toBe(false);
  }
});
