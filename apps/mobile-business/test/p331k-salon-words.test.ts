import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { gridEditCancelled } from '../src/calendarGridWords';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { businessSetupWords } from '../src/screens/businessSetupWords';
import { TabBarLens } from '../src/TabBarLens';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const messages = {
  pl: ['Anulowano zmianę', 'Zmień to ustawienie i zapisz ponownie.'],
  en: ['Change cancelled', 'Change this setting and save again.'],
  uk: ['Зміну скасовано', 'Змініть це налаштування та збережіть ще раз.'],
  ru: ['Изменение отменено', 'Измените эту настройку и сохраните ещё раз.'],
  lt: ['Pakeitimas atšauktas', 'Pakeiskite šį nustatymą ir išsaugokite dar kartą.'],
  de: ['Änderung abgebrochen', 'Ändern Sie diese Einstellung und speichern Sie erneut.'],
  fr: ['Modification annulée', 'Modifiez ce réglage et enregistrez à nouveau.'],
  es: ['Cambio anulado', 'Cambie este ajuste y guarde de nuevo.'],
  it: ['Modifica annullata', 'Modifichi questa impostazione e salvi di nuovo.'],
  pt: ['Alteração cancelada', 'Altere esta definição e guarde novamente.'],
} as const;

it('covers every salon language and setup key', () => {
  expect(LOCALES).toEqual(expect.arrayContaining(Object.keys(messages)));
  expect(Object.keys(businessSetupWords).sort()).toEqual([...LOCALES].sort());
  for (const locale of LOCALES) {
    const words = businessSetupWords[locale];
    expect(Object.keys(words).sort()).toEqual(Object.keys(businessSetupWords.pl).sort());
    for (const value of Object.values(words)) expect(value.trim()).not.toBe('');
  }
});

it.each(Object.keys(messages) as (keyof typeof messages)[])(
  'uses the selected language for cancellation and validation in %s',
  (locale) => {
    const [cancelled, invalid] = messages[locale];
    expect(gridEditCancelled(DICTIONARIES[locale])).toContain(cancelled);
    expect(businessSetupWords[locale].invalid).toBe(invalid);
  },
);

it.each(LOCALES)('names each line icon tab once and hides its line drawing in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const tabs = [
    { id: 'calendar', label: t.navigation.calendar },
    { id: 'clients', label: t.clients.open },
    { id: 'shop', label: t.shop.open },
  ];
  const markup = renderToStaticMarkup(
    createElement(TabBarLens<string>, { tabs, selected: 'calendar', onSelect: vi.fn() }),
  );
  const rendered = markup.split(/(?=<div[^>]*role="tab")/).slice(1);
  expect(rendered).toHaveLength(tabs.length);
  tabs.forEach(({ label }, index) => {
    expect(label.trim()).not.toBe('');
    const tab = rendered[index]!;
    expect(tab.match(/aria-label="[^"]*"/g)).toEqual([`aria-label="${label}"`]);
    expect(tab).toMatch(/aria-hidden="true"[^>]*><div[^>]*rotate/);
  });
});
