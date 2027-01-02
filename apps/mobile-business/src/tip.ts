import { decimalText } from './american';

/**
 * Task 229: the tip the client left on a visit that took place — only a note for the report
 * and "Kasa dnia", not part of the price. The field takes "15", "15,5", "15.50"; empty = none.
 */

/** 1500 → "15", 1550 → "15,50" ("15.50" in the USA), 0 → "" — for the field. */
export function tipInput(hundredths: number | null | undefined): string {
  if (hundredths == null || hundredths === 0) return '';
  const cents = hundredths % 100;
  const whole = (hundredths - cents) / 100;
  return cents === 0 ? String(whole) : decimalText(`${whole}.${String(cents).padStart(2, '0')}`);
}

/** Hundredths (an empty field = 0, no tip); null when it is not an amount the server takes. */
export function parseTip(text: string): number | null {
  const typed = text.trim();
  if (typed === '') return 0;
  // Accept a pasted thousands group (including nonbreaking spaces), but never join stray digits.
  const parts = /^(\d{1,6}|\d{1,3}[ \u00a0\u202f]\d{3})(?:[.,](\d{1,2}))?$/.exec(typed);
  if (!parts) return null;
  const whole = parts[1]!.replace(/\s/, '');
  const value = Number(whole) * 100 + Number((parts[2] ?? '').padEnd(2, '0'));
  return value <= 10_000_000 ? value : null;
}
