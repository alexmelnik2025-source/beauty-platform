import { HttpException, HttpStatus } from '@nestjs/common';

export interface ErrorDetail {
  path: string;
  message: string;
}

/**
 * An error with a stable machine-readable code (e.g. INVALID_CREDENTIALS).
 * Web and mobile clients translate the code; `message` is for developers.
 */
export class AppException extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: string,
    message: string,
    readonly details?: ErrorDetail[],
    /** Sent next to `error`, e.g. the current state after a conflict. */
    readonly data?: Record<string, unknown>,
  ) {
    super(message, status);
  }
}

/**
 * A letter or an SMS nobody confirmed in time. It may still arrive, so what it carries must stay
 * valid; only a refusal by the provider takes a code back.
 */
export class DeliveryTimeout extends AppException {}

/** Returned instead of 403 for anything outside the caller's organization, so ids cannot be probed. */
export const notFound = (what = 'Resource'): AppException =>
  new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', `${what} not found`);

export const forbidden = (): AppException =>
  new AppException(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'Your role does not allow this action');
