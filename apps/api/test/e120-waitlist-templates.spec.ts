import { expect, it } from 'vitest';
import { renderWaitlistOfferEmail } from '../src/waitlist/waitlist-templates';

const details = {
  timeZone: 'Europe/Warsaw',
  salonName: 'Salon',
  serviceName: 'Cut',
  staffName: null,
  date: '2026-12-28',
};

// The outbox recalculates the remaining time at delivery, even for a 30-minute hold.
it.each([
  ['pl', 'minutę', 'minuty', 'minut', 'minut', 'minut', 'minuty'],
  ['uk', 'хвилину', 'хвилини', 'хвилин', 'хвилин', 'хвилину', 'хвилини'],
  ['ru', 'минуту', 'минуты', 'минут', 'минут', 'минуту', 'минуты'],
  ['en', 'minute', 'minutes', 'minutes', 'minutes', 'minutes', 'minutes'],
  ['tr', 'dakika', 'dakika', 'dakika', 'dakika', 'dakika', 'dakika'],
  ['sq', 'minutë', 'minuta', 'minuta', 'minuta', 'minuta', 'minuta'],
  ['lt', 'minutę', 'minutes', 'minutes', 'minučių', 'minutę', 'minutes'],
  ['de', 'Minute', 'Minuten', 'Minuten', 'Minuten', 'Minuten', 'Minuten'],
  ['fr', 'minute', 'minutes', 'minutes', 'minutes', 'minutes', 'minutes'],
  ['es', 'minuto', 'minutos', 'minutos', 'minutos', 'minutos', 'minutos'],
  ['it', 'minuto', 'minuti', 'minuti', 'minuti', 'minuti', 'minuti'],
  ['pt', 'minuto', 'minutos', 'minutos', 'minutos', 'minutos', 'minutos'],
] as const)('uses the remaining minutes in a %s waitlist offer', (locale, ...forms) => {
  const link = `https://example.org/${locale}/wo/offer`;
  const values = [1, 2, 5, 12, 21, 22];
  values.forEach((minutes, i) => {
    const { text } = renderWaitlistOfferEmail(locale, details, '14:30', minutes, link);
    expect(text).toContain(link);
    expect(text).toContain('14:30');
    expect(text).toMatch(new RegExp(` ${minutes} ${forms[i]}(?=[. ])`));
  });
});
