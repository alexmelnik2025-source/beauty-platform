import { describe, expect, it } from 'vitest';
import type { Locale } from '../src/api';
import { dateFormatter } from '../src/dateFormatter';
import { calendarLoadWords } from '../src/locales/calendarLoadWords';
import { preferenceWords } from '../src/locales/preferenceWords';
import { allProfileSteps } from '../src/locales/salonProfileSteps';
import { disabledServiceLabel } from '../src/locales/serviceStatus';

const languages = [
  'de',
  'en',
  'es',
  'fr',
  'it',
  'lt',
  'pl',
  'pt',
  'ru',
  'uk',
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

describe('salon dictionaries', () => {
  it.each([
    ['preferences', preferenceWords],
    ['calendar load', calendarLoadWords],
    ['profile steps', allProfileSteps],
    ['service status', disabledServiceLabel],
  ] as const)('%s covers exactly the salon languages without a default entry', (_, words) => {
    expect(Object.keys(words).sort()).toEqual([...languages].sort());
    for (const key of ['', 'zz', 'missing']) {
      expect(Reflect.get(words, key)).toBeUndefined();
    }
  });

  it.each<[Locale, string, string, string, string, string]>([
    ['en', 'Language not saved.', 'Filter not saved.', 'Occupancy', 'Back to today', 'All steps'],
    [
      'pl',
      'Nie zapisano języka.',
      'Nie zapisano filtra.',
      'Obłożenie',
      'Wróć do dzisiaj',
      'Wszystkie kroki',
    ],
    [
      'ru',
      'Язык не сохранён.',
      'Фильтр не сохранён.',
      'Занятость',
      'Вернуться к сегодня',
      'Все шаги',
    ],
    [
      'uk',
      'Мову не збережено.',
      'Фільтр не збережено.',
      'Зайнятість',
      'Повернутися до сьогодні',
      'Усі кроки',
    ],
  ])(
    'maps %s messages to the right fields',
    (locale, language, calendar, title, backToToday, steps) => {
      const warnings = preferenceWords[locale];
      expect(warnings.language.startsWith(language)).toBe(true);
      expect(warnings.calendar.startsWith(calendar)).toBe(true);
      expect(calendarLoadWords[locale]).toEqual({ title, backToToday });
      expect(allProfileSteps[locale]).toBe(steps);
      expect(warnings).not.toHaveProperty('title');
      expect(calendarLoadWords[locale]).not.toHaveProperty('language');
    },
  );
});

describe('dateFormatter', () => {
  it('replaces the last formatter on language or salon change and formats each instant', () => {
    const options = { day: 'numeric', month: 'long' } as const;
    const get = dateFormatter(options);
    const midnight = Date.parse('2026-12-31T23:00:00Z');
    for (const locale of languages) {
      const warsaw = get(locale, 'Europe/Warsaw');
      expect(get(locale, 'Europe/Warsaw')).toBe(warsaw);
      expect(warsaw.resolvedOptions().locale.split('-')[0]).toBe(locale);
      const local = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
      expect(warsaw.format(midnight - 1)).toBe(local.format(Date.UTC(2026, 11, 31)));
      expect(warsaw.format(midnight)).toBe(local.format(Date.UTC(2027, 0, 1)));
      expect(get(locale, 'UTC').format(midnight)).toBe(local.format(Date.UTC(2026, 11, 31)));
      expect(get(locale, 'Europe/Warsaw')).not.toBe(warsaw);
    }
  });

  it.each([
    ['', 'UTC'],
    ['bad_locale', 'UTC'],
    ['pl', ''],
    ['pl', 'Unknown/Salon'],
  ])(
    'rejects invalid locale "%s" or zone "%s" without losing the cached formatter',
    (locale, zone) => {
      const get = dateFormatter({ year: 'numeric' });
      const valid = get('pl', 'UTC');
      expect(() => get(locale, zone)).toThrow(RangeError);
      expect(get('pl', 'UTC')).toBe(valid);
    },
  );

  it('accepts a well-formed unsupported language and keeps the requested zone', () => {
    const format = dateFormatter({ year: 'numeric' })('zz', 'Europe/Warsaw');
    expect(format.resolvedOptions().timeZone).toBe('Europe/Warsaw');
    expect(() => format.format(NaN)).toThrow(RangeError);
  });
});
