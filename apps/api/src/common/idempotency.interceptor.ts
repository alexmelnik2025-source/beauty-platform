import { createHash } from 'node:crypto';
import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { from, lastValueFrom, Observable } from 'rxjs';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AppException } from './app-exception';
import type { AppRequest } from './request-context';

const IDEMPOTENT = 'idempotent';
export const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,100}$/;
const LEASE_MS = 5 * 60_000;
const TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Marks a write endpoint that accepts an `Idempotency-Key` header. Mobile apps send
 * one per user action; if the connection drops and the request is retried with the
 * same key, the stored response is returned instead of doing the action twice.
 */
export const Idempotent = (options: IdempotentOptions = {}): MethodDecorator =>
  SetMetadata(IDEMPOTENT, options);

interface IdempotentOptions {
  /** A secret in the answer: given once, never stored, so a repeated request comes without it. */
  once?: string;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const options = this.reflector.get<IdempotentOptions | undefined>(
      IDEMPOTENT,
      context.getHandler(),
    );
    if (!options) return next.handle();
    const request = context.switchToHttp().getRequest<AppRequest>();
    const key = request.header('idempotency-key');
    if (!key) return next.handle();
    return from(this.handle(request, key, next, options));
  }

  private async handle(
    request: AppRequest,
    key: string,
    next: CallHandler,
    options: IdempotentOptions,
  ): Promise<unknown> {
    if (!IDEMPOTENCY_KEY.test(key)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Idempotency-Key must be 8–100 letters, digits, - or _',
      );
    }
    // Task 616: a signed-in client of "My visits" is scoped by their identity, not by the
    // address they share with everyone behind the same router.
    const who =
      request.auth?.userId ??
      (request.client ? `client:${request.client.personId}` : `anonymous:${request.ip}`);
    const scope = `${who} ${request.method} ${request.path}`;
    const requestHash = createHash('sha256')
      .update(JSON.stringify(request.body ?? {}))
      .digest('hex');

    const keys = this.prisma.idempotencyKey;
    // A competing request can fail or expire between the insert and the read.
    // Always acquire our own row before dispatching, even in that case.
    for (let attempt = 0; attempt < 3; attempt++) {
      await keys.deleteMany({ where: { expiresAt: { lte: new Date() } } });
      const [claim] = await keys.createManyAndReturn({
        data: [{ scope, key, requestHash, expiresAt: new Date(Date.now() + LEASE_MS) }],
        skipDuplicates: true,
        select: { id: true },
      });
      if (claim) return this.execute(claim.id, next, options);

      const existing = await keys.findUnique({ where: { scope_key: { scope, key } } });
      if (!existing || existing.expiresAt.getTime() <= Date.now()) continue;
      if (existing.requestHash !== requestHash) {
        throw new AppException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'IDEMPOTENCY_KEY_REUSED',
          'This Idempotency-Key was used for a different request',
        );
      }
      if (!existing.completed) break;
      if (existing.responseStatus === HttpStatus.CONFLICT) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'CONFLICT',
          'The action succeeded but its response is unavailable',
        );
      }
      return existing.responseBody;
    }
    throw new AppException(
      HttpStatus.CONFLICT,
      'REQUEST_IN_PROGRESS',
      'The same request is still being processed',
    );
  }

  private async execute(
    id: string,
    next: CallHandler,
    { once }: IdempotentOptions,
  ): Promise<unknown> {
    const keys = this.prisma.idempotencyKey;
    // Only unfinished requests have a short lease. Renew it for slow handlers.
    // The row id changes when the lease is reclaimed, so a late worker cannot
    // release, renew or overwrite the next worker's reservation.
    const renewal = setInterval(() => {
      void keys
        .updateMany({
          where: { id, completed: false },
          data: { expiresAt: new Date(Date.now() + LEASE_MS) },
        })
        .catch(() => this.logger.warn('Failed to renew idempotency reservation'));
    }, LEASE_MS / 3);
    let body: unknown;
    try {
      body = await lastValueFrom(next.handle());
    } catch (error) {
      await keys.deleteMany({ where: { id } });
      throw error;
    } finally {
      clearInterval(renewal);
    }

    // The handler has already succeeded. Only the response write is safe to retry.
    const expiresAt = new Date(Date.now() + TTL_MS);
    let stored = body;
    if (once && body && typeof body === 'object') {
      const { [once]: _secret, ...rest } = body as Record<string, unknown>;
      stored = rest;
    }
    const save = () =>
      keys.update({
        where: { id },
        data: {
          completed: true,
          expiresAt,
          responseBody: stored == null ? Prisma.JsonNull : (stored as Prisma.InputJsonValue),
        },
      });
    try {
      await save().catch(save);
    } catch {
      // Preserve the full replay window even for an unstoreable response. Never
      // replace a saved response if the database only lost the acknowledgement.
      this.logger.warn('Failed to store idempotency response');
      await keys
        .updateMany({
          where: { id, completed: false },
          data: { completed: true, expiresAt, responseStatus: HttpStatus.CONFLICT },
        })
        .catch(() => this.logger.error('Failed to mark idempotency reservation complete'));
    }
    return body;
  }
}
