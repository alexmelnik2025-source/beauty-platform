import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  confirmSchema,
  listAppointmentsSchema,
  listCustomersSchema,
  listMyClientsSchema,
} from '../src/booking/booking.schemas';
import { acceptedWishes, visitWishesInputSchema } from '../src/booking/visit-wishes';
import { AppException } from '../src/common/app-exception';
import { ZodValidationPipe } from '../src/common/zod-validation.pipe';

function invalidFields(schema: z.ZodType, input: unknown) {
  try {
    new ZodValidationPipe(schema).transform(input);
  } catch (error) {
    if (!(error instanceof AppException)) throw error;
    expect(error.getStatus()).toBe(400);
    expect(error.code).toBe('VALIDATION_ERROR');
    return error.details?.map((detail) => detail.path);
  }
  throw new Error('Expected validation to fail');
}

describe('visit wishes at confirmation', () => {
  const drink = {
    id: 'a76cde90-031a-4938-a311-0040060bace1',
    name: 'Latte',
    legacy: null,
    photo: null,
  };
  const salon = { askDrink: true, askMood: true, askNote: true, drinks: [], drinkMenu: [drink] };
  const confirmation = { holdToken: 'a'.repeat(32), code: '123456' };

  it('keeps the selected menu item when the client sends its UUID in upper case', () => {
    const wishes = { drinkId: drink.id.toUpperCase(), mood: 'quiet', note: '  <b>☕</b> 🙂  ' };
    const input = confirmSchema.parse({ ...confirmation, wishes });
    expect(acceptedWishes(salon, input.wishes)).toEqual({
      wishDrinkId: drink.id,
      wishDrinkName: drink.name,
      wishDrink: null,
      wishMood: 'quiet',
      wishNote: '<b>☕</b> 🙂',
    });
  });

  it('ignores a removed or foreign menu item even with a legacy choice', () => {
    const current = {
      ...drink,
      id: '00e40555-c351-4eba-9376-16a97f822240',
      legacy: 'tea' as const,
    };
    const wishes = visitWishesInputSchema.parse({ drinkId: drink.id, drink: 'tea', note: ' ' });
    expect(acceptedWishes({ ...salon, drinkMenu: [current], drinks: ['tea'] }, wishes)).toEqual({
      wishNote: null,
    });
  });

  it.each([
    ['note', 'x'.repeat(2000)],
    ['note', 42],
    ['mood', ''],
    ['drink', []],
    ['drinkId', 'tea'],
  ])('reports invalid wishes.%s on the nested field', (field, value) => {
    expect(invalidFields(confirmSchema, { ...confirmation, wishes: { [field]: value } })).toEqual([
      'wishes.' + field,
    ]);
  });
});

describe('inclusive calendar dates', () => {
  it.each([
    ['2026-03-01', '2026-04-11', '2026-04-12'],
    ['2026-10-01', '2026-11-11', '2026-11-12'],
  ])('accepts 42 days from %s across a clock change, but refuses 43', (from, to, next) => {
    expect(listAppointmentsSchema.parse({ from, to })).toMatchObject({ from, to });
    expect(invalidFields(listAppointmentsSchema, { from, to: next })).toEqual(['to']);
  });

  it.each([
    ['2026-02-30', '2026-03-01', 'from'],
    ['', '2026-03-01', 'from'],
    ['2026-02-30', '2026-05-01', 'from'],
    ['2026-02-01', '2026-02-30', 'to'],
    ['2026-03-02', '2026-03-01', 'to'],
    ['9000-12-30', '9000-12-31', 'to'],
  ])('reports only the offending field for %s through %s', (from, to, field) => {
    expect(invalidFields(listAppointmentsSchema, { from, to })).toEqual([field]);
  });
});

describe('client list query parameters', () => {
  it.each([
    ['customers', listCustomersSchema],
    ['my-clients', listMyClientsSchema],
  ])('%s requires decimal pagination values', (_list, schema) => {
    expect(schema.parse({ limit: '20', offset: '0' })).toMatchObject({ limit: 20, offset: 0 });
    expect(invalidFields(schema, { offset: '' })).toEqual(['offset']);
    expect(invalidFields(schema, { limit: '0x10' })).toEqual(['limit']);
    expect(invalidFields(schema, { offset: ['3'] })).toEqual(['offset']);
  });

  it('rejects invalid day filters instead of silently changing the selected clients', () => {
    expect(
      invalidFields(listCustomersSchema, {
        inactiveDays: '2e1',
        birthdayDays: true,
        newDays: '0x10',
      }),
    ).toEqual(['inactiveDays', 'birthdayDays', 'newDays']);
  });
});
