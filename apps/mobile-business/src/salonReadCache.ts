import type { Location } from './api';
import { readTimeout } from './network';
import type { SalonChoice } from './screens/SalonsScreen';

// A stalled connection must release the screen and let the user retry. Late responses
// settle only the original promise and never update the UI or its cache.
export async function withNetworkTimeout<T>(request: Promise<T>, signal?: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        if (signal) {
          onAbort = () => reject(new Error('Screen closed'));
          if (signal.aborted) return onAbort();
          signal.addEventListener('abort', onAbort);
        }
        timer = setTimeout(() => reject(readTimeout(signal)), 30_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

interface CacheEntry<T> {
  key: string;
  expires: number;
  result: Promise<T>;
  value?: T;
  pendingSignal?: AbortSignal;
}

// All caches for one salon share a weak key. Dropping it also isolates late responses.
const keys = new WeakMap<SalonChoice, object | null>();
function cacheKey(salon: SalonChoice) {
  let key = keys.get(salon);
  if (key === undefined) {
    key = {};
    keys.set(salon, key);
  }
  return key;
}

export function forgetSalonReads(salon: SalonChoice) {
  keys.set(salon, null);
}

// App creates fresh SalonChoice objects on sign-in, even for the same location.
// A weak key therefore keeps short-lived reads inside the selected account.
export class SalonReadCache<T> {
  private entries = new WeakMap<object, CacheEntry<T>>();

  peek(salon: SalonChoice, key = ''): T | undefined {
    const scope = keys.get(salon);
    const entry = scope && this.entries.get(scope);
    return entry && entry.key === key && entry.expires > Date.now() ? entry.value : undefined;
  }

  read(
    salon: SalonChoice,
    fetchValue: () => Promise<T>,
    key = '',
    signal?: AbortSignal,
  ): Promise<T> {
    const scope = cacheKey(salon);
    if (!scope) return Promise.reject(new Error('Salon closed'));
    const current = this.entries.get(scope);
    if (
      current &&
      current.key === key &&
      !current.pendingSignal?.aborted &&
      current.expires > Date.now()
    )
      return current.result;
    const result = fetchValue();
    const entry: CacheEntry<T> = {
      key,
      expires: Infinity,
      result: signal ? withNetworkTimeout(result, signal) : result,
      pendingSignal: signal,
    };
    this.entries.set(scope, entry);
    entry.result.then(
      (value) => {
        entry.value = value;
        entry.pendingSignal = undefined;
        entry.expires = Date.now() + 60_000;
      },
      () => {
        if (this.entries.get(scope) === entry) this.entries.delete(scope);
      },
    );
    return entry.result;
  }

  set(salon: SalonChoice, value: T, key = '') {
    const scope = cacheKey(salon);
    if (!scope) return;
    this.entries.set(scope, {
      key,
      expires: Date.now() + 60_000,
      result: Promise.resolve(value),
      value,
    });
  }

  clear(salon: SalonChoice) {
    const scope = keys.get(salon);
    if (scope) this.entries.delete(scope);
  }
}

/** The salon as its settings screens read it. Clear it after every write: the version has changed. */
export const locationCache = new SalonReadCache<Location>();
