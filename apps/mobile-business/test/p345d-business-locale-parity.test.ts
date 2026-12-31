import { expect, test } from 'vitest';
import { fill } from '../src/i18n';
import { de } from '../src/locales/de';
import { es } from '../src/locales/es';
import { fr } from '../src/locales/fr';
import { it } from '../src/locales/it';
import { pl } from '../src/locales/pl';
import { pt } from '../src/locales/pt';

type Messages = { [key: string]: string | Messages };
type Substitutions = { [key: string]: string[] | Substitutions };

function substitutions(messages: Messages, path: string): Substitutions {
  const result: Substitutions = {};
  for (const [key, value] of Object.entries(messages)) {
    const next = `${path}.${key}`;
    if (typeof value !== 'string') {
      result[key] = substitutions(value, next);
      continue;
    }

    // Record every lookup made by the app, including repeated placeholders.
    const names: string[] = [];
    const values = new Proxy<Record<string, string>>(
      {},
      {
        get(_, name: string) {
          names.push(name);
          return 'sample';
        },
      },
    );
    const rendered = fill(value, values);
    expect(rendered.trim(), next).not.toBe('');
    // Compare literal braces too (e.g. the { } example in salon.templateNote).
    names.push(...(rendered.match(/\{[^{}]*\}|[{}]/g) ?? []));
    result[key] = names.sort();
  }
  return result;
}

const polish = substitutions(pl, 'pl');
test.each(Object.entries({ de, pt, es, fr, it }))(
  '%s renders every Polish key with the same substitutions and no blank text',
  (locale, messages) => {
    expect(substitutions(messages, locale)).toStrictEqual(polish);
  },
);
