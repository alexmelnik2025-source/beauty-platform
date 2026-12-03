import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';

type Messages = { [key: string]: string | Messages };
type Placeholders = { [key: string]: string[] | Placeholders };

function placeholders(messages: Messages): Placeholders {
  return Object.fromEntries(
    Object.entries(messages).map(([key, value]) => [
      key,
      typeof value === 'string'
        ? (value.match(/\{[^{}]*\}|[{}]/g) ?? []).sort()
        : placeholders(value),
    ]),
  );
}

describe('business language picker dictionaries', () => {
  it('offers every registered language once', () => {
    expect([...LOCALES].sort()).toEqual(Object.keys(DICTIONARIES).sort());
  });

  const reference = placeholders(DICTIONARIES.pl);
  it.each(Object.entries(DICTIONARIES))('%s preserves every key and placeholder', (_, messages) => {
    expect(placeholders(messages)).toStrictEqual(reference);
  });
});
