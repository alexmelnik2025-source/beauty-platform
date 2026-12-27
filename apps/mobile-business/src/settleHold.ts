import { createContext, useContext, useEffect } from 'react';
import type { Settle } from './settleWindow';

export type Screen = { settling: string | undefined; open: (date: string) => void };
export type Gate = {
  hold: () => () => void;
  report: (settle: Settle | null) => void;
  screen: (screen: Screen) => void;
  /** Android runs the newest handler first, so the window's own one is moved to the end. */
  claimBack: () => void;
};
export const SettleContext = createContext<Gate | null>(null);

/** Keeps the window away while a checkout or a booking form is open. */
export function useSettleHold() {
  const gate = useContext(SettleContext);
  useEffect(() => gate?.hold(), [gate]);
}
