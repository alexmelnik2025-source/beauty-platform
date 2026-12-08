import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from './app-exception';

const limited = (msLeft: number) =>
  new AppException(
    HttpStatus.TOO_MANY_REQUESTS,
    'RATE_LIMITED',
    `Too many attempts. Try again in ${Math.ceil(msLeft / 1000)} seconds`,
  );

interface Window {
  count: number;
  resetAt: number;
}

/**
 * Fixed-window limiter kept in memory. Enough for a single API instance (MVP);
 * when the API runs on several instances this moves to PostgreSQL.
 */
@Injectable()
export class RateLimiterService {
  private readonly windows = new Map<string, Window>();
  /** Tests that fire many requests at once switch limits off explicitly. */
  enabled = true;

  /** Throws 429 RATE_LIMITED when `key` exceeded `limit` hits within `windowMs`. */
  hit(key: string, limit: number, windowMs: number): void {
    if (!this.enabled) return;
    const now = Date.now();
    const current = this.count(key, windowMs, now);
    if (current.count > limit) throw limited(current.resetAt - now);
  }

  /**
   * AU-B7: counts a hit without refusing it (e.g. a failed attempt); `check` then refuses the
   * next attempts once there were `limit` of them in the window.
   */
  note(key: string, windowMs: number): void {
    if (!this.enabled) return;
    this.count(key, windowMs, Date.now());
  }

  /** Throws 429 RATE_LIMITED when `key` already has `limit` hits in its window (not counted). */
  check(key: string, limit: number): void {
    if (!this.enabled) return;
    const now = Date.now();
    const current = this.windows.get(key);
    if (current && current.resetAt > now && current.count >= limit) {
      throw limited(current.resetAt - now);
    }
  }

  private count(key: string, windowMs: number, now: number): Window {
    const current = this.windows.get(key);
    if (!current || current.resetAt <= now) {
      const fresh = { count: 1, resetAt: now + windowMs };
      this.windows.set(key, fresh);
      this.cleanup(now);
      return fresh;
    }
    current.count += 1;
    return current;
  }

  reset(): void {
    this.windows.clear();
    this.enabled = true;
  }

  private cleanup(now: number): void {
    if (this.windows.size < 10_000) return;
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
  }
}
