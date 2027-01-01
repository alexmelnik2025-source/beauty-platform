import { expect, it } from 'vitest';
import { renderVisitChange } from '../src/mail/visit-change';
import { textToHtml } from '../src/mail/compose';

function visit(hour: number) {
  return {
    start: new Date(Date.UTC(2026, 9, 25, hour, 10)).toISOString(),
    end: new Date(Date.UTC(2026, 9, 25, hour, 40)).toISOString(),
    staff: 'Kasia',
    staffId: 'staff',
    service: 'Cut',
    serviceId: 'cut',
  };
}

it.each([
  'pl',
  'en',
  'uk',
  'ru',
  'tr',
  'sq',
  'lt',
  'de',
  'fr',
  'es',
  'it',
  'pt',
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
] as const)('distinguishes both occurrences of 02:10 in Warsaw (%s)', (locale) => {
  const link = `https://example.com/${locale}/m/visit`;
  const mail = renderVisitChange(locale, visit(0), visit(1), 'Europe/Warsaw', link, {
    salonName: 'Łódź',
    address: 'Rynek 1',
  });
  for (const body of [mail.text, textToHtml(mail.text, locale, mail.actions)]) {
    expect(body).toMatch(/02[:.]10.*(GMT|UTC|Гринуич) ?\+0?2.*02[:.]40.*(GMT|UTC|Гринуич) ?\+0?2/);
    expect(body).toMatch(
      /→ .*02[:.]10.*(GMT|UTC|Гринуич) ?\+0?1.*02[:.]40.*(GMT|UTC|Гринуич) ?\+0?1/,
    );
  }
  expect(new URL(mail.actions[0]!.url).searchParams.get('start')).toBe(visit(1).start);
});
