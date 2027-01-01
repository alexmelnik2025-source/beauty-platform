import { expect, test } from 'vitest';
import { calendarDate, formatPrice } from '../src/day';
import { DICTIONARIES, fill } from '../src/i18n';

type Messages = { [key: string]: string | Messages };

function* entries(messages: Messages, prefix = ''): Generator<[string, string]> {
  for (const [key, value] of Object.entries(messages)) {
    const path = prefix + key;
    if (typeof value === 'string') yield [path, value];
    else yield* entries(value, path + '.');
  }
}

const polish = new Map(entries(DICTIONARIES.pl));

test.each(['uk', 'ru', 'en'] as const)(
  '%s renders every salon message with Polish inputs',
  (locale) => {
    const translated = new Map(entries(DICTIONARIES[locale]));
    expect([...translated.keys()].sort()).toEqual([...polish.keys()].sort());

    for (const [path, template] of polish) {
      // Give each input a distinct marker so reordered and repeated values are observable.
      const names = Array.from(template.matchAll(/\{(\w+)\}/g), (match) => match[0].slice(1, -1));
      const values = Object.fromEntries(names.map((name) => [name, '⟦' + name + '⟧']));
      const text = fill(translated.get(path)!, values);
      const label = locale + '.' + path;
      expect(text, label).toMatch(/[^\s\p{Cf}]/u);
      expect(text, label).not.toMatch(/[{}]/);
      expect((text.match(/⟦\w+⟧/g) ?? []).sort(), label).toEqual(
        names.map((name) => values[name]).sort(),
      );
    }
  },
);

test.each(['pl', 'uk', 'ru', 'en'] as const)(
  '%s shows the agreement date and both voucher amounts',
  (locale) => {
    const t = DICTIONARIES[locale];
    const date = calendarDate('2028-02-29', locale);
    expect(fill(t.sellerProfile.accepted, { version: '3', date })).toContain(date);
    expect(date).toContain('29');
    const amount = formatPrice(1234, 'PLN', locale);
    const left = formatPrice(0, 'PLN', locale);
    const message = fill(t.checkout.voucherTakes, { amount, left });
    expect(message).toMatch(/12,34\s*zł/);
    expect(message).toMatch(/0,00\s*zł/);
  },
);
