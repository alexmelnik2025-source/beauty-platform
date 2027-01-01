import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import type { Locale } from '../src/api';
import { countText } from '../src/bookingRules';
import { dayTitle, formatPrice, INTL_LOCALE, weekdayName } from '../src/day';
import { DICTIONARIES, firstLocale, LANGUAGE_NAMES, LOCALES } from '../src/i18n';
import { priceLocale, shortPrice } from '../src/newVisit';
import { pluralForm } from '../src/plural';
import { visitCount } from '../src/screens/calendarHeaderWords';
import { counted } from '../src/screens/dayReportWords';
import { reportCount } from '../src/screens/reportLabels';
import { holdLabel } from '../src/screens/shopPolicyWords';

const NEW: Locale[] = ['lt', 'de', 'fr', 'es', 'it', 'pt'];
const src = join(__dirname, '../src');
const shared = join(__dirname, '../../shared');

type Leaves = Map<string, string>;
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ');
const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

function nameOf(property: ts.ObjectLiteralElementLike) {
  const name = property.name;
  return name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : undefined;
}

/** "a.b" → its text; anything but a plain text (a call, a reference) is kept as written. */
function leaves(node: ts.Expression, path = '', found: Leaves = new Map()): Leaves {
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node))
    leaves(node.expression, path, found);
  else if (ts.isObjectLiteralExpression(node)) {
    for (const property of node.properties) {
      if (ts.isPropertyAssignment(property))
        leaves(property.initializer, `${path}.${nameOf(property)}`, found);
    }
  } else if (ts.isArrayLiteralExpression(node)) {
    node.elements.forEach((element, i) => leaves(element, `${path}.${i}`, found));
  } else found.set(path, ts.isStringLiteralLike(node) ? node.text : '');
  return found;
}

/** Every object of the app that has one entry per language, whatever it is called. */
function wordTables() {
  const files = [src, shared].flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes('node_modules'))
      .map((file) => join(dir, file)),
  );
  return files.flatMap((file) => {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const tables: { at: string; languages: Map<string, Leaves> }[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const names = node.properties.map(nameOf);
        if (['pl', 'uk', 'ru', 'en'].every((language) => names.includes(language))) {
          // The list of spoken languages also has keys named "pl", "uk"…
          if (!names.includes('be') && !file.endsWith('settingsWords.ts')) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart());
            tables.push({
              at: `${file.slice(file.lastIndexOf('apps/') + 5)}:${line + 1}`,
              languages: new Map(
                node.properties
                  .filter(ts.isPropertyAssignment)
                  .map((property) => [nameOf(property)!, leaves(property.initializer)]),
              ),
            });
            return;
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return tables;
  });
}

function dictionary(value: unknown, path = '', found: Leaves = new Map()): Leaves {
  if (typeof value === 'string') found.set(path, value);
  else
    for (const [key, next] of Object.entries(value as object))
      dictionary(next, `${path}.${key}`, found);
  return found;
}

describe('words of the salon app in the new languages', () => {
  const polish = dictionary(DICTIONARIES.pl);
  const tables = wordTables();

  it.each(NEW)('%s: the dictionary has the keys and placeholders of the Polish one', (locale) => {
    const words = dictionary(DICTIONARIES[locale]);
    expect([...words.keys()].sort()).toEqual([...polish.keys()].sort());
    for (const [key, text] of words) {
      expect(text.trim(), key).not.toBe('');
      expect([...new Set(placeholders(text))], key).toEqual([
        ...new Set(placeholders(polish.get(key)!)),
      ]);
    }
  });

  it('every other table of words has all languages with the same keys and placeholders', () => {
    expect(tables.length).toBeGreaterThan(40);
    for (const { at, languages } of tables) {
      for (const locale of LOCALES) expect([...languages.keys()], at).toContain(locale);
      const expected = languages.get('pl')!;
      for (const locale of NEW) {
        const words = languages.get(locale)!;
        expect([...words.keys()], `${at} ${locale}`).toEqual([...expected.keys()]);
        for (const [key, text] of words)
          expect(placeholders(text), `${at} ${locale}${key}`).toEqual(
            placeholders(expected.get(key)!),
          );
      }
    }
  });

  it.each(NEW)('%s: no text is left in Polish', (locale) => {
    const own = [dictionary(DICTIONARIES[locale]), ...tables.map((t) => t.languages.get(locale)!)];
    for (const words of own)
      for (const [key, text] of words)
        // "zł" is the sign of the currency in every language.
        expect(text.replace(/zł(?!\p{L})/gu, ''), key).not.toMatch(/[łśźżćńŁŚŹŻĆŃ]/);
  });
});

describe('numbers, money and dates of the new languages', () => {
  it('chooses the form of the word for the number', () => {
    const forms = (locale: Locale, numbers: number[]) =>
      numbers.map((n) => pluralForm(locale, n)).join(' ');
    expect(forms('lt', [1, 21, 101])).toBe('one one one');
    expect(forms('lt', [2, 9, 22, 29])).toBe('few few few few');
    expect(forms('lt', [0, 10, 11, 12, 19, 20, 30, 111])).toBe(Array(8).fill('other').join(' '));
    expect(forms('fr', [0, 1, 2])).toBe('one one other');
    for (const locale of ['de', 'es', 'it', 'pt'] as const)
      expect(forms(locale, [0, 1, 2, 21])).toBe('other one other other');
  });

  it('uses that form wherever a number is written with a word', () => {
    expect([1, 3, 10, 21].map((n) => visitCount(n, 'lt'))).toEqual([
      '1 vizitas',
      '3 vizitai',
      '10 vizitų',
      '21 vizitas',
    ]);
    expect([1, 3, 10].map((n) => holdLabel('lt', n))).toEqual(['1 diena', '3 dienos', '10 dienų']);
    expect([1, 3, 10].map((n) => countText(n, 'day', 'lt'))).toEqual([
      '1 dieną',
      '3 dienas',
      '10 dienų',
    ]);
    expect([1, 3, 10].map((n) => reportCount('lt', 'paid', n))).toEqual([
      '1 apmokėtas vizitas',
      '3 apmokėti vizitai',
      '10 apmokėtų vizitų',
    ]);
    expect([1, 3, 10].map((n) => plain(counted(n, 'productForms', 'lt')))).toEqual([
      '1 prekė',
      '3 prekės',
      '10 prekių',
    ]);
    expect([0, 1, 2].map((n) => visitCount(n, 'es'))).toEqual(['0 citas', '1 cita', '2 citas']);
    expect([1, 2].map((n) => holdLabel('de', n))).toEqual(['1 Tag', '2 Tage']);
    expect([0, 1, 2].map((n) => holdLabel('fr', n))).toEqual(['0 jour', '1 jour', '2 jours']);
  });

  it('writes euro as the country does and zloty as "zł" in every language', () => {
    const euro: Record<string, string> = {
      lt: '1 234,50 €',
      de: '1.234,50 €',
      fr: '1 234,50 €',
      es: '1234,50 €',
      it: '1234,50 €',
      pt: '1234,50 €',
    };
    for (const locale of NEW) {
      expect(plain(formatPrice(123450, 'EUR', locale)), locale).toBe(euro[locale]);
      expect(plain(shortPrice(1200, 'EUR', locale)), locale).toBe('12 €');
      expect(plain(formatPrice(4500, 'PLN', locale)), locale).toBe('45,00 zł');
      expect(priceLocale('EUR', locale)).toBe(locale);
      expect(priceLocale('PLN', locale)).toBe('pl');
    }
  });

  it('names the day in the language of the app', () => {
    expect(NEW.map((locale) => INTL_LOCALE[locale])).toEqual([
      'lt-LT',
      'de-DE',
      'fr-FR',
      'es-ES',
      'it-IT',
      'pt-PT',
    ]);
    expect(NEW.map((locale) => plain(dayTitle('2026-11-03', locale)).toLowerCase())).toEqual([
      'lapkričio 3 d., antradienis',
      'dienstag, 3. november',
      'mardi 3 novembre',
      'martes, 3 de noviembre',
      'martedì 3 novembre',
      'terça-feira, 3 de novembro',
    ]);
  });
});

describe('the language of the app', () => {
  it('keeps Portuguese weekdays short enough for the week', () => {
    const week = [1, 2, 3, 4, 5, 6, 7].map((day) => weekdayName(day, 'pt', 'short'));
    expect(week).toEqual(['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom']);
    expect(weekdayName(1, 'pt')).toBe('segunda-feira');
  });

  it('opens in the new language of the phone before anyone chose one', () => {
    expect(['lt-LT', 'de-AT', 'fr', 'es-419', 'it_IT', 'pt-BR'].map(firstLocale)).toEqual(NEW);
    expect(['sv-SE', 'el-CY', 'cs-CZ', 'hu'].map(firstLocale)).toEqual(['sv', 'el', 'cs', 'hu']);
  });

  it.each(['pl-PL', 'uk-UA', 'ru-RU', 'en-US', 'ja-JP', ''])(
    'keeps Polish on a %s phone',
    (phone) => expect(firstLocale(phone)).toBe('pl'),
  );

  it('names each language in itself', () => {
    expect(NEW.map((locale) => LANGUAGE_NAMES[locale])).toEqual([
      'Lietuvių',
      'Deutsch',
      'Français',
      'Español',
      'Italiano',
      'Português',
    ]);
  });
});
