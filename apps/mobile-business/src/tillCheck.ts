import type { TillCheck } from './api';
import { fill, type Dictionary } from './i18n';
import { parseCash, signed } from './tillClose';

/** Empty clears the terminal count, while invalid input must never reach the API. */
export function parseTerminalAmount(text: string): number | null | undefined {
  return text.trim() ? (parseCash(text) ?? undefined) : null;
}

export function tillWarnings(check: TillCheck, t: Dictionary, money: (n: number) => string) {
  return (['cash', 'card'] as const).flatMap((side) => {
    const { warning, differenceGrosze } = check[side];
    if (!warning || differenceGrosze === null) return [];
    return [
      fill(side === 'cash' ? t.tillCheck.cashWarning : t.tillCheck.cardWarning, {
        sum: signed(differenceGrosze, money),
        limit: money(check.thresholdGrosze),
      }),
    ];
  });
}
