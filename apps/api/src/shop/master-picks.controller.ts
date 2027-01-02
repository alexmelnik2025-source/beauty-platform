import { queueMarketingAt } from '../booking/marketing-limit';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { AppointmentsService } from '../booking/appointments.service';
import { AppException, notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CurrentMembership, MembershipGuard } from '../organizations/membership.guard';
import { PrismaService } from '../prisma/prisma.service';
import { MASTER_PICKS, mayNotify, pickContext, pickView, salonOffers } from './master-picks';
import { pickOptions, sharePicks, type SharePicks } from './master-picks.schemas';

@ApiTags('shop')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/appointments/:appointmentId/picks')
@UseGuards(MembershipGuard)
export class MasterPicksController {
  constructor(
    private readonly db: PrismaService,
    private readonly appointments: AppointmentsService,
  ) {}

  @Get()
  @ApiZodResponse(pickOptions)
  async options(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() membership: MembershipContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Param('appointmentId', ParseUUIDPipe) id: string,
  ) {
    await this.appointments.changeable(membership, auth.userId, locationId, id);
    const ctx = await pickContext(this.db, {
      id,
      locationId,
      staff: { userId: auth.userId, active: true },
    });
    if (!ctx) throw notFound('Appointment');
    return {
      shared: !!ctx.visit.recommendation,
      items: !ctx.visit.recommendation ? (await salonOffers(this.db, ctx)).map(pickView) : [],
    };
  }

  @Post()
  @ApiZodBody(sharePicks)
  @ApiZodResponse(pickOptions, 201)
  async share(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() membership: MembershipContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Param('appointmentId', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(sharePicks)) body: SharePicks,
  ) {
    await this.appointments.changeable(membership, auth.userId, locationId, id);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM appointment WHERE id = ${id}::uuid FOR UPDATE`;
      const ctx = await pickContext(tx, {
        id,
        locationId,
        staff: { userId: auth.userId, active: true },
      });
      if (!ctx) throw notFound('Appointment');
      const existing = ctx.visit.recommendation;
      if (existing) {
        if (
          existing.items.length !== body.marketOfferIds.length ||
          existing.items.some((item) => !body.marketOfferIds.includes(item.marketOfferId))
        )
          throw new AppException(
            409,
            'ALREADY_SHARED',
            'A different selection has already been shared',
          );
      } else {
        const products = await salonOffers(tx, ctx, body.marketOfferIds);
        if (products.length !== body.marketOfferIds.length) throw notFound('Product');
        await tx.recommendation.create({
          data: {
            appointmentId: id,
            staffId: ctx.visit.staffId,
            customerId: ctx.customerId,
            recipientHash: ctx.recipientHash,
            items: {
              create: products.map((p) => ({
                marketOfferId: p.marketOfferId,
                sellerId: p.sellerOffer!.sellerId,
                variantId: p.sellerOffer!.variantId!,
              })),
            },
          },
        });
        if (await mayNotify(tx, ctx)) {
          await tx.notificationOutbox.create({
            data: {
              type: MASTER_PICKS,
              payload: { appointmentId: id },
              dedupeKey: MASTER_PICKS + ':' + id,
              nextAttemptAt: await queueMarketingAt(
                tx,
                ctx.customerId,
                await tx.location.findUniqueOrThrow({ where: { id: locationId } }),
              ),
            },
          });
        }
      }
      return { shared: true, items: [] };
    });
  }
}
