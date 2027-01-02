import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentAuth } from '../auth/decorators';
import { AppException, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { AuthContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { decideName, pendingNames } from '../shop/catalog-name-review';
import { setMarketVerification } from '../shop/seller-verification';
import { ConfirmAgain, PlatformAdminGuard, ReportAdminDenial } from './platform-admin.guard';

const nameDecision = z.strictObject({ status: z.enum(['approved', 'rejected']) });
const version = z.number().int().positive();
const decision = z.discriminatedUnion('status', [
  z.strictObject({ version, status: z.literal('verified') }),
  z.strictObject({
    version,
    status: z.literal('blocked'),
    reason: z.string().trim().min(1).max(500),
  }),
]);
const action = 'seller.status_changed';

// Internal platform dashboard only, outside the shared client SDK.
@ApiExcludeController()
@Controller('admin/sellers')
@UseGuards(PlatformAdminGuard)
@ReportAdminDenial(true)
export class SellerReviewController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list() {
    return this.prisma.seller.findMany({
      select: {
        id: true,
        name: true,
        organization: { select: { name: true } },
        profile: {
          select: { legalName: true, registrationCountry: true, registrationNumber: true },
        },
        status: true,
        version: true,
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  @Get('catalog-requests')
  catalogRequests() {
    return pendingNames(this.prisma);
  }

  @Patch('catalog-requests/:id')
  decideCatalogRequest(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(nameDecision)) input: z.infer<typeof nameDecision>,
  ) {
    return this.prisma.$transaction((tx) => decideName(tx, id, auth.userId, input.status));
  }

  @Patch(':id/status')
  @ConfirmAgain(true)
  change(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decision)) input: z.infer<typeof decision>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.seller.findUnique({
        where: { id },
        select: { organizationId: true, status: true, version: true },
      });
      if (!current) throw notFound('Seller');
      const conflict = () => new AppException(409, 'VERSION_CONFLICT', 'Reload the seller');
      if (current.version !== input.version) throw conflict();
      await setMarketVerification(tx, id, input.status === 'verified');
      if (current.status === input.status) {
        // Even a repeat approval can grant new countries. Keep the reviewed revision
        // stable until commit or roll back the grants along with the stale decision.
        const [reviewed] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM seller WHERE id = ${id}::uuid AND version = ${input.version} FOR SHARE`;
        if (!reviewed) throw conflict();
        return { status: current.status, version: current.version };
      }

      // Profile submissions and other reviewers share the same version counter.
      const updated = await tx.seller.updateMany({
        where: { id, version: input.version, status: current.status },
        data: { status: input.status, version: { increment: 1 } },
      });
      if (!updated.count) throw conflict();
      const result = { status: input.status, version: input.version + 1 };
      await this.audit.record(
        {
          actorUserId: auth.userId,
          organizationId: current.organizationId,
          action,
          entityType: 'seller',
          entityId: id,
          metadata: {
            ...result,
            previousStatus: current.status,
            ...(input.status === 'blocked' ? { reason: input.reason } : {}),
          },
        },
        tx,
      );
      return result;
    });
  }

  @Get(':id/history')
  async history(@Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.prisma.auditLog.findMany({
      where: { entityType: 'seller', entityId: id, action },
      select: { id: true, createdAt: true, actorUserId: true, metadata: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const actors = await this.prisma.user.findMany({
      where: { id: { in: rows.flatMap((row) => (row.actorUserId ? [row.actorUserId] : [])) } },
      select: { id: true, name: true },
    });
    const names = new Map(actors.map((user) => [user.id, user.name]));
    return rows.map(({ id, createdAt, actorUserId, metadata }) => {
      const { status, reason } = z
        .object({
          status: z.enum(['verified', 'blocked']),
          reason: z.string().optional(),
        })
        .parse(metadata);
      return {
        id,
        createdAt,
        actor: actorUserId && (names.get(actorUserId) ?? actorUserId),
        status,
        reason,
      };
    });
  }
}
