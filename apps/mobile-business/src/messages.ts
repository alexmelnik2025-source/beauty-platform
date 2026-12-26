import type { Location } from './api';

/**
 * "Wiadomości do klientów" in the business app (task 208; in the cabinet — "Ustawienia", tasks
 * 22, 164, 165c): the reminder e-mail before a visit, how long a freed time waits for the first
 * person on the waiting list, and "Pora na kolejną wizytę" with its own words. No React Native
 * here — tested in Vitest (test/messages.test.ts). The server checks the same limits again.
 */

/** Hours before the visit the reminder goes (0 = none) — the server allows only these. */
export const REMINDER_HOURS = [0, 2, 3, 6, 12, 24, 48] as const;
/** Minutes a freed time is held for the first person on the waiting list (0 = everyone at once). */
export const HOLD_MINUTES = [0, 10, 15, 30, 60] as const;
/** Owner 26.12.2026: the birthday gift goes 7 days before the birthday or on it (0). */
export const BIRTHDAY_SEND_DAYS = [7, 0] as const;

export interface MessagesForm {
  reminderDaysOn: boolean;
  reminderDaysBefore: string;
  birthdayEnabled: boolean;
  birthdayDiscountPercent: string;
  birthdayValidityDays: string;
  /** Set once the person chose in the sheet; until then `birthdaySendDays(location)`. */
  birthdaySendDaysBefore?: number;
  winbackEnabled: boolean;
  winbackDays: string;
  winbackText: string;
  reminderHoursBefore: number;
  waitlistHoldMinutes: number;
  rebookOn: boolean;
  /** Typed by the person: 7–365. */
  rebookDays: string;
  rebookText: string;
}

export interface MessagesChanges {
  reminderDaysBefore?: number;
  birthdayEnabled?: boolean;
  birthdayDiscountPercent?: number;
  birthdayValidityDays?: number;
  birthdaySendDaysBefore?: number;
  winbackEnabled?: boolean;
  winbackDays?: number;
  winbackText?: string | null;
  reminderHoursBefore?: number;
  waitlistHoldMinutes?: number;
  rebookReminderDays?: number;
  rebookReminderText?: string | null;
}

export type NotificationKind = 'days' | 'hours' | 'rebook' | 'birthday' | 'winback';
export type MessagesProblem = keyof Omit<MessagesForm, 'reminderDaysOn' | 'rebookOn'>;
export function problemForPath(path: string): MessagesProblem | undefined {
  switch (path) {
    case 'rebookReminderDays':
      return 'rebookDays';
    case 'rebookReminderText':
      return 'rebookText';
    case 'reminderDaysBefore':
    case 'reminderHoursBefore':
    case 'birthdayEnabled':
    case 'birthdayDiscountPercent':
    case 'birthdayValidityDays':
    case 'birthdaySendDaysBefore':
    case 'winbackEnabled':
    case 'winbackDays':
    case 'winbackText':
    case 'waitlistHoldMinutes':
      return path;
  }
}

/**
 * When the birthday gift goes, as the sheet shows it. Never chosen (null): a salon that already
 * sends the gift keeps "on the birthday"; one that switches it on for the first time is offered
 * "7 days before".
 */
export function birthdaySendDays(location: Location): number {
  return location.birthdaySendDaysBefore ?? (location.birthdayEnabled ? 0 : 7);
}

/** What the form starts with: the salon as the server has it. */
export function messagesForm(location: Location): MessagesForm {
  return {
    reminderDaysOn: (location.reminderDaysBefore ?? 3) > 0,
    reminderDaysBefore: String(location.reminderDaysBefore || 3),
    birthdayEnabled: location.birthdayEnabled ?? false,
    birthdayDiscountPercent: String(location.birthdayDiscountPercent ?? 10),
    birthdayValidityDays: String(location.birthdayValidityDays ?? 30),
    winbackEnabled: location.winbackEnabled ?? false,
    winbackDays: String(location.winbackDays ?? 60),
    winbackText: location.winbackText ?? '',
    reminderHoursBefore: location.reminderHoursBefore,
    waitlistHoldMinutes: location.waitlistHoldMinutes,
    rebookOn: location.rebookReminderDays > 0,
    rebookDays: location.rebookReminderDays > 0 ? String(location.rebookReminderDays) : '',
    rebookText: location.rebookReminderText ?? '',
  };
}

/**
 * Only what changed. "Pora na kolejną wizytę" switched off sends 0 days (the words stay for
 * later); switched on it needs 7–365 days. An empty text means the platform's own words.
 */
export function messagesChanges(
  location: Location,
  form: MessagesForm,
): { changes: MessagesChanges } | { problem: MessagesProblem } {
  let days = 0;
  if (form.rebookOn) {
    const typed = form.rebookDays.trim();
    days = Number(typed);
    if (!/^\d+$/.test(typed) || days < 7 || days > 365) return { problem: 'rebookDays' };
  }

  const changes: MessagesChanges = {};
  const saved = messagesForm(location);
  for (const [field, enabled, min, max] of [
    ['reminderDaysBefore', form.reminderDaysOn, 0, 30],
    ['birthdayDiscountPercent', form.birthdayEnabled, 1, 100],
    ['birthdayValidityDays', form.birthdayEnabled, 1, 365],
    ['winbackDays', form.winbackEnabled, 1, 365],
  ] as const) {
    if (!enabled) continue;
    const value = Number(form[field]);
    if (!/^\d+$/.test(form[field].trim()) || value < min || value > max) return { problem: field };
    const previous =
      field === 'reminderDaysBefore' ? (location.reminderDaysBefore ?? 3) : Number(saved[field]);
    if (value !== previous) changes[field] = value;
  }
  if (!form.reminderDaysOn && saved.reminderDaysOn) changes.reminderDaysBefore = 0;
  for (const key of ['birthdayEnabled', 'winbackEnabled'] as const) {
    if (form[key] !== saved[key]) changes[key] = form[key];
  }
  // Sent when the person changed it, and always with switching the gift on: the server must not
  // be left with "never chosen" (= on the birthday) while the sheet showed "7 days before".
  const shown = birthdaySendDays(location);
  const send = form.birthdaySendDaysBefore ?? shown;
  if (
    form.birthdayEnabled &&
    send !== (location.birthdaySendDaysBefore ?? null) &&
    (send !== shown || !saved.birthdayEnabled)
  ) {
    if (!(BIRTHDAY_SEND_DAYS as readonly number[]).includes(send))
      return { problem: 'birthdaySendDaysBefore' };
    changes.birthdaySendDaysBefore = send;
  }
  if (form.winbackEnabled) {
    const text = form.winbackText.trim();
    if (text.length > 500) return { problem: 'winbackText' };
    if (text !== saved.winbackText) changes.winbackText = text || null;
  }
  if (form.reminderHoursBefore !== location.reminderHoursBefore) {
    changes.reminderHoursBefore = form.reminderHoursBefore;
  }
  if (form.waitlistHoldMinutes !== location.waitlistHoldMinutes) {
    changes.waitlistHoldMinutes = form.waitlistHoldMinutes;
  }
  if (days !== (location.rebookReminderDays ?? 0)) changes.rebookReminderDays = days;
  if (form.rebookText !== (location.rebookReminderText ?? '')) {
    const text = form.rebookText.trim();
    // When reminders are switched off the editor is hidden. Keep the saved template
    // if its unfinished replacement is too long to send.
    if (text.length > 500) return form.rebookOn ? { problem: 'rebookText' } : { changes };
    if ((text || null) !== (location.rebookReminderText ?? null))
      changes.rebookReminderText = text || null;
  }
  return { changes };
}

/** Version and unrelated settings may have changed since this write. */
export function submittedFieldsMatch<T extends object>(saved: T, patch: Partial<T>): boolean {
  return (Object.keys(patch) as (keyof T)[]).every(
    (key) => (saved[key] ?? null) === (patch[key] ?? null),
  );
}

const DAY_MS = 86_400_000;

/**
 * The example under the birthday message (owner 26.12.2026): a client born on 10 January — the
 * day the code comes and the last day it works. The validity counts from the birthday (which is
 * its first day), also when the code comes a week earlier. Dates are UTC midnights of a year
 * without 29 February; show the day and month only.
 */
export function birthdayExampleDates(
  form: Pick<MessagesForm, 'birthdayValidityDays'>,
  sendDaysBefore: number,
): {
  birthday: Date;
  sent: Date;
  validThrough: Date;
} | null {
  const days = Number(form.birthdayValidityDays);
  if (!/^\d+$/.test(form.birthdayValidityDays.trim()) || days < 1 || days > 365) return null;
  const birthday = Date.UTC(2027, 0, 10);
  return {
    birthday: new Date(birthday),
    sent: new Date(birthday - sendDaysBefore * DAY_MS),
    validThrough: new Date(birthday + (days - 1) * DAY_MS),
  };
}
