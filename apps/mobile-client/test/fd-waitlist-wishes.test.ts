import { createElement, type ReactNode } from 'react';
import type { PressableProps, TextInputProps } from 'react-native';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { waitlistPhone } from '../src/waitlist';
import { NO_WISHES } from '../src/wishes';
import { WishesPicker } from '../src/WishesPicker';

const buttons: PressableProps[] = [];
let note: TextInputProps;
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  Pressable(props: PressableProps) {
    buttons.push(props);
    return null;
  },
  TextInput(props: TextInputProps) {
    note = props;
    return null;
  },
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const t = DICTIONARIES.pl;

it.each<[string, string | null]>([
  ['600 111 023', '+48600111023'],
  ['0048 600 111 023', '+48600111023'],
  ['+1234567', '+1234567'],
  ['+123456789012345', '+123456789012345'],
  ['+123456', null],
  ['+0123456789', null],
  ['+1234567890123456', null],
  ['', null],
])('validates the normalized automatic booking phone %j', (input, expected) => {
  expect(waitlistPhone(input, 'Europe/Warsaw')).toBe(expected);
});

it('keeps rapid wish edits between renders, including a second press to clear a choice', () => {
  const onChange = vi.fn();
  buttons.length = 0;
  renderToStaticMarkup(
    createElement(WishesPicker, {
      t,
      questions: { mood: true, drinks: ['tea'], note: true },
      value: NO_WISHES,
      onChange,
    }),
  );
  const press = (label: string) => {
    const button = buttons.find((b) => b.accessibilityLabel?.includes(label));
    expect(button?.onPress).toBeTypeOf('function');
    button!.onPress!({} as Parameters<NonNullable<PressableProps['onPress']>>[0]);
  };
  press(t.wishStep.mood.quiet);
  press(t.wishStep.drink.tea);
  note.onChangeText!('Bez cukru');
  expect(onChange).toHaveBeenLastCalledWith({ mood: 'quiet', drink: 'tea', note: 'Bez cukru' });
  press(t.wishStep.drink.tea);
  expect(onChange).toHaveBeenLastCalledWith({ mood: 'quiet', drink: null, note: 'Bez cukru' });
});

it('renders no empty wishes card when the salon has no questions', () => {
  expect(
    renderToStaticMarkup(
      createElement(WishesPicker, {
        t,
        questions: { mood: false, drinks: [], note: false },
        value: NO_WISHES,
        onChange: vi.fn(),
      }),
    ),
  ).toBe('');
});
