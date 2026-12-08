import { expect, it } from '@jest/globals';
import { disabledServiceLabel } from '../src/locales/serviceStatus';

it.each<[keyof typeof disabledServiceLabel, string]>([
  ['pl', 'Wyłączona'],
  ['en', 'Disabled'],
  ['uk', 'Вимкнена'],
  ['ru', 'Выключена'],
])('labels disabled services in %s', (locale, label) => {
  expect(disabledServiceLabel[locale]).toBe(label);
});
