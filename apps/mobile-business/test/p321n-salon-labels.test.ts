import { describe, expect, it } from 'vitest';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { bookingLinkLabels, shareFeedback } from '../src/screens/bookingLinkLabels';
import { statementLabels } from '../src/screens/myStatementLabels';
import { newSalonLabels } from '../src/screens/newSalonLabels';
import { reportCount, reportLabels } from '../src/screens/reportLabels';

const slavicCounts = [
  [1, 21],
  [2, 22],
  [0, 5, 11, 12, 13, 14],
];
const countsByForm = {
  pl: [[1], [2, 22], [0, 5, 11, 12, 13, 14, 21]],
  en: [[1], [0, 2, 5, 11, 12, 13, 14, 21, 22]],
  uk: slavicCounts,
  ru: slavicCounts,
  lt: [
    [1, 21],
    [2, 5, 22],
    [0, 11, 12, 13, 14],
  ],
  de: [[1], [0, 2, 5, 11, 12, 13, 14, 21, 22]],
  fr: [
    [0, 1],
    [2, 5, 11, 12, 13, 14, 21, 22],
  ],
  es: [[1], [0, 2, 5, 11, 12, 13, 14, 21, 22]],
  it: [[1], [0, 2, 5, 11, 12, 13, 14, 21, 22]],
  pt: [[1], [0, 2, 5, 11, 12, 13, 14, 21, 22]],
};
const expectedForms = {
  pl: {
    staff: ['osoba', 'osoby', 'osób'],
    paid: ['opłacona wizyta', 'opłacone wizyty', 'opłaconych wizyt'],
    visits: ['wizyta', 'wizyty', 'wizyt'],
  },
  en: {
    staff: ['specialist', 'specialists'],
    paid: ['paid visit', 'paid visits'],
    visits: ['visit', 'visits'],
  },
  uk: {
    staff: ['майстер', 'майстри', 'майстрів'],
    paid: ['оплачений візит', 'оплачені візити', 'оплачених візитів'],
    visits: ['візит', 'візити', 'візитів'],
  },
  ru: {
    staff: ['мастер', 'мастера', 'мастеров'],
    paid: ['оплаченный визит', 'оплаченных визита', 'оплаченных визитов'],
    visits: ['визит', 'визита', 'визитов'],
  },
  lt: {
    staff: ['specialistas', 'specialistai', 'specialistų'],
    paid: ['apmokėtas vizitas', 'apmokėti vizitai', 'apmokėtų vizitų'],
    visits: ['vizitas', 'vizitai', 'vizitų'],
  },
  de: {
    staff: ['Fachkraft', 'Fachkräfte'],
    paid: ['bezahlter Termin', 'bezahlte Termine'],
    visits: ['Termin', 'Termine'],
  },
  fr: {
    staff: ['spécialiste', 'spécialistes'],
    paid: ['rendez-vous réglé', 'rendez-vous réglés'],
    visits: ['rendez-vous', 'rendez-vous'],
  },
  es: {
    staff: ['especialista', 'especialistas'],
    paid: ['cita pagada', 'citas pagadas'],
    visits: ['cita', 'citas'],
  },
  it: {
    staff: ['specialista', 'specialisti'],
    paid: ['appuntamento pagato', 'appuntamenti pagati'],
    visits: ['appuntamento', 'appuntamenti'],
  },
  pt: {
    staff: ['especialista', 'especialistas'],
    paid: ['marcação paga', 'marcações pagas'],
    visits: ['marcação', 'marcações'],
  },
};

describe.each(Object.keys(countsByForm) as (keyof typeof countsByForm)[])(
  'salon report counts (%s)',
  (locale) => {
    it.each(['staff', 'paid', 'visits'] as const)('selects the correct %s form', (key) => {
      for (const [form, counts] of countsByForm[locale].entries()) {
        for (const count of counts) {
          expect(reportCount(locale, key, count)).toBe(
            count + ' ' + expectedForms[locale][key][form],
          );
        }
      }
    });
  },
);

describe.each(LOCALES)('salon labels (%s)', (locale) => {
  const t = DICTIONARIES[locale];
  const { labels, ...link } = t.bookingLink;
  const { labels: referenceLabels, ...referenceLink } = DICTIONARIES.pl.bookingLink;

  it.each([
    ['report', reportLabels[locale], reportLabels.pl],
    ['statement', statementLabels[locale], statementLabels.pl],
    ['new salon', newSalonLabels[locale], newSalonLabels.pl],
    ['booking link', link, referenceLink],
    ['sharing', bookingLinkLabels(t), referenceLabels],
  ] as const)('has matching keys and nonempty translations for %s', (_, words, reference) => {
    expect(Object.keys(words).sort()).toEqual(Object.keys(reference).sort());
    for (const [key, value] of Object.entries(words)) {
      for (const text of [value].flat()) expect(text, key).toMatch(/\S/);
    }
  });

  it.each(['commissionPercent', 'productCommission'] as const)(
    'renders %s with one percentage',
    (key) => {
      const text = fill(statementLabels[locale][key], { percent: '12.5' });
      expect(text).toMatch(/^[^{}%]+\(12\.5\s?%\)$/);
    },
  );

  it('fills salon and specialist details without changing the booking URL', () => {
    const name = 'Zoë';
    const salon = 'A & B';
    const url = 'https://example.org/book?a=1&b=2';
    for (const [template, values] of [
      [link.message, { name: salon, url }],
      [link.staffQrAlt, { name }],
      [link.staffQrMessage, { name, salon, url }],
    ] as const) {
      const result = fill(template, values);
      expect(result).not.toMatch(/[{}]/);
      for (const value of Object.values(values)) expect(result.split(value)).toHaveLength(2);
    }
  });

  it('distinguishes sharing, cancellation and copying a link or embed code', () => {
    expect(bookingLinkLabels(t)).toEqual(labels);
    for (const result of ['shared', 'cancelled'] as const) {
      expect(shareFeedback(t, result, link.copied, link.failed)).toBe(labels[result]);
    }
    for (const copied of [link.copied, link.codeCopied]) {
      expect(shareFeedback(t, 'copied', copied, link.failed)).toBe(copied);
    }
    expect(shareFeedback(t, 'failed', link.copied, link.failed)).toBe(link.failed);
    expect(shareFeedback(t, 'failed', link.codeCopied, link.failed)).toBe(
      link.embedCopy + ' — ' + t.error.generic,
    );
  });
});
