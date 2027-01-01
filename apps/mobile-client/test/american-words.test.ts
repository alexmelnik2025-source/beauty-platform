import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../src/locales/en';
import { EN_US } from '../src/locales/enUS';
import { es } from '../src/locales/es';
import { ES_US } from '../src/locales/esUS';

/** American English and Spanish are variants of `en` and `es` on a phone in the USA. */

const SRC = join(__dirname, '../src/');
/** Every file with words of its own: the dictionaries' helpers, the screens' and the shop's. */
const FILES = readdirSync(SRC, { recursive: true })
  .map(String)
  .filter((f) =>
    /(ords|basketParts|marketAddress|catalogFilters|visitCopy|shippingSummary)\.ts$/.test(f),
  )
  .concat('shop.ts', 'i18n.ts');

const BRITISH =
  /cancelled|favourite|catalogue|colour|programme|voucher|basket|\btick|waiting list|put aside|\btill\b|postcode|\bflat\b|parcel|organis|centre|hairdresser/i;
const CASTILIAN =
  /introdu[zc]|\bpulse\b|añad|compr[uo]eb|comprobar|cesta|tarjetas? regalo|monedero|\bcoste\b|céntimo|caduc|ordenador|horas punta/i;

type Leaves = Record<string, string>;
function leaves(value: unknown, path = ''): Leaves {
  if (typeof value === 'string') return { [path]: value };
  if (!value || typeof value !== 'object') return {};
  return Object.assign({}, ...Object.entries(value).map(([k, v]) => leaves(v, `${path}/${k}`)));
}

/** All words of a language as the app loads them in this time zone. */
async function words(language: string, timeZone: string): Promise<Leaves> {
  vi.resetModules();
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    timeZone,
    locale: 'en',
  } as Intl.ResolvedDateTimeFormatOptions);
  const all: Leaves = {};
  for (const file of FILES) {
    const module = (await import(SRC + file)) as Record<string, unknown>;
    for (const [name, value] of Object.entries(module))
      if (value && typeof value === 'object' && 'pl' in value && language in value)
        Object.assign(all, leaves((value as Record<string, unknown>)[language], `${file}:${name}`));
  }
  return all;
}

beforeEach(() => vi.resetModules());
afterEach(() => vi.restoreAllMocks());

describe('American words', () => {
  it('change only entries that exist', () => {
    for (const [changes, base] of [
      [EN_US, en],
      [ES_US, es],
    ]) {
      const known = leaves(base);
      const changed = leaves(changes);
      expect(Object.keys(changed).length).toBeGreaterThan(20);
      for (const [key, text] of Object.entries(changed)) {
        expect(known[key], key).toBeTypeOf('string');
        expect(text, key).not.toBe(known[key]);
        // The same places for values.
        expect(text.match(/\{\w+\}/g) ?? [], key).toEqual(known[key]!.match(/\{\w+\}/g) ?? []);
      }
    }
  });

  for (const [language, foreign] of [
    ['en', BRITISH],
    ['es', CASTILIAN],
  ] as const)
    it(`leave no European form in ${language} and fit where the usual words fit`, async () => {
      const usual = await words(language, 'Europe/Warsaw');
      const american = await words(language, 'America/Chicago');
      expect(Object.keys(american)).toEqual(Object.keys(usual));
      expect(Object.values(usual).some((text) => foreign.test(text))).toBe(true);
      const left = Object.entries(american).filter(([, text]) => foreign.test(text));
      expect(left).toEqual([]);
      for (const [key, text] of Object.entries(american))
        // Labels of buttons and tabs: a phone 320 px wide has no room for more.
        if (usual[key]!.length <= 40)
          expect(text.length, `${key}: ${text}`).toBeLessThanOrEqual(usual[key]!.length + 4);
    });

  it('are not for Warsaw and London, nor for other languages in the USA', async () => {
    const warsaw = await words('en', 'Europe/Warsaw');
    expect(await words('en', 'Europe/London')).toEqual(warsaw);
    expect(warsaw['i18n.ts:DICTIONARIES/favorites/tab']).toBe('Favourites');
    expect(warsaw['i18n.ts:DICTIONARIES/visits/status/cancelled']).toBe('Cancelled');
    for (const language of ['pl', 'de', 'fr'])
      expect(await words(language, 'America/New_York')).toEqual(
        await words(language, 'Europe/Warsaw'),
      );
  });
});
