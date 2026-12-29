import { createElement as h, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { WishesPicker } from '../src/WishesPicker';
import { NO_WISHES, type VisitWishes } from '../src/wishes';

vi.mock('react-native', () => vi.importActual('react-native-web'));

// Capture handlers while keeping the real controls and their accessible markup.
const presses = new Map<string, () => void>();
let edit: (text: string) => void;
vi.mock('../src/ui', async (importOriginal) => {
  const ui = await importOriginal<typeof import('../src/ui')>();
  return {
    ...ui,
    Pressable(props: ComponentProps<typeof ui.Pressable>) {
      if (props.accessibilityLabel && props.onPress)
        presses.set(props.accessibilityLabel, props.onPress as () => void);
      return h(ui.Pressable, props);
    },
    FieldInput(props: ComponentProps<typeof ui.FieldInput>) {
      if (props.onChangeText) edit = props.onChangeText;
      return h(ui.FieldInput, props);
    },
  };
});

const questions = { mood: true, drinks: ['tea' as const], note: true };
function render(options: Partial<ComponentProps<typeof WishesPicker>> = {}) {
  presses.clear();
  const onChange = vi.fn<(value: VisitWishes) => void>();
  const onChoice = vi.fn<(value: VisitWishes) => void>();
  const html = renderToStaticMarkup(
    h(WishesPicker, {
      t: DICTIONARIES.en,
      booking: true,
      questions,
      value: NO_WISHES,
      onChange,
      onChoice,
      ...options,
    }),
  );
  return { html, onChange, onChoice };
}

it('combines rapid edits and clears repeated choices before the parent renders', () => {
  const { onChange, onChoice } = render();
  const w = DICTIONARIES.en.wishStep;
  edit('Hello');
  const quiet = presses.get(w.bookingMood.quiet)!;
  const tea = presses.get(w.drink.tea)!;
  quiet();
  tea();
  expect(onChoice).toHaveBeenLastCalledWith({ mood: 'quiet', drink: 'tea', note: 'Hello' });
  tea();
  quiet();
  expect(onChoice).toHaveBeenLastCalledWith({ ...NO_WISHES, note: 'Hello' });
  edit('');
  expect(onChange).toHaveBeenLastCalledWith(NO_WISHES);
  expect(onChoice).toHaveBeenCalledTimes(4);
});

it('drops the saved name when clearing or replacing a salon drink', () => {
  const { onChange } = render({
    questions: { ...questions, drinkMenu: [{ id: 'a', name: 'Latte', photoUrl: null }] },
    value: { ...NO_WISHES, drinkId: 'a', drinkName: 'Latte' },
  });
  const latte = presses.get('Latte')!;
  latte();
  expect(onChange).toHaveBeenLastCalledWith({ ...NO_WISHES, drinkId: null });
  latte();
  presses.get(DICTIONARIES.en.wishStep.drink.none)!();
  expect(onChange).toHaveBeenLastCalledWith({ ...NO_WISHES, drink: 'none', drinkId: null });
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'labels choices, selection and the full note in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    const w = t.wishStep;
    const { html } = render({ t, value: { mood: 'quiet', drink: 'tea', note: 'x'.repeat(200) } });
    for (const label of [
      w.bookingMood.chat,
      w.bookingMood.quiet,
      w.bookingMood.relax,
      w.drink.tea,
      w.drink.none,
      w.noteQ,
    ]) {
      expect(label).toBeTruthy();
      expect(html).toContain('aria-label="' + label + '"');
    }
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(html).toMatch(/maxlength="200"/i);
    expect(html).toContain('200 / 200');
  },
);

it('hides missing questions and retains only valid menu entries', () => {
  expect(render({ questions: { mood: false, note: false, drinks: [] } }).html).toBe('');
  const item = { id: 'a', name: 'Latte', photoUrl: null };
  render({
    questions: { ...questions, mood: false, drinkMenu: [{ ...item, name: ' ' }, item, item] },
  });
  expect([...presses.keys()]).toEqual(['Latte', DICTIONARIES.en.wishStep.drink.none]);
});
