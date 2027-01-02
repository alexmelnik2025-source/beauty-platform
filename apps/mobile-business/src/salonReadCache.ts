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

// App creates fresh SalonChoice objects on sign-in, even for the same location.
// A weak key therefore keeps short-lived reads inside the selected account.
export class SalonReadCache<T> {
  private entries = new WeakMap<SalonChoice, CacheEntry<T>>();

  peek(salon: SalonChoice, key = ''): T | undefined {
    const entry = this.entries.get(salon);
    return entry && entry.key === key && entry.expires > Date.now() ? entry.value : undefined;
  }

  read(
    salon: SalonChoice,
    fetchValue: () => Promise<T>,
    key = '',
    signal?: AbortSignal,
  ): Promise<T> {
    const current = this.entries.get(salon);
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
    this.entries.set(salon, entry);
    entry.result.then(
      (value) => {
        entry.value = value;
        entry.pendingSignal = undefined;
        entry.expires = Date.now() + 60_000;
      },
      () => {
        if (this.entries.get(salon) === entry) this.clear(salon);
      },
    );
    return entry.result;
  }

  set(salon: SalonChoice, value: T, key = '') {
    this.entries.set(salon, {
      key,
      expires: Date.now() + 60_000,
      result: Promise.resolve(value),
      value,
    });
  }

  clear(salon: SalonChoice) {
    this.entries.delete(salon);
  }
}

/** The salon as its settings screens read it. Clear it after every write: the version has changed. */
export const locationCache = new SalonReadCache<Location>();
