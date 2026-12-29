import React, { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyContacts, type ContactsForm } from '../src/clientContacts';
import { DICTIONARIES, LANGUAGE_NAMES } from '../src/i18n';
import { ClientContactsFields } from '../src/screens/ClientContactsFields';
import { FilterChip } from '../src/screens/ClientFiltersSheet';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/formFields', () => ({ FormField: () => null }));
type Chip = {
  accessibilityLabel: string;
  accessibilityState: { selected?: boolean; checked?: boolean };
  'aria-checked'?: boolean;
  onPress: () => void;
};
const chips: Chip[] = [];
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: Chip) => {
    chips.push(props);
    return null;
  },
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

beforeEach(() => {
  vi.stubGlobal('React', React);
  chips.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function renderContacts(locale: unknown) {
  const onChange = vi.fn();
  renderToStaticMarkup(
    createElement(ClientContactsFields, {
      t: DICTIONARIES.pl,
      form: { ...emptyContacts('pl'), locale } as ContactsForm,
      onChange,
      problem: null,
      timeZone: 'Europe/Warsaw',
    }),
  );
  return onChange;
}

it.each([undefined, null, '', '  ', 42])(
  'offers only named languages for an incomplete locale %j',
  (locale) => {
    const change = renderContacts(locale);
    expect(chips.map((c) => c.accessibilityLabel)).toEqual(Object.values(LANGUAGE_NAMES));
    expect(chips.some((c) => c.accessibilityState.selected)).toBe(false);
    chips[1]!.onPress();
    expect(change).toHaveBeenCalledWith(emptyContacts('uk'));
  },
);

it('keeps an externally set language selected', () => {
  renderContacts('tr');
  expect(chips.at(-1)).toMatchObject({
    accessibilityLabel: 'TR',
    accessibilityState: { selected: true },
  });
});

it('exposes the cleared filter state to native and web screen readers', () => {
  const clear = vi.fn();
  for (const checked of [false, true]) {
    renderToStaticMarkup(
      createElement(FilterChip, {
        label: DICTIONARIES.pl.clients.inactiveAll,
        checked,
        onPress: clear,
      }),
    );
    const chip = chips.at(-1)!;
    expect(chip.accessibilityState.checked).toBe(checked);
    expect(chip['aria-checked']).toBe(checked);
    if (!checked) chip.onPress();
  }
  expect(clear).toHaveBeenCalledTimes(1);
});
