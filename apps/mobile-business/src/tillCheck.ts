import type { TillCheck } from './api';
import { fill, type Dictionary } from './i18n';
import { parseCash, signed } from './tillClose';

// Keep validation and limits in the existing cash and tip parsers.
export function normalizeAmount(text: string) {
  return text
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0))
    .replace(/٫/g, '.')
    .replace(/(\d)٬(?=\d)/g, '$1 ');
}

export function parseTillAmount(text: string) {
  return parseCash(normalizeAmount(text));
}

/** Empty clears the terminal count, while invalid input must never reach the API. */
export function parseTerminalAmount(text: string): number | null | undefined {
  return text.trim() ? (parseTillAmount(text) ?? undefined) : null;
}

export function isGrosze(value: unknown): value is number {
  return Number.isSafeInteger(value);
}

export function isTillAmount(value: unknown): value is number {
  return isGrosze(value) && value >= 0;
}

export function tillWarnings(check: TillCheck, t: Dictionary, money: (n: number) => string) {
  if (!isTillAmount(check.thresholdGrosze)) return [];
  return (['cash', 'card'] as const).flatMap((side) => {
    const entry = check[side];
    if (entry?.warning !== true) return [];
    const { differenceGrosze } = entry;
    if (!isGrosze(differenceGrosze) || Math.abs(differenceGrosze) <= check.thresholdGrosze)
      return [];
    return [
      fill(side === 'cash' ? t.tillCheck.cashWarning : t.tillCheck.cardWarning, {
        sum: signed(differenceGrosze, money),
        limit: money(check.thresholdGrosze),
      }),
    ];
  });
}
