import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { StyleSheet, type TextInputProps, type TextProps } from 'react-native';
import { colors } from '../src/colors';
import { todayIn } from '../src/day';
import { DICTIONARIES } from '../src/i18n';
import { reportRange } from '../src/reports';
import { ReportPeriodForm } from '../src/screens/ReportPeriodForm';

type Input = TextInputProps & { 'aria-describedby'?: string; 'aria-invalid'?: boolean };
type Button = { accessibilityLabel: string; onPress(): Promise<void>; children: ReactNode };
const inputs = new Map<string, Input>();
let button: Button;
let alert: TextProps;
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: ({ children }: { children: ReactNode }) => children,
  Text: (props: TextProps) => {
    if (props.role === 'alert') alert = props;
    return null;
  },
  TextInput: (props: Input) => {
    inputs.set(props.accessibilityLabel!, props);
    return null;
  },
  Pressable: (props: Button) => {
    button = props;
    return props.children;
  },
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  inputs.clear();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function expectError(field: Input, message: string) {
  expect(field['aria-invalid']).toBe(true);
  expect(field.accessibilityHint).toBe(message);
  expect(alert.nativeID).toBeTruthy();
  expect(field['aria-describedby']).toBe(alert.nativeID);
  expect(alert.children).toContain(message);
  expect(alert.numberOfLines).toBeUndefined();
  expect(StyleSheet.flatten(field.style)?.borderColor).toBe(colors.danger);
}

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  '%s ties errors to the affected date and clears them after editing',
  async (locale) => {
    const t = DICTIONARIES[locale];
    const apply = jest.fn();
    const from = () => inputs.get(t.schedule.from)!;
    const to = () => inputs.get(t.schedule.to)!;
    act(() =>
      root.render(
        createElement(ReportPeriodForm, {
          t,
          initial: { from: '2027-02-29', to: '2027-02-28' },
          apply,
        }),
      ),
    );
    expect(button.accessibilityLabel).toBe(t.reports.showReport);
    expect(from()['aria-invalid']).toBe(false);
    await act(() => button.onPress());
    expectError(from(), t.reports.badDate);
    expect(to()['aria-invalid']).toBe(false);
    act(() => from().onChangeText!('2027-03-01'));
    expect(from()['aria-describedby']).toBeUndefined();
    expectError(to(), t.reports.badRange);
    await act(() => button.onPress());
    expect(apply).not.toHaveBeenCalled();
    act(() => to().onChangeText!('2027-03'));
    expectError(to(), t.reports.badDate);
    act(() => to().onChangeText!(' 2027-03-01 '));
    expect(to()['aria-invalid']).toBe(false);
    expect(to().accessibilityHint).toBeUndefined();
    await act(async () => {
      await Promise.all([button.onPress(), button.onPress()]);
    });
    expect(apply.mock.calls).toEqual([[{ from: '2027-03-01', to: '2027-03-01' }]]);
  },
);

it.each([
  ['Europe/Warsaw', '2028-12-31T23:00:00Z'],
  ['America/New_York', '2029-01-01T05:00:00Z'],
])('counts inclusive salon dates across New Year in %s', async (zone, midnight) => {
  const t = DICTIONARIES.en;
  const apply = jest.fn();
  const before = todayIn(zone, new Date(Date.parse(midnight) - 1));
  const after = todayIn(zone, new Date(midnight));
  const initial = reportRange('year', before);
  act(() => root.render(createElement(ReportPeriodForm, { t, initial, apply })));
  const end = () => inputs.get(t.schedule.to)!;
  expect(end().value).toBe('2028-12-31');
  act(() => end().onChangeText!(after));
  await act(() => button.onPress());
  expectError(end(), t.reports.badRange);
  expect(apply).not.toHaveBeenCalled();
  act(() => end().onChangeText!(before));
  await act(() => button.onPress());
  expect(apply.mock.calls).toEqual([[{ from: '2028-01-01', to: '2028-12-31' }]]);
});
