import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { notFound } from '../common/app-exception';
import { responseSchema } from '../common/openapi';
import { safeError } from '../common/safe-error';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { PrismaService } from '../prisma/prisma.service';
import type { AuditLogQuery } from './audit-log.service';

const named = z.strictObject({ id: z.string(), name: z.string() });
export const customerViewsSchema = responseSchema(
  'CustomerViews',
  z.strictObject({
    items: z.array(
      z.strictObject({
        id: z.string(),
        at: z.string(),
        actor: named.nullable(),
        customer: named.nullable().describe('Null after erasure'),
      }),
    ),
    next: z.string().nullable().describe('Pass as `before` for older entries'),
  }),
);
export type CustomerViewsResponse = z.infer<typeof customerViewsSchema>;

const cutoff = () => new Date(Date.now() - 90 * 86_400_000);

@Injectable()
export class CustomerViewsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CustomerViewsService.name);
  private timer?: NodeJS.Timeout;
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.config.OUTBOX_POLL_MS > 0) {
      const clean = () =>
        void this.purge().catch((error) =>
          this.logger.error('Customer view cleanup failed', safeError(error)),
        );
      clean();
      this.timer = setInterval(clean, 60 * 60_000);
      this.timer.unref();
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.flush();
  }

  /** Let post-response writes finish before disconnecting or resetting the database. */
  async flush(): Promise<void> {
    await Promise.all(this.pending);
  }

  async purge(): Promise<number> {
    const result = await this.prisma.customerView.deleteMany({
      where: { viewedAt: { lte: cutoff() } },
    });
    return result.count;
  }

  /** Called after the response. Never keep a copy of the name or contact details. */
  record(organizationId: string, actorUserId: string, customerId: string): Promise<void> {
    const write = this.write(organizationId, actorUserId, customerId);
    this.pending.add(write);
    return write.finally(() => this.pending.delete(write));
  }

  private async write(
    organizationId: string,
    actorUserId: string,
    customerId: string,
  ): Promise<void> {
    try {
      // Erasure takes FOR UPDATE before unlinking views. Either it sees this insert,
      // or our locking read rechecks anonymized_at after erasure and inserts nothing.
      await this.prisma.$executeRaw`
        INSERT INTO customer_view (id, organization_id, actor_user_id, customer_id)
        SELECT gen_random_uuid(), organization_id, ${actorUserId}::uuid, id FROM customer
        WHERE id = ${customerId}::uuid AND organization_id = ${organizationId}::uuid
          AND anonymized_at IS NULL
        FOR KEY SHARE
        ON CONFLICT ON CONSTRAINT customer_view_no_overlap DO NOTHING`;
    } catch (error) {
      this.logger.error('Customer view recording failed', safeError(error));
    }
  }

  async list(organizationId: string, query: AuditLogQuery): Promise<CustomerViewsResponse> {
    // Hide expired rows even between cleanup runs, including when resolving a cursor.
    const scope = { organizationId, viewedAt: { gt: cutoff() } };
    const cursor = query.before
      ? await this.prisma.customerView.findUnique({
          where: { id: query.before, ...scope },
          select: { viewedAt: true, id: true },
        })
      : null;
    if (query.before && !cursor) throw notFound('Customer view');
    const rows = await this.prisma.customerView.findMany({
      where: {
        ...scope,
        ...(cursor && {
          OR: [
            { viewedAt: { lt: cursor.viewedAt } },
            { viewedAt: cursor.viewedAt, id: { lt: cursor.id } },
          ],
        }),
      },
      select: {
        id: true,
        viewedAt: true,
        actor: { select: { id: true, name: true } },
        customer: { select: { id: true, name: true, organizationId: true, anonymizedAt: true } },
      },
      orderBy: [{ viewedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(({ id, viewedAt, actor, customer }) => ({
        id,
        at: viewedAt.toISOString(),
        actor,
        customer:
          customer?.organizationId === organizationId && !customer.anonymizedAt
            ? { id: customer.id, name: customer.name }
            : null,
      })),
      next: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }
}
