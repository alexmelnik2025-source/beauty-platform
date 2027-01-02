import { expect, it } from 'vitest';
import type { Locale } from '../src/api';
import { appLocale, fill, LOCALES } from '../src/i18n';
import { dayCount } from '../src/locales/dayCount';
import { visitCopy } from '../src/locales/visitCopy';
import { pluralForm, type PluralForm } from '../src/plural';

const counts = [0, 1, 2, 5, 11, 21, 22, 111] as const;
const simple = ['other', 'one', 'other', 'other', 'other', 'other', 'other', 'other'] as const;
const eastern = ['many', 'one', 'few', 'many', 'many', 'one', 'few', 'many'] as const;
const czech = ['other', 'one', 'few', 'other', 'other', 'other', 'other', 'other'] as const;
const forms = {
  pl: ['many', 'one', 'few', 'many', 'many', 'many', 'few', 'many'],
  uk: eastern,
  ru: eastern,
  en: simple,
  tr: simple,
  sq: simple,
  lt: ['other', 'one', 'few', 'few', 'other', 'one', 'few', 'other'],
  de: simple,
  fr: ['one', 'one', 'other', 'other', 'other', 'other', 'other', 'other'],
  es: simple,
  it: simple,
  pt: simple,
  lv: ['other', 'one', 'other', 'other', 'other', 'one', 'other', 'other'],
  et: simple,
  cs: czech,
  sk: czech,
  nl: simple,
  ro: ['few', 'one', 'few', 'few', 'few', 'other', 'other', 'few'],
  bg: simple,
  hr: ['other', 'one', 'few', 'other', 'other', 'one', 'few', 'other'],
  sl: ['other', 'one', 'few', 'other', 'other', 'other', 'other', 'other'],
  da: simple,
  sv: simple,
  fi: simple,
  el: simple,
  hu: simple,
} satisfies Record<Locale, readonly PluralForm[]>;

const unknown = 'zz' as Locale;

it.each([...LOCALES, unknown])('selects plural categories and day units for %s', (locale) => {
  const message = dayCount(locale, '{days} / {limit}', {
    one: 'ONE',
    few: 'FEW',
    other: 'OTHER',
  });
  expect(message.locale).toBe(locale);
  const expected = forms[locale] ?? simple;
  counts.forEach((count, index) => {
    const form = expected[index];
    expect(pluralForm(locale, count), String(count)).toBe(form);
    const unit = form === 'one' ? 'ONE' : form === 'few' ? 'FEW' : 'OTHER';
    expect(fill(message, { days: String(count), limit: '120' })).toBe(`${count} ${unit} / 120`);
  });
});

it.each(LOCALES)('keeps visit tabs and action feedback distinct in %s', (locale) => {
  const { pastTab, ordersTab, calendarOpened, directionsOpened, openLinkError } = visitCopy[locale];
  const labels = [pastTab, ordersTab, calendarOpened, directionsOpened, openLinkError];
  expect(new Set(labels.map((label) => label.trim())).size).toBe(5);
  for (const label of labels) expect(label.trim()).not.toBe('');
});

it('uses Polish visit copy only after resolving an unknown profile language', () => {
  expect(visitCopy[unknown]).toBeUndefined();
  expect(visitCopy[appLocale(unknown)]).toBe(visitCopy.pl);
});
