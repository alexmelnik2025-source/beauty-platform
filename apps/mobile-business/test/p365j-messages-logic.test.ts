import { expect, it } from 'vitest';
import type { Location } from '../src/api';
import {
  BIRTHDAY_SEND_DAYS,
  HOLD_MINUTES,
  REMINDER_HOURS,
  birthdayExampleDates,
  messagesChanges,
  messagesForm,
  problemForPath,
  submittedFieldsMatch,
} from '../src/messages';

it('requires no confirmation fields for an empty list of changes', () => {
  expect(submittedFieldsMatch({ version: 8 }, {})).toBe(true);
});

it('ignores unknown message paths without confusing them with editable fields', () => {
  expect(problemForPath('pushReminderText')).toBeUndefined();
  expect(problemForPath('rebookReminderText.extra')).toBeUndefined();
  expect(problemForPath('rebookReminderText')).toBe('rebookText');
});

it('blocks a very long winback draft only while the message is enabled', () => {
  const saved = {
    winbackEnabled: true,
    winbackText: 'Welcome back',
    reminderHoursBefore: 24,
  } as Location;
  const draft = {
    ...messagesForm(saved),
    reminderHoursBefore: 12,
    winbackText: 'Welcome back!\n'.repeat(5000),
  };
  expect(messagesChanges(saved, draft)).toEqual({ problem: 'winbackText' });
  expect(messagesChanges(saved, { ...draft, winbackEnabled: false })).toEqual({
    changes: { winbackEnabled: false, reminderHoursBefore: 12 },
  });
});

it('requires the selected send day even when the reply confirms gift activation', () => {
  const saved = { birthdayEnabled: false, birthdaySendDaysBefore: null } as Location;
  const result = messagesChanges(saved, {
    ...messagesForm(saved),
    birthdayEnabled: true,
    birthdaySendDaysBefore: 0,
  });
  if ('problem' in result) throw new Error(result.problem);
  const partial = { version: 8, birthdayEnabled: true } as Location;
  expect(submittedFieldsMatch(partial, result.changes)).toBe(false);
  expect(submittedFieldsMatch({ ...partial, birthdaySendDaysBefore: 0 }, result.changes)).toBe(
    true,
  );
});

it('lists reminder and hold intervals from shortest to longest', () => {
  expect(REMINDER_HOURS).toEqual([0, 2, 3, 6, 12, 24, 48]);
  expect(HOLD_MINUTES).toEqual([0, 10, 15, 30, 60]);
});

it('lists birthday messages in chronological send order with the same validity window', () => {
  const examples = BIRTHDAY_SEND_DAYS.map((days) =>
    birthdayExampleDates({ birthdayValidityDays: '30' }, days)!,
  );
  expect(examples.map(({ sent }) => sent.toISOString().slice(0, 10))).toEqual([
    '2027-01-03',
    '2027-01-10',
  ]);
  expect(examples.map(({ validThrough }) => validThrough.toISOString().slice(0, 10))).toEqual([
    '2027-02-08',
    '2027-02-08',
  ]);
});
