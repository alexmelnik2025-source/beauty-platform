import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import type { Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { LanguagePicker } from '../src/screens/LanguagePicker';
import { staffLanguageCodes } from '../src/staffLanguageCodes';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => {
  jest.restoreAllMocks();
});

it.each(['xx', 'constructor', '', undefined])(
  'shows and announces the default language for invalid locale %s',
  (value) => {
    const t = DICTIONARIES.pl;
    jest.spyOn(React, 'useState').mockReturnValueOnce([true, jest.fn()]);
    const html = render(
      createElement(LanguagePicker, { t, locale: value as Locale, onLocale: jest.fn() }),
    );
    expect(html).toContain(`aria-label="${t.language}: Polski"`);
    expect(html).toContain('PL ▴');
    const selected = html.split('<').filter((tag) => tag.includes('aria-pressed="true"'));
    expect(selected).toHaveLength(1);
    expect(selected[0]).toContain('aria-label="PL · Polski"');
  },
);

it.each(['xx', '__proto__', 'constructor', undefined])(
  'uses Polish speech labels for invalid locale %s without inventing spoken languages',
  (value) => {
    const locale = value as Locale;
    expect(staffLanguageCodes(['uk', 'xx', 'en', 'uk'], locale)).toEqual({
      text: 'UA EN',
      label: 'Mówi: ukraiński, angielski',
    });
    expect(staffLanguageCodes(['xx', 'constructor'], locale)).toBeNull();
  },
);
