import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import type { GestureResponderEvent } from 'react-native';
import * as ui from '../src/ui';
import { RateSteps } from '../src/screens/RateSteps';
import { rateStepWords } from '../src/screens/rateStepWords';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

type Props = Parameters<typeof RateSteps>[0];
const first = { fromGrosze: 0, percent: 30 };
const second = { fromGrosze: 10000, percent: 40 };
const rows = [
  { from: '0', percent: '30' },
  { from: '100', percent: '40' },
];
function render(props: Partial<Props>) {
  return renderToStaticMarkup(
    createElement(RateSteps, {
      locale: 'ru',
      currency: 'PLN',
      label: 'Услуги',
      large: false,
      busy: false,
      rows,
      whole: false,
      choosing: false,
      choose: jest.fn(),
      openChoice: jest.fn(),
      update: jest.fn(),
      ...props,
    }),
  );
}

it.each([
  { steps: [] },
  { steps: [first] },
  { steps: [first, second, { fromGrosze: 9000, percent: 50 }] },
  { steps: [first, second, { ...second, percent: 50 }] },
  { steps: [first, { ...second, percent: 30 }] },
  { steps: [first, {}, second] },
  { steps: [first, null, second] },
])('keeps the editor but omits the payout for invalid steps $steps', ({ steps }) => {
  const html = render({ steps: steps as Props['steps'] });
  expect(html).toContain(rateStepWords.ru.add);
  expect(html).not.toContain('мастер получит');
});

it.each([true, false])('keeps the valid payout for wholeMonth=%s', (whole) => {
  const html = render({ steps: [first, second], whole });
  expect(html).toContain('мастер получит');
  expect(html).toContain(whole ? '40 zł' : '30 zł');
});

it.each([false, true])('links only the duplicate percentage to its error (large=%s)', (large) => {
  const html = render({
    large,
    rows: [rows[0]!, { from: '100', percent: '30' }],
    error: { index: 1, field: 'percent', message: rateStepWords.ru.higher },
  });
  const inputs = html.match(/<input[^>]*>/g) ?? [];
  const invalid = inputs.filter((input) => input.includes('aria-invalid="true"'));
  expect(invalid).toHaveLength(1);
  expect(invalid[0]).toContain('aria-label="Услуги % 2"');
  const id = invalid[0]?.match(/aria-describedby="([^"]+)"/)?.[1];
  expect(id).toBeTruthy();
  expect(html).toContain('id="' + id + '"');
  expect(html).toContain('! ' + rateStepWords.ru.higher);
});

it('repeated add presses before the next render produce the same single blank row', () => {
  const buttons = jest.spyOn(ui, 'Pressable');
  try {
    const update = jest.fn<Props['update']>();
    render({ update });
    const add = buttons.mock.calls.find(
      ([button]) => button.accessibilityRole === 'button' && !button.accessibilityLabel,
    )?.[0];
    const event = {} as GestureResponderEvent;
    add!.onPress!(event);
    add!.onPress!(event);
    expect(update.mock.lastCall?.[0]).toEqual([...rows, { from: '', percent: '' }]);
    expect(rows).toHaveLength(2);
  } finally {
    buttons.mockRestore();
  }
});

it('disables edits, add, remove and method selection while saving', () => {
  const html = render({
    busy: true,
    rows: [...rows, { from: '200', percent: '50' }],
    choosing: true,
  });
  expect(html.match(/<input[^>]*readonly/gi)).toHaveLength(6);
  const controls = html.match(/<(?:div|button)[^>]*role="(?:button|radio)"[^>]*>/g) ?? [];
  expect(controls).toHaveLength(5);
  for (const control of controls) expect(control).toContain('aria-disabled="true"');
});
