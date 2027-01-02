import { useSyncExternalStore } from 'react';
import type { ClientApi } from './api';
import { NO_VISITS, visitMemory } from './visitMemory';

const nothing = () => NO_VISITS;
const never = () => () => {};

/** The client's upcoming visits as last read, and whether the phone is without internet. */
export function useVisitMemory(api: ClientApi) {
  const memory = visitMemory(api);
  return useSyncExternalStore(
    memory?.subscribe ?? never,
    memory?.snapshot ?? nothing,
    memory?.snapshot ?? nothing,
  );
}
