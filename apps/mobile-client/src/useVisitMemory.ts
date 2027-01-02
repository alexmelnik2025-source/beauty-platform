import { useSyncExternalStore } from 'react';
import type { ClientApi } from './api';
import { visitMemory, type VisitsSnapshot } from './visitMemory';

const NOTHING: VisitsSnapshot = { visits: null, readAt: 0, offline: false, version: 0 };
const nothing = () => NOTHING;
const never = () => () => {};

/** The client's upcoming visits as last read, and whether the phone is without internet. */
export function useVisitMemory(api: ClientApi): VisitsSnapshot {
  const memory = visitMemory(api);
  return useSyncExternalStore(
    memory?.subscribe ?? never,
    memory?.snapshot ?? nothing,
    memory?.snapshot ?? nothing,
  );
}
