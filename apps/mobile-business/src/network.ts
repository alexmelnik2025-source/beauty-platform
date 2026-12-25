import { ApiError, type PermissionCatalog } from './api';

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

type Notice = { retry?: () => void; retrying?: boolean };
type WaitingRead = (retry: boolean) => void;

export class BusinessNetwork {
  access?: {
    resource: string;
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

  reset() {
    this.scope++;
    for (const resume of this.waiting.keys()) resume(false);
    this.publish(null);
  }

  private waitForRetry(resource?: string, signal?: AbortSignal | null) {
    return new Promise<boolean>((resolve) => {
      const finish = (retry: boolean) => {
        this.waiting.delete(finish);
        signal?.removeEventListener('abort', abort);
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
        for (const resume of Array.from(this.waiting.keys()).reverse()) resume(true);
      };
      this.publish({ retry });
    });
  }

  async send<T>(
    read: () => Promise<T>,
    retryable: boolean,
    signal?: AbortSignal | null,
    resource?: string,
  ): Promise<T> {
    // A heading-less destination can start its request before the pending cleanup runs.
    if (this.previousHeading) {
      this.previousHeading = undefined;
      this.reset();
    }
    const scope = this.scope;
    const access = this.access;
    const screenRead = retryable && signal ? screenRetries.get(signal) : undefined;
    let offered = false;
    const offerScreenRetry = () => {
      if (!screenRead || offered || signal?.aborted || scope !== this.scope) return;
      offered = true;
      this.failedAt = this.attempt;
      void this.waitForRetry(resource, signal).then((again) => {
        if (again && !signal?.aborted && scope === this.scope) screenRead.retry();
      });
    };
    if (screenRead) screenRead.timeout = offerScreenRetry;
    for (;;) {
      const attempt = ++this.attempt;
      try {
        const value = await read();
        if (access && resource === access.resource && !signal?.aborted) {
          access.initial ??= (value as PermissionCatalog).me;
        }
        if (!signal?.aborted && scope === this.scope) this.recovered(attempt, resource);
        return value;
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
        if (
          error instanceof ApiError &&
          error.status === 403 &&
          access &&
          access === this.access &&
          resource !== access.resource
        )
          access.refresh();
        if (scope !== this.scope) throw error instanceof ApiError ? error : new OfflineError();
        if (error instanceof ApiError) {
          this.recovered(attempt, resource);
          throw error;
        }
        this.failedAt = this.attempt;
        if (!retryable) {
          if (!this.notice) this.publish({});
          throw new OfflineError();
        }
        if (screenRead) {
          offerScreenRetry();
          throw new OfflineError();
        }
        if (!(await this.waitForRetry(resource, signal)))
          throw signal?.reason ?? new OfflineError();
      } finally {
        if (screenRead?.timeout === offerScreenRetry) delete screenRead.timeout;
      }
    }
  }
}
