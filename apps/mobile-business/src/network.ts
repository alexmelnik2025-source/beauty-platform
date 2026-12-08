import { ApiError } from './api';

/** A failed write may already have reached the server. Only reads wait for a retry. */
export class OfflineError extends Error {}

type Notice = { retry?: () => void; retrying?: boolean };
type WaitingRead = (retry: boolean) => void;

export class BusinessNetwork {
  private notice: Notice | null = null;
  private listeners = new Set<() => void>();
  private waiting = new Set<WaitingRead>();
  private scope = 0;
  private headings = 0;

  // Screen loads start in effects. Release the previous screen's reads before those run.
  enterScreen = () => {
    if (this.headings++ === 0) this.reset();
    return () => {
      if (--this.headings === 0) this.reset();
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

  private recovered(attempt: number, retried: boolean) {
    if (attempt <= this.failedAt) return;
    this.publish(null);
    // A new load supersedes old failures. Only an explicit retry resumes interrupted reads.
    for (const resume of this.waiting) resume(retried);
  }

  reset() {
    this.scope++;
    for (const resume of this.waiting) resume(false);
    this.publish(null);
  }

  private waitForRetry(signal?: AbortSignal | null) {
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
      this.waiting.add(finish);
      signal?.addEventListener('abort', abort, { once: true });
      this.publish({
        retry: () => {
          const latest = Array.from(this.waiting).pop();
          if (latest && this.notice?.retry) {
            this.publish({ retrying: true });
            latest(true);
          }
        },
      });
    });
  }

  async send<T>(
    read: () => Promise<T>,
    retryable: boolean,
    signal?: AbortSignal | null,
  ): Promise<T> {
    const scope = this.scope;
    let retried = false;
    for (;;) {
      const attempt = ++this.attempt;
      try {
        const value = await read();
        if (!signal?.aborted && scope === this.scope) this.recovered(attempt, retried);
        return value;
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
        if (scope !== this.scope) throw error instanceof ApiError ? error : new OfflineError();
        if (error instanceof ApiError) {
          this.recovered(attempt, retried);
          throw error;
        }
        this.failedAt = this.attempt;
        if (!retryable) {
          if (!this.notice) this.publish({});
          throw new OfflineError();
        }
        if (!(await this.waitForRetry(signal))) throw signal?.reason ?? new OfflineError();
        retried = true;
      }
    }
  }
}
