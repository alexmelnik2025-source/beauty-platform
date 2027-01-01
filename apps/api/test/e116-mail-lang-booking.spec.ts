import { afterEach, expect, it, vi } from 'vitest';
import { formatWhen, renderAppointmentEmail } from '../src/booking/booking-templates';
import { marketingEmail } from '../src/booking/marketing-templates';
import { notificationPreview } from '../src/booking/notification-preview';

const salon = {
  name: 'Студия <А & "Б">',
  addressLine: 'Puławska 1',
  postalCode: '02-515',
  state: null,
  city: 'Warszawa',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  defaultLocale: 'ru',
} as const;

afterEach(() => vi.restoreAllMocks());

const examples = [
  [
    'pl',
    'stycznia',
    'Pomada',
    'Wizyta potwierdzona',
    'Powód',
    'Dawno Cię nie było',
    'Wszystkiego najlepszego!',
  ],
  [
    'uk',
    'січня',
    'Помада',
    'Візит підтверджено',
    'Причина',
    'Давно не бачились',
    'З днем народження!',
  ],
  [
    'ru',
    'января',
    'Помада',
    'Запись подтверждена',
    'Причина',
    'Давно не виделись',
    'С днём рождения!',
  ],
  ['en', 'January', 'Pomade', 'Appointment confirmed', 'Reason', 'We miss you', 'Happy birthday!'],
  [
    'tr',
    'Ocak',
    'Pomad',
    'Randevunuz onaylandı',
    'Neden',
    'Sizi özledik',
    'Doğum gününüz kutlu olsun!',
  ],
  [
    'sq',
    'janar',
    'Pomadë',
    'Takimi u konfirmua',
    'Arsyeja',
    'Ka kohë që nuk jemi parë',
    'Gëzuar ditëlindjen!',
  ],
] as const;

for (const [locale, month, product, confirmation, reasonLabel, missed, greeting] of examples) {
  const location = { ...salon, defaultLocale: locale };
  it(`${locale}: birthday mail and preview use the inclusive salon date in the reader's language`, () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-31T23:30:00Z'));
    for (const days of [1, 2, 5]) {
      const message = marketingEmail(
        locale,
        salon.name,
        'https://example.com',
        'https://example.com',
        {
          code: 'DEMO-2026',
          percent: 10,
          validThrough: `2027-01-0${days}`,
          timeZone: 'Europe/Warsaw',
        },
      );
      expect(message.subject).toContain(greeting);
      expect(message.text).toContain(`${days} ${month} 2027`);
      expect(
        notificationPreview({ ...location, birthdayValidityDays: days }, { kind: 'birthday' }),
      ).toEqual(message);
    }
  });
  it(`${locale}: both reminder previews localize the sample product`, () => {
    for (const kind of ['days', 'hours'] as const) {
      expect(notificationPreview(location, { kind }).text).toContain(product + ' × 2');
    }
  });
  it(`${locale}: booking, move, cancellation and winback keep the salon's details`, () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-25T23:30:00Z'));
    const booking = notificationPreview(location, { kind: 'client_confirmation' });
    expect(booking.subject).toBe(confirmation + ' — ' + salon.name);
    expect(booking.text).toContain(locale === 'sq' ? '12:30' : '00:30');
    expect(booking.text).toContain(month);
    const move = notificationPreview(location, { kind: 'client_rescheduled' });
    expect(move.text).toContain(locale === 'sq' ? '11:30' : '23:30');
    expect(move.text).toContain(locale === 'sq' ? '12:30' : '00:30');
    const reason = 'Перенос по просьбе клиента '.repeat(12).trim();
    const serviceName = 'Я'.repeat(120);
    const staffName = 'Alex <A & "B">';
    const cancelled = renderAppointmentEmail('client_cancelled', locale, {
      salonName: salon.name,
      staffName,
      serviceName,
      reason,
      address: salon.addressLine,
      price: '80 PLN',
      customerName: '',
      customerPhone: '',
      when: formatWhen(new Date(), salon.timezone, locale),
    });
    for (const part of [staffName, serviceName, salon.name, reasonLabel + ': ' + reason])
      expect(cancelled.text).toContain(part);
    const winback = notificationPreview(location, { kind: 'winback' });
    expect(winback.subject).toBe(salon.name + ': ' + missed);
    if (locale === 'sq' || locale === 'tr')
      for (const mail of [booking, move, cancelled, winback])
        expect(mail.subject + ' ' + mail.text).not.toMatch(
          /appointment|Book online|Unsubscribe|Add to calendar|Get directions/i,
        );
  });
}

it('rebook preview uses the saved message unless the salon edits or clears it', () => {
  const location = { ...salon, rebookReminderText: 'Приходите снова!' };
  expect(notificationPreview(location, { kind: 'rebook' }).text).toContain(
    location.rebookReminderText,
  );
  expect(
    notificationPreview(location, { kind: 'rebook', salonText: 'Новый текст' }).text,
  ).toContain('Новый текст');
  expect(notificationPreview(location, { kind: 'rebook', salonText: '' }).text).toContain(
    'Ваш последний визит',
  );
});

it('rebook preview reflects the configured interval', () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-15T12:00:00Z'));
  expect(
    notificationPreview({ ...salon, rebookReminderDays: 7 }, { kind: 'rebook' }).text,
  ).toContain('8 января');
});
