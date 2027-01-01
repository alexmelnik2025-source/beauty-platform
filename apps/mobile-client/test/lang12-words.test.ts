import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { formatDay, formatInstant, formatPrice, shortMonth } from '../src/format';
import { DICTIONARIES, fill, LANGUAGE_NAMES, LOCALES } from '../src/i18n';
import { acceptedText, totalLabel } from '../src/locales/basketParts';
import { pluralForm } from '../src/plural';
import { reviewCount } from '../src/screens/homeWords';
import { productCount } from '../src/screens/marketWords';
import { marketPrice } from '../src/shop';

/**
 * Words live in many files, some inside screens and not exported. Every table that lists the
 * languages is read from the source, so a language missing from any of them is found here.
 */
const SRC = join(__dirname, '../src/');
const NEW = ['lt', 'de', 'fr', 'es', 'it', 'pt'] as const;
const ADDED = [
  ...NEW,
  'lv',
  'et',
  'cs',
  'sk',
  'nl',
  'ro',
  'bg',
  'hr',
  'sl',
  'da',
  'sv',
  'fi',
  'el',
  'hu',
] as const;

/** Letters that give away a text left in another language. */
function foreignLetters(locale: (typeof ADDED)[number]) {
  if (locale === 'bg') return /[ąćęłńśźżіїєґыэё]/iu;
  if (locale === 'lt') return /[ćłńśźż\p{Script=Cyrillic}]/iu;
  if (locale === 'hr') return /[ąęłńśźż\p{Script=Cyrillic}]/iu;
  return /[ąćęłńśźż\p{Script=Cyrillic}]/iu;
}

type Table = { name: string; words: Map<string, Map<string, string>> };

function texts(node: ts.Expression, path = '', out = new Map<string, string>()) {
  if (ts.isStringLiteralLike(node)) out.set(path || '=', node.text);
  else if (ts.isArrayLiteralExpression(node))
    node.elements.forEach((item, i) => texts(item, `${path}[${i}]`, out));
  // americanWords({…}, {changes for the USA}): the words themselves are the first object.
  else if (ts.isCallExpression(node) && node.expression.getText() === 'americanWords')
    texts(node.arguments[0]!, path, out);
  else if (ts.isObjectLiteralExpression(node))
    for (const property of node.properties)
      if (ts.isPropertyAssignment(property))
        texts(property.initializer, `${path}.${property.name.getText()}`, out);
  return out;
}

const tables: Table[] = [];
for (const file of readdirSync(SRC, { recursive: true }) as string[]) {
  if (!/\.tsx?$/.test(file)) continue;
  const source = ts.createSourceFile(
    file,
    readFileSync(SRC + file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const entries = node.properties.filter(ts.isPropertyAssignment);
      const keys = entries.map((p) => p.name.getText());
      // `spoken` inside a dictionary also has these codes, but it names languages.
      if (keys.includes('pl') && keys.includes('sq') && !keys.includes('be')) {
        const line = source.getLineAndCharacterOfPosition(node.pos).line + 1;
        tables.push({
          name: `${file}:${line}`,
          words: new Map(entries.map((p) => [p.name.getText(), texts(p.initializer)])),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

describe('words of the client app', () => {
  it('finds the word tables', () => {
    expect(tables.length).toBeGreaterThan(30);
  });

  it.each(tables)('$name has all keys and values in every language', ({ words }) => {
    expect([...words.keys()].sort()).toEqual([...LOCALES].sort());
    const polish = words.get('pl')!;
    for (const locale of LOCALES) {
      const own = words.get(locale)!;
      for (const [key, original] of polish) {
        const text = own.get(key);
        expect.soft(text?.trim(), `${locale}${key}`).toBeTruthy();
        expect.soft(slots(text ?? ''), `${locale}${key}`).toEqual(slots(original));
      }
    }
  });

  it.each(tables)('$name has no Polish or Cyrillic left in the new languages', ({ words }) => {
    for (const locale of ADDED)
      for (const [key, text] of words.get(locale)!)
        expect.soft(text, `${locale}${key}`).not.toMatch(foreignLetters(locale));
  });
});

it('names each new language in itself', () => {
  expect(NEW.map((l) => LANGUAGE_NAMES[l])).toEqual([
    'Lietuvių',
    'Deutsch',
    'Français',
    'Español',
    'Italiano',
    'Português',
  ]);
});

it.each([
  ['lt', 'lt'],
  ['de', 'de'],
  ['fr', 'fr'],
  ['es', 'es'],
  ['it', 'it'],
  ['pt', 'pt-PT'],
] as const)('chooses the same plural form as the browser in %s', (locale, tag) => {
  const rules = new Intl.PluralRules(tag);
  for (let n = 0; n <= 230; n += 1) expect(pluralForm(locale, n), String(n)).toBe(rules.select(n));
});

it('counts products, reviews, salons and days in the new languages', () => {
  const counts = [0, 1, 2, 9, 10, 11, 21, 22];
  expect(counts.map((n) => productCount('lt', n))).toEqual([
    '0 prekių',
    '1 prekė',
    '2 prekės',
    '9 prekės',
    '10 prekių',
    '11 prekių',
    '21 prekė',
    '22 prekės',
  ]);
  expect([0, 1, 2].map((n) => productCount('fr', n))).toEqual([
    '0 produit',
    '1 produit',
    '2 produits',
  ]);
  expect([0, 1, 2].map((n) => reviewCount('de', n))).toEqual([
    '0 Bewertungen',
    '1 Bewertung',
    '2 Bewertungen',
  ]);
  expect(totalLabel('es', 2)).toBe('Total · 2 salones');
  expect(acceptedText('pt', 1)).toContain('no salão');
  expect(acceptedText('lt', 21)).toContain('(21)');
  const { validity, extraWithin } = DICTIONARIES.lt.bonuses;
  expect(['1', '3', '10', '21'].map((days) => fill(validity, { days }))).toEqual([
    'taškai galioja 1 dieną',
    'taškai galioja 3 dienas',
    'taškai galioja 10 dienų',
    'taškai galioja 21 dieną',
  ]);
  expect(fill(extraWithin, { days: '14' })).toBe('kai sugrįžtate per 14 dienų');
});

it('writes dates and money as each new language does, and złoty always as "zł"', () => {
  const plain = (text: string) => text.replace(/\s/g, ' ');
  expect(NEW.map((l) => formatDay('2026-11-10', l))).toEqual([
    'lapkričio 10 d., antradienis',
    'Dienstag, 10. November',
    'mardi 10 novembre',
    'martes, 10 de noviembre',
    'martedì 10 novembre',
    'terça-feira, 10 de novembro',
  ]);
  expect(
    formatInstant('2026-11-10T14:30:00Z', 'de', { timeZone: 'Europe/Berlin', timeStyle: 'short' }),
  ).toBe('15:30');
  expect(NEW.map((l) => plain(formatPrice(7000, 'PLN', l)))).toEqual(NEW.map(() => '70 zł'));
  expect(NEW.map((l) => plain(formatPrice(123450, 'EUR', l)))).toEqual([
    '1 234,50 €',
    '1.234,50 €',
    '1 234,50 €',
    '1234,50 €',
    '1234,50 €',
    '1234,50 €',
  ]);
  // "pt" alone means Brazil to the formatter: 12.345,50.
  expect(plain(marketPrice(1234550, 'EUR', 'pt'))).toBe('12 345,50 €');
});

it('names the short month in letters in every language', () => {
  const december = new Date('2026-12-05');
  expect(shortMonth(december, 'pl')).toBe('gru');
  expect(shortMonth(december, 'lt')).toBe('gruod');
  expect(shortMonth(december, 'de')).toBe('Dez');
  for (const locale of LOCALES)
    for (let month = 0; month < 12; month += 1)
      expect(shortMonth(new Date(Date.UTC(2026, month, 5)), locale)).toMatch(/^\p{L}{2,}$/u);
});
