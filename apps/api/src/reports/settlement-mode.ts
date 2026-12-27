import type { Location, SettlementMode } from '../generated/prisma/client';

export const SETTLEMENT_MODES = [
  'managers',
  'reminder',
  'required',
] as const satisfies readonly SettlementMode[];

export type SettlementRules = Pick<Location, 'settlementMode' | 'countCash'>;

/** Specialists are asked to mark their clients and finish the shift. */
export const staffSettles = (location: Pick<Location, 'settlementMode'>) =>
  location.settlementMode !== 'managers';

/** The day is settled shift by shift: by the specialists, or because the till is counted. */
export const settlesShifts = (location: SettlementRules) =>
  staffSettles(location) || location.countCash;

type Change = Partial<SettlementRules> & { controlledAccounting?: boolean };

/**
 * App versions from before the three modes know only controlledAccounting.
 * They read: true when specialists settle (reminder or required).
 * They write: true = required with counting, false = managers without counting. Sending back the
 * value they read changes nothing, so an old app cannot reset a mode it does not know.
 * The new fields win when both are sent.
 */
export function settlementChange(before: SettlementRules, input: Change) {
  const { settlementMode, countCash, controlledAccounting } = input;
  if (settlementMode === undefined && countCash === undefined) {
    if (controlledAccounting === undefined || controlledAccounting === staffSettles(before))
      return {};
    return {
      settlementMode: controlledAccounting ? ('required' as const) : ('managers' as const),
      countCash: controlledAccounting,
      controlledAccounting,
    };
  }
  const next = {
    settlementMode: settlementMode ?? before.settlementMode,
    countCash: countCash ?? before.countCash,
  };
  return { ...next, controlledAccounting: staffSettles(next) };
}
