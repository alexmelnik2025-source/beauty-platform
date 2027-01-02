import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import type { GestureResponderEvent } from 'react-native';
import { parseSteps, type StepDraft } from '../src/commissions';
import * as fields from '../src/formFields';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { businessSetupWords } from '../src/screens/businessSetupWords';
import { RateProgress, RateSteps } from '../src/screens/RateSteps';
import { rateStepWords } from '../src/screens/rateStepWords';
import * as ui from '../src/ui';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const field = jest.spyOn(fields, 'FormField');
const pressable = jest.spyOn(ui, 'Pressable');
const rows = [
  { from: '0', percent: '30' },
  { from: '100', percent: '40' },
  { from: '200', percent: '50' },
];

function render(props: Partial<Parameters<typeof RateSteps>[0]> = {}) {
  field.mockClear();
  pressable.mockClear();
  const update = jest.fn<(items: StepDraft[]) => void>();
  const locale = props.locale ?? 'en';
  const html = renderToStaticMarkup(
    createElement(RateSteps, {
      locale,
      currency: 'PLN',
      label: DICTIONARIES[locale].team.services,
      large: false,
      busy: false,
      whole: true,
      choose: jest.fn(),
      choosing: true,
      openChoice: jest.fn(),
      rows,
      update,
      ...props,
    }),
  );
  const inputs = field.mock.calls.map(([input]) => input);
  const buttons = pressable.mock.calls
    .map(([button]) => button)
    .filter((button) => button.accessibilityRole === 'button');
  return { html, update, inputs, buttons };
}

it('appends a blank step, protects the first step and keeps at least two rows', () => {
  const initial = rows.slice(0, 2);
  const { buttons, update, inputs } = render({ rows: initial });
  expect(inputs.map((input) => input.editable)).toEqual([false, true, true, true]);
  expect(buttons).toHaveLength(1);
  buttons[0]!.onPress!({} as GestureResponderEvent);
  const added = update.mock.calls[0]![0];
  expect(added).toEqual([...initial, { from: '', percent: '' }]);
  const next = render({ rows: added });
  expect(next.buttons.map((button) => button.accessibilityLabel).filter(Boolean)).toEqual([
    'Remove step 2',
    'Remove step 3',
  ]);
});

it('removes only the middle step and renumbers the remaining fields in order', () => {
  const { buttons, update } = render();
  buttons.find((button) => button.accessibilityLabel === 'Remove step 2')!.onPress!(
    {} as GestureResponderEvent,
  );
  const remaining = update.mock.calls[0]![0];
  expect(remaining).toEqual([rows[0], rows[2]]);
  const { inputs } = render({ rows: remaining });
  const label = DICTIONARIES.en.team.services;
  expect(inputs.map((input) => [input.accessibilityLabel, input.value])).toEqual([
    ['from zł 1', '0'],
    [label + ' % 1', '30'],
    ['from zł 2', '200'],
    [label + ' % 2', '50'],
  ]);
});

it.each([
  { key: 'from', value: '250', reason: 'from', message: rateStepWords.en.invalid },
  { key: 'percent', value: '55', reason: 'higher', message: rateStepWords.en.higher },
] as const)(
  'preserves draft order and marks only the following $key when it stops increasing',
  ({ key, value, reason, message }) => {
    const { inputs, update } = render();
    const offset = key === 'from' ? 0 : 1;
    inputs[2 + offset]!.onChangeText!(value);
    const edited = update.mock.calls[0]![0];
    expect(edited).toEqual([rows[0], { ...rows[1], [key]: value }, rows[2]]);
    expect(parseSteps(edited).error).toEqual({ index: 2, field: reason });
    const invalid = render({ rows: edited, error: { index: 2, field: key, message } });
    const label = key === 'from' ? 'from zł 3' : DICTIONARIES.en.team.services + ' % 3';
    expect(invalid.inputs.filter((input) => input.error)).toEqual([
      expect.objectContaining({ accessibilityLabel: label, error: message }),
    ]);
    expect(invalid.html).toContain(message);
    expect(invalid.html.match(/aria-invalid="true"/g)).toHaveLength(1);
  },
);

const translations = {
  pl: ['Zmień to ustawienie i zapisz ponownie.', '+ Dodaj próg', 'Usuń próg'],
  en: ['Change this setting and save again.', '+ Add step', 'Remove step'],
  uk: ['Змініть це налаштування та збережіть ще раз.', '+ Додати щабель', 'Прибрати щабель'],
  ru: ['Измените эту настройку и сохраните ещё раз.', '+ Добавить ступень', 'Убрать ступень'],
  lt: ['Pakeiskite šį nustatymą ir išsaugokite dar kartą.', '+ Pridėti ribą', 'Pašalinti ribą'],
  de: [
    'Ändern Sie diese Einstellung und speichern Sie erneut.',
    '+ Stufe hinzufügen',
    'Stufe entfernen',
  ],
  fr: ['Modifiez ce réglage et enregistrez à nouveau.', '+ Ajouter un seuil', 'Supprimer le seuil'],
  es: ['Cambie este ajuste y guarde de nuevo.', '+ Añadir tramo', 'Quitar tramo'],
  it: ['Modifichi questa impostazione e salvi di nuovo.', '+ Aggiungi soglia', 'Rimuovi soglia'],
  pt: ['Altere esta definição e guarde novamente.', '+ Adicionar escalão', 'Remover escalão'],
} as const;

it.each(Object.keys(translations) as (keyof typeof translations)[])(
  '%s shows the salon setup message and step controls in the selected language',
  (locale) => {
    const [invalid, add, remove] = translations[locale];
    expect(businessSetupWords[locale].invalid).toBe(invalid);
    const { html } = render({ locale });
    expect(html).toContain(add);
    expect(html).toContain('aria-label="' + remove + ' 2"');
    const words = rateStepWords[locale];
    for (const text of [
      words.revenue,
      words.method,
      words.whole,
      words.excess,
      words.first,
      words.previous,
    ])
      expect(html).toContain(text);
  },
);

it.each(LOCALES)('%s announces exact whole percentages on the monthly revenue bar', (locale) => {
  const html = renderToStaticMarkup(
    createElement(RateProgress, {
      locale,
      currency: 'PLN',
      person: {
        staffId: 'anna',
        displayName: 'Anna',
        active: true,
        commissionPercent: 30,
        productCommissionPercent: 0,
        monthServicesGrosze: 2900,
        ratePlan: {
          wholeMonth: true,
          steps: [
            { fromGrosze: 0, percent: 30 },
            { fromGrosze: 10000, percent: 40 },
          ],
        },
      },
    }),
  );
  expect(html).toContain('aria-label="' + rateStepWords[locale].revenue + '"');
  expect(html).toContain('aria-valuenow="29"');
});
