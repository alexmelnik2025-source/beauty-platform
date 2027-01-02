import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { LOCALES } from '../src/i18n';

/** What iOS asks before it opens the camera, the photos or the location, in the phone's language. */
const ROOT = join(__dirname, '..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));

it('asks for every permission in every language of the app', () => {
  const files = read('app.json').expo.locales as Record<string, string>;
  expect(Object.keys(files).sort()).toEqual([...LOCALES].sort());
  expect(readdirSync(join(ROOT, 'permissions'))).toHaveLength(LOCALES.length);
  const keys = Object.keys(read(files.pl!).ios);
  const seen = new Set<string>();
  for (const locale of LOCALES) {
    const texts = read(files[locale]!).ios as Record<string, string>;
    expect(Object.keys(texts)).toEqual(keys);
    for (const text of Object.values(texts)) {
      expect(text, locale).toMatch(/^\S.{15,}\.$/u);
      seen.add(text);
    }
  }
  expect(seen.size).toBe(LOCALES.length * keys.length);
});
