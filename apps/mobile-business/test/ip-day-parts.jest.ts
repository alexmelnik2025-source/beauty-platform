import { beforeEach, expect, it, jest } from '@jest/globals';
import { createElement as h, type ReactNode } from 'react';
import { View, StyleSheet, type ViewProps } from 'react-native';
import { CalendarColumnHeader } from '../src/CalendarColumnHeader';
import { DaySummaryScreen } from '../src/screens/DaySummaryScreen';
import { VisitActionLayout } from '../src/screens/VisitActionLayout';

const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

type Control = {
  accessibilityRole?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  children?: ReactNode;
};
const mockControls: Control[] = [];
const mockViews = new Map<string, ViewProps>();
let mockDimensions = { width: 320, fontScale: 1 };

jest.mock('react-native', () => ({
  Animated: { View: ({ children }: ViewProps) => children },
  Platform: { OS: 'ios' },
  useWindowDimensions: () => mockDimensions,
  StyleSheet: {
    create: (styles: unknown) => styles,
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(Infinity)),
  },
  View: (props: ViewProps) => {
    if (props.testID) mockViews.set(props.testID, props);
    return props.children;
  },
  Text: ({ accessibilityRole, accessibilityLabel, children }: Control) =>
    h('span', { role: accessibilityRole, 'aria-label': accessibilityLabel }, children),
}));
jest.mock('../src/FormScrollView', () => ({
  FormScrollView: ({ children }: ViewProps) => h('section', null, children),
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: Control) => {
    mockControls.push(props);
    return props.children;
  },
}));

beforeEach(() => {
  mockControls.length = 0;
  mockViews.clear();
});

it.each<['pl' | 'en', string, string, string]>([
  ['pl', 'Podsumowanie dnia', 'Kalendarz', '25 grudnia'],
  ['en', 'Day summary', 'Calendar', '25 December'],
])('labels the summary and returns to the calendar in %s', (_locale, name, back, title) => {
  const onBack = jest.fn();
  const output = render(
    h(DaySummaryScreen, {
      back,
      title,
      spokenTitle: name + ', ' + title,
      onBack,
      refreshProps: {},
      children: null,
    }),
  );
  // The date is the title; a screen reader also hears what it is about.
  expect(output).toContain(`<span role="header" aria-label="${name}, ${title}">${title}</span>`);
  expect(mockControls).toEqual([
    expect.objectContaining({ accessibilityRole: 'button', accessibilityLabel: back }),
  ]);
  mockControls[0]?.onPress?.();
  expect(onBack).toHaveBeenCalledTimes(1);
});

it.each<[string | undefined, string | null, string | undefined]>([
  ['Ada', 'Day off', 'Ada · Day off'],
  ['Ada', null, 'Ada'],
  ['', 'Day off', 'Day off'],
  [undefined, null, undefined],
  ['', '', undefined],
])('labels the calendar column for %s and %s', (accessibilityLabel, offDuty, label) => {
  const onPress = jest.fn();
  expect(render(h(CalendarColumnHeader, { accessibilityLabel, offDuty, onPress }, 'A'))).toBe('A');
  expect(mockControls[0]?.accessibilityLabel).toBe(label);
  mockControls[0]?.onPress?.();
  expect(onPress).toHaveBeenCalledTimes(1);
});

it.each<[string | null, string | null, string]>([
  ['Save', 'Retry', '<section>Visit</section>RetrySave'],
  ['Save', null, '<section>Visit</section>Save'],
  [null, 'Retry', '<section>Visit</section>'],
])('keeps the action %s and its error %s outside scrolling content', (action, error, expected) => {
  expect(render(h(VisitActionLayout, { children: 'Visit', contentStyle: {}, action, error }))).toBe(
    expected,
  );
});

it.each<[number, number, string]>([
  [320, 1, 'row'],
  [320, 1.5, 'column'],
  [400, 1.5, 'row'],
])('lays out actions at width %i and font scale %f', (width, fontScale, direction) => {
  mockDimensions = { width, fontScale };
  const action = h(
    View,
    { testID: 'actions', style: { flexDirection: 'row' } },
    h(View, { testID: 'save', style: { flexGrow: 1 } }, 'Save'),
    'Cancel',
  );
  expect(render(h(VisitActionLayout, { children: null, contentStyle: {}, action }))).toContain(
    'SaveCancel',
  );
  expect(StyleSheet.flatten(mockViews.get('actions')?.style)?.flexDirection).toBe(direction);
  expect(StyleSheet.flatten(mockViews.get('save')?.style)?.flexGrow).toBe(
    direction === 'column' ? 0 : 1,
  );
});
