import { expect, it } from 'vitest';
import type { Location } from '../src/api';
import { messagesChanges, messagesForm, submittedFieldsMatch } from '../src/messages';

it('does not send defaults for omitted settings on an unchanged form', () => {
  const partial = { reminderHoursBefore: 0, waitlistHoldMinutes: 0 } as Location;
  expect(messagesChanges(partial, messagesForm(partial))).toEqual({ changes: {} });
});

it.each(['rebookReminderText', 'winbackText'] as const)(
  'requires confirmation of a cleared %s after retry',
  (key) => {
    const settings: Partial<Location> = {
      rebookReminderDays: 30,
      winbackEnabled: true,
      [key]: 'Old',
    };
    const saved = settings as Location;
    const form = { ...messagesForm(saved), rebookText: ' ', winbackText: ' ' };
    const patch = { [key]: null };
    expect(messagesChanges(saved, form)).toEqual({ changes: patch });
    expect(submittedFieldsMatch(saved, patch)).toBe(false);
    expect(submittedFieldsMatch({ version: 2 } as Location, patch)).toBe(false);
    const confirmed = { ...saved, [key]: null };
    expect(submittedFieldsMatch(confirmed, patch)).toBe(true);
    expect(messagesChanges(confirmed, form)).toEqual({ changes: {} });
  },
);
