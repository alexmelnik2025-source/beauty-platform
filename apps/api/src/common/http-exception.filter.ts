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

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      response.status(status).json({
        error: { code: codeFor(status), message: exception.message, requestId },
      });
      return;
    }

    // The body reader's own refusals: too long (413), an unknown charset (415), a broken gzip…
    const refusal = exception as { expose?: boolean; status?: number; message?: string } | null;
    if (
      refusal?.expose === true &&
      refusal.status &&
      refusal.status >= 400 &&
      refusal.status < 500
    ) {
      response.status(refusal.status).json({
        error: { code: codeFor(refusal.status), message: refusal.message, requestId },
      });
      return;
    }

    this.logger.error(
      `Unhandled error on ${request.method} ${request.path} (requestId=${requestId})`,
      exception instanceof Error ? exception.stack : String(exception),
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

function codeFor(status: number): string {
  const name = HttpStatus[status];
  return typeof name === 'string' ? name : 'HTTP_ERROR';
}
