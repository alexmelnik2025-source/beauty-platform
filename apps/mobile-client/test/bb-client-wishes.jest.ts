import { expect, it, jest } from '@jest/globals';
import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { DICTIONARIES } from '../src/i18n';
import { QrView } from '../src/QrView';
import { WishesPicker } from '../src/WishesPicker';
import { NO_WISHES } from '../src/wishes';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'keeps empty fields hidden and links the drink error in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    const questions = { mood: false, drinks: [], note: false };
    const props = { t, questions, value: NO_WISHES, onChange: jest.fn() };
    expect(render(h(WishesPicker, props))).toBe('');
    const markup = render(
      h(WishesPicker, {
        ...props,
        questions: {
          ...questions,
          mood: true,
          drinkMenu: [{ id: 'a', name: 'Latte', photoUrl: null }],
        },
        invalid: 'drinkId',
      }),
    );
    const id = markup.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(markup).toContain('id="' + id + '"');
    expect(markup.indexOf('aria-describedby')).toBeGreaterThan(markup.indexOf(t.wishStep.drinkQ));
    expect(markup).toContain(t.wishStep.badChoice);
    expect(markup.match(/role="alert"/g)).toHaveLength(1);
  },
);

it('updates the accessible name of a cached QR and clears it for an empty link', () => {
  for (const t of Object.values(DICTIONARIES)) {
    const label = t.salon.qrAlt;
    const markup = render(h(QrView, { text: 'https://example.org/b/bb', label }));
    expect(markup).toContain('aria-label="' + label + '"');
    expect(markup).toContain('role="img"');
    expect(markup).toContain('aria-hidden="true"');
  }
  expect(render(h(QrView, { text: ' ', label: DICTIONARIES.pl.salon.qrAlt }))).toBe('');
});
