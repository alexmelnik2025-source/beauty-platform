import { STATUS_CODES } from 'node:http';
import { safeError } from './safe-error';
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppException } from './app-exception';
import { logPath } from './request-timing';

/**
 * Single error format for every client (web and mobile):
 * { "error": { "code": "NOT_FOUND", "message": "...", "requestId": "...", "details"?: [...] } }
 * `code` is machine-readable; clients translate it into the user's language.
 * Unexpected errors never leak internal details.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId = response.getHeader('x-request-id')?.toString();

    if (exception instanceof AppException) {
      response.status(exception.getStatus()).json({
        ...exception.data,
        error: {
          code: exception.code,
          message: exception.message,
          requestId,
          ...(exception.details ? { details: exception.details } : {}),
        },
      });
      return;
    }

    // Nest and the body reader can quote the URL, headers or part of a malformed JSON body.
    const status = httpStatus(exception);
    if (status !== undefined) {
      response.status(status).json({
        error: { code: codeFor(status), message: STATUS_CODES[status] ?? 'HTTP error', requestId },
      });
      return;
    }

    // Exceptions can quote entire requests. Even a valid client request id can be a phone or key.
    const trace =
      requestId && requestId !== request.header('x-request-id') ? ` (requestId=${requestId})` : '';
    this.logger.error(
      `Unhandled error on ${request.method} ${logPath(request)}${trace}`,
      safeError(exception),
    );
    // A number that fits JavaScript but not its column (a "version" of 10 000 000 000).
    if ((exception as { code?: string } | null)?.code === 'P2020') {
      response.status(HttpStatus.BAD_REQUEST).json({
        error: { code: 'VALIDATION_ERROR', message: 'A number is out of range', requestId },
      });
      return;
    }
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error', requestId },
    });
  }
}

function httpStatus(exception: unknown): number | undefined {
  if (exception instanceof HttpException) return exception.getStatus();
  const refusal = exception as { expose?: boolean; status?: number } | null;
  const status = refusal?.status;
  if (refusal?.expose === true && status && status >= 400 && status < 500) return status;
}

function codeFor(status: number): string {
  const name = HttpStatus[status];
  return typeof name === 'string' ? name : 'HTTP_ERROR';
}
