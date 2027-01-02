import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { AppException, notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { LocationAccessService } from '../organizations/location-access.service';
import {
  CurrentMembership,
  MembershipGuard,
  RequireSection,
} from '../organizations/membership.guard';
import { PrismaService } from '../prisma/prisma.service';
import {
  countedPromoVisits,
  editPromoInput,
  promoError,
  promoInput,
  promoListSchema,
  promoStatus,
  stopPromoInput,
} from './promo-codes';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => notFound('Promo code') });

@ApiTags('services')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/promo-codes')
@UseGuards(MembershipGuard)
@RequireSection('manageSettings')
export class PromoCodesController {
  constructor(
    private readonly db: PrismaService,
    private readonly access: LocationAccessService,
  ) {}

  @Get()
  @ApiZodResponse(promoListSchema)
  async list(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid) locationId: string,
  ): Promise<z.infer<typeof promoListSchema>> {
    const location = await this.access.writable(m, locationId, 'manageSettings');
    const codes = await this.db.promoCode.findMany({
      where: { locationId },
      include: { _count: { select: { visits: { where: countedPromoVisits() } } } },
      orderBy: { createdAt: 'desc' },
    });
    return codes
      .map((p) => ({
        id: p.id,
        version: p.version,
        code: p.code,
        percent: p.percent,
        amountGrosze: p.amountGrosze,
        serviceIds: p.serviceIds,
        validUntil: p.validUntil?.toISOString().slice(0, 10) ?? null,
        firstVisitOnly: p.firstVisitOnly,
        oncePerClient: p.oncePerClient,
        maxUses: p.maxUses,
        uses: p._count.visits,
        status: promoStatus(p, location.timezone),
      }))
      .sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'));
  }

  @Post()
  @ApiZodBody(promoInput)
  @ApiZodResponse(promoListSchema, HttpStatus.CREATED)
  create(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid) locationId: string,
    @Body(new ZodValidationPipe(promoInput)) body: z.infer<typeof promoInput>,
  ) {
    return this.save(m, locationId, body);
  }

  @Put(':promoId')
  @ApiZodBody(editPromoInput)
  @ApiZodResponse(promoListSchema)
  edit(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid) locationId: string,
    @Param('promoId', uuid) id: string,
    @Body(new ZodValidationPipe(editPromoInput)) body: z.infer<typeof editPromoInput>,
  ) {
    const { version, ...terms } = body;
    return this.save(m, locationId, terms, { id, version });
  }

  @Put(':promoId/stop')
  @ApiZodBody(stopPromoInput)
  @ApiZodResponse(promoListSchema)
  async stop(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid) locationId: string,
    @Param('promoId', uuid) id: string,
    @Body(new ZodValidationPipe(stopPromoInput)) body: z.infer<typeof stopPromoInput>,
  ) {
    await this.access.writable(m, locationId, 'manageSettings');
    const changed = await this.db.promoCode.updateMany({
      where: { locationId, id, version: body.version, stoppedAt: null },
      data: { stoppedAt: new Date(), version: { increment: 1 } },
    });
    if (!changed.count) await this.conflict(locationId, id);
    return this.list(m, locationId);
  }

  private async conflict(locationId: string, id: string): Promise<never> {
    if (!(await this.db.promoCode.count({ where: { locationId, id } })))
      throw notFound('Promo code');
    throw new AppException(HttpStatus.CONFLICT, 'VERSION_CONFLICT', 'Reload the codes');
  }

  private async save(
    m: MembershipContext,
    locationId: string,
    terms: z.infer<typeof promoInput>,
    edit?: { id: string; version: number },
  ) {
    const location = await this.access.writable(m, locationId, 'manageSettings');
    const serviceIds = [...new Set(terms.serviceIds)];
    if ((terms.percent === null) === (terms.amountGrosze === null))
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Choose one discount');
    // A service deleted since stays on its code, so the code never opens to all services instead.
    const saved = edit
      ? await this.db.promoCode.findFirst({
          where: { locationId, id: edit.id },
          select: { serviceIds: true },
        })
      : null;
    const added = serviceIds.filter((id) => !saved?.serviceIds.includes(id));
    if (
      added.length &&
      (await this.db.service.count({ where: { locationId, id: { in: added } } })) !== added.length
    )
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Check selected services');
    // "Refer a friend": a client's personal code is typed into the same field, so it stays theirs.
    const personal = await this.db.referralCode.count({
      where: {
        organizationId: location.organizationId,
        OR: [{ code: terms.code }, { aliases: { some: { code: terms.code } } }],
      },
    });
    if (personal) throw promoError('DUPLICATE');
    const data = {
      ...terms,
      serviceIds,
      validUntil: terms.validUntil ? new Date(terms.validUntil) : null,
    };
    try {
      if (edit) {
        const changed = await this.db.promoCode.updateMany({
          where: { locationId, ...edit, stoppedAt: null },
          data: { ...data, version: { increment: 1 } },
        });
        if (!changed.count) await this.conflict(locationId, edit.id);
      } else await this.db.promoCode.create({ data: { ...data, locationId } });
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'P2002')
        throw promoError('DUPLICATE');
      throw error;
    }
    return this.list(m, locationId);
  }
}
