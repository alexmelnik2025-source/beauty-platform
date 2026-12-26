import { describe, expect, it } from 'vitest';
import type { Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import {
  birthdayExampleDates,
  birthdaySendDays,
  messagesChanges,
  messagesForm,
  problemForPath,
} from '../src/messages';

/** Owner 26.12.2026: the birthday gift goes 7 days before the birthday or on it. */

const salon = (over: Partial<Location> = {}) =>
  ({
    id: 'loc-1',
    name: 'Gestalt Barbershop',
    timezone: 'Europe/Warsaw',
    reminderHoursBefore: 24,
    waitlistHoldMinutes: 0,
    rebookReminderDays: 0,
    rebookReminderText: null,
    version: 3,
    ...over,
  }) as Location;

const day = (date: Date) => date.toISOString().slice(0, 10);

describe('birthdaySendDays', () => {
  it('offers "7 days before" to a salon that never sent the gift, keeps "on the birthday" for one that does', () => {
    expect(birthdaySendDays(salon())).toBe(7);
    expect(birthdaySendDays(salon({ birthdaySendDaysBefore: null }))).toBe(7);
    expect(birthdaySendDays(salon({ birthdayEnabled: true }))).toBe(0);
    expect(birthdaySendDays(salon({ birthdayEnabled: true, birthdaySendDaysBefore: null }))).toBe(
      0,
    );
    expect(birthdaySendDays(salon({ birthdayEnabled: true, birthdaySendDaysBefore: 7 }))).toBe(7);
    expect(birthdaySendDays(salon({ birthdayEnabled: false, birthdaySendDaysBefore: 0 }))).toBe(0);
  });
});

describe('messagesChanges: when the birthday gift goes', () => {
  it('switching the gift on for the first time saves the preselected "7 days before"', () => {
    const off = salon();
    expect(messagesChanges(off, { ...messagesForm(off), birthdayEnabled: true })).toEqual({
      changes: { birthdayEnabled: true, birthdaySendDaysBefore: 7 },
    });
    expect(
      messagesChanges(off, {
        ...messagesForm(off),
        birthdayEnabled: true,
        birthdaySendDaysBefore: 0,
      }),
    ).toEqual({ changes: { birthdayEnabled: true, birthdaySendDaysBefore: 0 } });
  });

  it('switching it on again keeps what the salon chose before', () => {
    const off = salon({ birthdaySendDaysBefore: 0 });
    expect(messagesChanges(off, { ...messagesForm(off), birthdayEnabled: true })).toEqual({
      changes: { birthdayEnabled: true },
    });
  });

  it('a salon that already sends the gift changes nothing until it chooses', () => {
    for (const saved of [
      salon({ birthdayEnabled: true }),
      salon({ birthdayEnabled: true, birthdaySendDaysBefore: 0 }),
      salon({ birthdayEnabled: true, birthdaySendDaysBefore: 7 }),
    ]) {
      expect(messagesChanges(saved, messagesForm(saved))).toEqual({ changes: {} });
      // Another message saved meanwhile does not touch the birthday.
      expect(messagesChanges(saved, { ...messagesForm(saved), waitlistHoldMinutes: 15 })).toEqual({
        changes: { waitlistHoldMinutes: 15 },
      });
    }
    const onDay = salon({ birthdayEnabled: true });
    expect(messagesChanges(onDay, { ...messagesForm(onDay), birthdaySendDaysBefore: 7 })).toEqual({
      changes: { birthdaySendDaysBefore: 7 },
    });
    const before = salon({ birthdayEnabled: true, birthdaySendDaysBefore: 7 });
    expect(messagesChanges(before, { ...messagesForm(before), birthdaySendDaysBefore: 0 })).toEqual(
      { changes: { birthdaySendDaysBefore: 0 } },
    );
    expect(messagesChanges(before, { ...messagesForm(before), birthdaySendDaysBefore: 7 })).toEqual(
      { changes: {} },
    );
  });

  it('switching the gift off sends no timing; an unknown number of days is a problem of that field', () => {
    const on = salon({ birthdayEnabled: true, birthdaySendDaysBefore: 7 });
    expect(
      messagesChanges(on, {
        ...messagesForm(on),
        birthdayEnabled: false,
        birthdaySendDaysBefore: 0,
      }),
    ).toEqual({ changes: { birthdayEnabled: false } });
    expect(messagesChanges(on, { ...messagesForm(on), birthdaySendDaysBefore: 3 })).toEqual({
      problem: 'birthdaySendDaysBefore',
    });
    expect(problemForPath('birthdaySendDaysBefore')).toBe('birthdaySendDaysBefore');
  });
});

describe('birthdayExampleDates', () => {
  it('born on 10 January: the code comes a week earlier or that day; the validity counts from the birthday', () => {
    const early = birthdayExampleDates({ birthdayValidityDays: '14' }, 7)!;
    expect([day(early.birthday), day(early.sent), day(early.validThrough)]).toEqual([
      '2027-01-10',
      '2027-01-03',
      '2027-01-23',
    ]);
    const onDay = birthdayExampleDates({ birthdayValidityDays: '14' }, 0)!;
    expect([day(onDay.sent), day(onDay.validThrough)]).toEqual(['2027-01-10', '2027-01-23']);
    expect(day(birthdayExampleDates({ birthdayValidityDays: ' 1 ' }, 7)!.validThrough)).toBe(
      '2027-01-10',
    );
    expect(day(birthdayExampleDates({ birthdayValidityDays: '365' }, 7)!.validThrough)).toBe(
      '2028-01-09',
    );
  });

  it('has no example while the number of days is not valid', () => {
    for (const bad of ['', 'x', '0', '366', '1.5', '-3'])
      expect(birthdayExampleDates({ birthdayValidityDays: bad }, 7)).toBeNull();
  });
});

describe('words', () => {
  it('every language of the salon app has its own texts with the same placeholders', () => {
    const keys = [
      'birthdaySendDaysBefore',
      'birthdaySendBefore',
      'birthdaySendOnDay',
      'birthdayExampleEarly',
      'birthdayExampleNote',
      'previewMessage',
    ] as const;
    const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
    for (const key of keys) {
      const texts = (['pl', 'en', 'uk', 'ru'] as const).map((l) => DICTIONARIES[l].messages[key]);
      expect(new Set(texts).size).toBe(4);
      for (const text of texts) {
        expect(text.trim()).not.toBe('');
        expect(holes(text)).toBe(holes(texts[0]!));
      }
    }
    expect(holes(DICTIONARIES.pl.messages.birthdayExampleEarly)).toBe('{date},{days},{percent}');
    expect(holes(DICTIONARIES.pl.messages.birthdayExampleNote)).toBe('{birthday},{sent}');
  });
});
