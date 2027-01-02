import { ApiError, type PermissionCatalog } from './api';

/** A 404 counts only with our server's code: a proxy's empty 404 must not erase a salon's drafts. */
export function isAccessDenial(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    (error.status === 403 || (error.status === 404 && error.code === 'NOT_FOUND'))
  );
}

/** A failed write may already have reached the server. Only reads wait for a retry. */
export class OfflineError extends Error {}

type ScreenRead = { retry: () => void; timeout?: () => void };
const screenRetries = new WeakMap<AbortSignal, ScreenRead>();

export function onReadRetry(signal: AbortSignal, retry: () => void) {
  screenRetries.set(signal, { retry });
}

export function readTimeout(signal?: AbortSignal): Error {
  const timeout = signal && screenRetries.get(signal)?.timeout;
  if (!timeout) return new Error('Request timed out');
  timeout();
  return new OfflineError();
}

/** Let a screen finish its loading state and run its own loader again on Retry. */
export function screenRead(retry: () => void) {
  const controller = new AbortController();
  onReadRetry(controller.signal, retry);
  return controller;
}

const REQUEST_TIMEOUT_MS = 30_000;

/** Phones never give up on a stalled connection by themselves. */
export function boundedRequest<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    request,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new OfflineError()), REQUEST_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

type Notice = { retry?: () => void; retrying?: boolean };
type WaitingRead = (retry: boolean, screens?: Set<ScreenRead>) => void;

export class BusinessNetwork {
  access?: {
    resource: string;
    organization?: string;
    lost?: (error: ApiError) => void;
    initial?: PermissionCatalog['me'];
    refresh: () => void;
  };

  private notice: Notice | null = null;
  private listeners = new Set<() => void>();
  private waiting = new Map<WaitingRead, string | undefined>();
  private scope = 0;
  private headings = 0;

  private previousHeading?: { title: unknown };

  // A list may remount its heading as the same screen switches from loading to content.
  enterScreen = (title: unknown) => {
    if (this.previousHeading && this.previousHeading.title !== title) this.reset();
    this.previousHeading = undefined;
    this.headings++;
    return () => {
      if (--this.headings > 0) return;
      const previous = { title };
      this.previousHeading = previous;
      void Promise.resolve().then(() => {
        if (this.previousHeading === previous) {
          this.previousHeading = undefined;
          this.reset();
        }
      });
    };
  };

  private attempt = 0;
  private failedAt = 0;
  snapshot = () => this.notice;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private publish(notice: Notice | null) {
    if (this.notice === notice) return;
    this.notice = notice;
    this.listeners.forEach((listener) => listener());
  }

  private recovered(attempt: number, resource?: string) {
    if (attempt <= this.failedAt) return;
    // A different part of the screen can finish while this load still needs a retry.
    for (const [finish, key] of this.waiting) {
      if (resource && key === resource) finish(false);
    }
    if (!this.waiting.size) this.publish(null);
  }

  reconnect = () => {
    if (this.notice?.retry) this.notice.retry();
    else if (!this.notice?.retrying) this.publish(null);
  };

  reset() {
    this.scope++;
    for (const resume of this.waiting.keys()) resume(false);
    this.publish(null);
  }

  private waitForRetry(resource?: string, signal?: AbortSignal | null, screen?: ScreenRead) {
    return new Promise<boolean>((resolve) => {
      const finish: WaitingRead = (retry, screens) => {
        this.waiting.delete(finish);
        signal?.removeEventListener('abort', abort);
        // Parallel requests sharing one screen loader need only one restart per tap.
        if (screen && screens) {
          if (screens.has(screen)) return resolve(false);
          screens.add(screen);
        }
        resolve(retry);
      };
      const abort = () => {
        finish(false);
        if (!this.waiting.size) this.publish(null);
      };
      for (const [previous, key] of this.waiting) {
        if (resource && key === resource) previous(false);
      }
      this.waiting.set(finish, resource);
      signal?.addEventListener('abort', abort, { once: true });
      const retry = () => {
        if (this.notice?.retry !== retry) return;
        this.publish({ retrying: true });
        // Resume the most recent failure first, including its parallel screen reads.
        const screens = new Set<ScreenRead>();
        for (const resume of Array.from(this.waiting.keys()).reverse()) resume(true, screens);
      };
      this.publish({ retry });
    });
  }

  async send<T>(
    read: () => Promise<T>,
    retryable: boolean,
    signal?: AbortSignal | null,
    path?: string,
  ): Promise<T> {
    const resource = retryable ? path : undefined;
    // A heading-less destination can start its request before the pending cleanup runs.
    if (this.previousHeading) {
      this.previousHeading = undefined;
      this.reset();
    }
    const scope = this.scope;
    const access = this.access;
    const screenRead = retryable && signal ? screenRetries.get(signal) : undefined;
    // A screen can close between reconnect resolving the wait and its continuation.
    const canRetry = (again: boolean) => {
      if (!again || scope !== this.scope) return false;
      if (!signal?.aborted) return true;
      if (this.notice?.retrying) this.publish(null);
      return false;
    };
    let offered = false;
    const offerScreenRetry = () => {
      if (!screenRead || offered || signal?.aborted || scope !== this.scope) return;
      offered = true;
      this.failedAt = this.attempt;
      void this.waitForRetry(resource, signal, screenRead).then((again) => {
        if (canRetry(again)) screenRead.retry();
      });
    };
    if (screenRead) screenRead.timeout = offerScreenRetry;
    // Only the resumed request can clear its own busy notice on cancellation.
    let busy: Notice | undefined;
    for (;;) {
      const attempt = ++this.attempt;
      try {
        const value = await read();
        if (access && resource === access.resource && !signal?.aborted) {
          access.initial ??= (value as PermissionCatalog).me;
        }
        if (signal?.aborted) {
          if (busy && this.notice === busy) this.publish(null);
        } else if (scope === this.scope) this.recovered(attempt, resource);
        return value;
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
          if (busy && this.notice === busy) this.publish(null);
          throw error;
        }
        if (
          isAccessDenial(error) &&
          access &&
          access === this.access &&
          (!access.organization ||
            path === access.organization ||
            path?.startsWith(access.organization + '/'))
        ) {
          // All members can read these endpoints. Other denials may be specific to
          // an action or a missing record, so ask the server before closing anything.
          if (resource === access.resource || resource === access.organization + '/locations')
            access.lost?.(error);
          else access.refresh();
        }
        if (scope !== this.scope) throw error instanceof ApiError ? error : new OfflineError();
        if (error instanceof ApiError) {
          this.recovered(attempt, resource);
          throw error;
        }
        // A timeout already registered this failure. A late rejection must not
        // move the recovery threshold past a retry that is now in flight.
        if (offered) throw new OfflineError();
        this.failedAt = this.attempt;
        if (!retryable) {
          if (!this.notice || this.notice.retrying) this.publish({});
          throw new OfflineError();
        }
        if (screenRead) {
          offerScreenRetry();
          throw new OfflineError();
        }
        if (!canRetry(await this.waitForRetry(resource, signal)))
          throw signal?.reason ?? new OfflineError();
        busy = this.notice?.retrying ? this.notice : undefined;
      } finally {
        if (screenRead?.timeout === offerScreenRetry) delete screenRead.timeout;
      }
    }
  }
}

// Native React Native has no browser online event. Probe only while the banner is visible.
export function watchConnection(baseUrl: string, reconnect: () => void) {
  let stopped = false;
  let delay = 3000;
  let timer = setTimeout(check, delay);
  let pending: AbortController | undefined;
  async function check() {
    pending = new AbortController();
    const timeout = setTimeout(() => pending?.abort(), 8000);
    let online = false;
    try {
      const response = await fetch(baseUrl + '/v1/health', { signal: pending.signal });
      online = !pending.signal.aborted && response.ok;
    } catch {
      // The server is still unreachable.
    } finally {
      clearTimeout(timeout);
    }
    if (stopped) return;
    if (online) return reconnect();
    delay = Math.min(delay * 2, 30000);
    timer = setTimeout(check, delay);
  }
  return () => {
    stopped = true;
    clearTimeout(timer);
    pending?.abort();
  };
}
