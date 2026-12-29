import { expect, it } from 'vitest';
import { en } from '../src/locales/en';
import { es } from '../src/locales/es';
import { pl } from '../src/locales/pl';

type Translation = string | { [key: string]: Translation };

function structure(value: Translation, path: string): unknown {
  if (typeof value === 'string') {
    expect(value.trim(), path).not.toBe('');
    return (value.match(/\{[^{}]+\}/g) ?? []).sort();
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, structure(child, `${path}.${key}`)]),
  );
}

it('matches English and Polish keys and placeholders with nonempty Spanish text', () => {
  const spanish = structure(es, 'es');
  expect(spanish).toEqual(structure(en, 'en'));
  expect(spanish).toEqual(structure(pl, 'pl'));
});
