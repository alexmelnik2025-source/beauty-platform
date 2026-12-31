import { encodeQr, qrRuns } from '../src/qr';
import { QrView } from '../src/QrView';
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

it('starts with empty answers when wishes are missing and toggles a menu item twice', () => {
  const name = 'Cappuccino';
  const { html, onChoice, onChange } = render({
    value: null as never,
    questions: { ...questions, drinkMenu: [null as never, { id: 'c', name, photoUrl: null }] },
  });
  expect(html).toContain('aria-label="Cappuccino"');
  expect(html).toContain(`aria-label="${DICTIONARIES.en.wishStep.noteQ}"`);
  edit('Hello');
  const press = presses.get(name)!;
  press();
  press();
  expect(onChoice.mock.calls).toEqual(
    ['c', null].map((drinkId) => [{ ...NO_WISHES, note: 'Hello', drinkId }]),
  );
  expect(onChange).toHaveBeenCalledTimes(3);
});

it('keeps an empty QR distinct from the last link and hides it until a valid retry', () => {
  const link = 'https://example.org/b/test';
  const draw = (text: string) => renderToStaticMarkup(h(QrView, { text, label: 'Salon QR' }));
  const first = draw(link);
  expect(first).toContain('aria-label="Salon QR"');
  const runs = qrRuns(encodeQr(link));
  const empty = encodeQr('');
  expect(empty.version).toBe(1);
  expect(qrRuns(empty)).not.toEqual(runs);
  for (const text of ['', '  ', 'a'.repeat(2332)]) expect(draw(text)).toBe('');
  expect(draw(link)).toBe(first);
  expect(qrRuns(encodeQr(link))).toEqual(runs);
});
