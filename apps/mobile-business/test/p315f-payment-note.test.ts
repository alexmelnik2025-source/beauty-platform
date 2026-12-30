import { Children, isValidElement, useRef, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { DaySettlement } from '../src/api';
import { formatPrice } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { DayNotes, PaymentNote, TipAndNote } from '../src/screens/PaymentNote';

vi.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TextInput: 'TextInput',
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/ui', () => ({
  Button: 'Button',
  Card: 'Card',
  ErrorText: 'ErrorText',
  colors: {},
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  useRef: vi.fn(),
}));

type Props = {
  children?: ReactNode;
  accessibilityLabel?: string;
  style?: unknown;
  onPress?: () => Promise<void>;
  onChangeText?: (text: string) => void;
};

// Expand the local NoteInput and Grey wrappers down to the mock native controls.
function controls(node: ReactNode): Props[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<Props>(child)) return [];
    if (typeof child.type === 'function') {
      return controls((child.type as (props: Props) => ReactNode)(child.props));
    }
    return [child.props, ...controls(child.props.children)];
  });
}

const row = {
  visitId: 'a',
  staffId: 's',
  time: '00:00',
  customer: '',
  note: 'Receipt',
  amountGrosze: 0,
};
const t = DICTIONARIES.pl;
const money = (amount: number) => formatPrice(amount, 'PLN', 'pl');

it('keeps the note and skips price formatting when the amount is missing', () => {
  const notes = [{ ...row, amountGrosze: undefined }] as unknown as DaySettlement['notes'];
  const format = vi.fn(money);
  const fields = controls(DayNotes({ t, notes, money: format }));
  expect(fields).toContainEqual(expect.objectContaining({ children: row.note }));
  expect(format).not.toHaveBeenCalled();
});

it('omits the section if the report has no notes', () => {
  expect(DayNotes({ t, notes: undefined, money })).toBeNull();
  expect(DayNotes({ t, notes: [], money })).toBeNull();
});

it.each(LOCALES)('shows zero, grosze and the salon time in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const notes = [row, { ...row, visitId: 'b', time: '23:59', customer: 'Ada', amountGrosze: 1205 }];
  const fields = controls(DayNotes({ t, notes, money, staffName: () => undefined }));
  expect(fields.map((field) => field.children)).toEqual(
    expect.arrayContaining([
      t.accounting.notes + ' · 2',
      '00:00 ' + t.day.walkIn,
      '23:59 Ada',
      money(0),
      money(1205),
    ]),
  );
});

it.each(LOCALES)('keeps tip and note inputs independent in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const setTip = vi.fn(),
    setNote = vi.fn();
  const props = { t, currency: 'PLN', setTip, setNote, note: 'Lunch', badTip: false };
  const fields = controls(TipAndNote({ ...props, tip: '0' }));
  // With 200% text each field needs a full row.
  expect(
    fields.filter(
      ({ style }) => Array.isArray(style) && style.some((s) => s?.flexBasis === '100%'),
    ),
  ).toHaveLength(2);
  const tip = fields.find((f) => f.accessibilityLabel === t.checkout.tip)!;
  const note = fields.find((f) => f.accessibilityLabel === t.checkout.note)!;
  expect(tip).toMatchObject({
    value: '0',
    placeholder: '0 zł',
    keyboardType: 'decimal-pad',
    'aria-invalid': false,
  });
  expect(note).toMatchObject({ value: 'Lunch', maxLength: 300, multiline: true });
  tip.onChangeText!('0,05');
  note.onChangeText!('Coffee');
  expect(setTip.mock.calls).toEqual([['0,05']]);
  expect(setNote.mock.calls).toEqual([['Coffee']]);
  const invalid = controls(TipAndNote({ ...props, tip: '0,005', badTip: true }));
  expect(invalid.find((f) => f.accessibilityLabel === t.checkout.tip)).toMatchObject({
    'aria-invalid': true,
  });
  expect(
    invalid.some((f) => Children.toArray(f.children).join('') === '! ' + t.checkout.invalid),
  ).toBe(true);
  const paid = controls(TipAndNote(props));
  expect(paid.filter((f) => f.onChangeText).map((f) => f.accessibilityLabel)).toEqual([
    t.checkout.note,
  ]);
});

function editor(note: string, save?: (value: string | null) => Promise<unknown>) {
  const state: unknown[] = [];
  let index = 0;
  vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
    const slot = index++;
    if (slot === state.length) state.push(initial);
    return [
      state[slot],
      (value) => {
        state[slot] = typeof value === 'function' ? value(state[slot]) : value;
      },
    ];
  });
  vi.mocked(useRef).mockReturnValue({ current: false });
  return () => {
    index = 0;
    const fields = controls(PaymentNote({ t, note, save, about: '00:00 Ada' }));
    return {
      fields,
      button: fields.find((f) => f.onPress),
      input: fields.find((f) => f.onChangeText),
    };
  };
}

it('submits once on a double tap and preserves the draft for a retry after network loss', async () => {
  const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
  const render = editor('', save);
  const add = render().button!;
  expect(add).toMatchObject({ a11yLabel: t.checkout.noteAdd + ': 00:00 Ada' });
  add.onPress!();
  render().input!.onChangeText!('  Coffee  ');
  const submit = render().button!.onPress!;
  const first = submit();
  const second = submit();
  expect(render().button).toMatchObject({ busy: true });
  await Promise.all([first, second]);
  expect(save.mock.calls).toEqual([['Coffee']]);
  const retry = render();
  expect(retry.input).toMatchObject({ value: '  Coffee  ' });
  expect(retry.fields.map((f) => f.children)).toContain(t.error.network);
  expect(retry.button).toMatchObject({ busy: false });
  await retry.button!.onPress!();
  expect(save.mock.calls).toEqual([['Coffee'], ['Coffee']]);
  expect(render().input).toBeUndefined();
});

it.each([
  ['  Lunch  ', []],
  ['   ', [[null]]],
  ['  Tea ', [['Tea']]],
] as const)('edits an existing note with "%s"', async (value, calls) => {
  const save = vi.fn().mockResolvedValue(undefined);
  const render = editor('Lunch', save);
  const edit = render().button!;
  expect(edit).toMatchObject({ a11yLabel: t.checkout.noteEdit + ': 00:00 Ada' });
  edit.onPress!();
  expect(render().input).toMatchObject({ value: 'Lunch' });
  render().input!.onChangeText!(value);
  await render().button!.onPress!();
  expect(save.mock.calls).toEqual(calls);
  expect(render().input).toBeUndefined();
});

it('shows locked notes without edit controls', () => {
  const locked = editor('Lunch')();
  expect(locked.fields.map((f) => f.children)).toContain('Lunch');
  expect(locked.button).toBeUndefined();
});
