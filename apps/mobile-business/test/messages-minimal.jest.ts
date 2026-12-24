import { expect, it, jest } from '@jest/globals';
import { DICTIONARIES, fill } from '../src/i18n';
import { messageTiming } from '../src/screens/MessagesScreen';
import type { MessagesForm } from '../src/messages';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/screens/HistoryScreen', () => ({ SalonReadCache: class {} }));

const values: MessagesForm = {
  reminderDaysOn: true,
  reminderDaysBefore: '2',
  reminderHoursBefore: 6,
  waitlistHoldMinutes: 15,
  birthdayEnabled: true,
  birthdayDiscountPercent: '20',
  birthdayValidityDays: '14',
  winbackEnabled: true,
  winbackDays: '60',
  winbackText: '',
  rebookOn: true,
  rebookDays: '28',
  rebookText: '',
};
it.each(Object.entries(DICTIONARIES))('shows each message’s own timing in %s', (_, t) => {
  for (const [kind, days] of [
    ['winback', '60'],
    ['rebook', '28'],
  ] as const) {
    expect(messageTiming(kind, values, t)).toBe(
      fill(t.messages.afterDays, { days: fill(t.clients.inactiveDays, { days }) }),
    );
  }
  expect(messageTiming('days', values, t)).toBe(
    fill(t.messages.beforeDays, { days: '2 ' + t.messages.dayForms.few }),
  );
  expect(messageTiming('birthday', values, t)).toBe(
    '20% · ' + fill(t.clients.inactiveDays, { days: '14' }),
  );
  expect(messageTiming('hours', values, t)).toBe(fill(t.messages.reminderHours, { n: '6' }));
  expect(messageTiming('hold', values, t)).toBe(fill(t.messages.holdMinutes, { n: '15' }));
  expect(messageTiming('winback', { ...values, winbackEnabled: false }, t)).toBe(
    t.messages.reminderNone,
  );
});
