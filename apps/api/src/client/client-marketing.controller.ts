import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { LOCALES } from '../auth/auth.schemas';
import { Public } from '../auth/decorators';
import { BOOKING_TERMS_VERSION } from '../booking/public-booking.service';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse, responseSchema } from '../common/openapi';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ClientGuard, CurrentClient } from './client-auth';
import type { ClientAuth } from './client.service';
import { marketingText } from './marketing-text';

const query = z.object({ locale: z.enum(LOCALES).default('pl') });
const change = z.strictObject({ granted: z.boolean(), locale: z.enum(LOCALES) });
const preference = responseSchema(
  'ClientMarketingPreference',
  z.strictObject({
    customerId: z.uuid(),
    salonName: z.string(),
    granted: z.boolean(),
  }),
);
const list = responseSchema(
  'ClientMarketingList',
  z.strictObject({
    text: z.string(),
    items: z.array(preference),
  }),
);

// One customer card per organization, shared across its locations.
const cardSelection = {
  id: true,
  organization: {
    select: {
      name: true,
      locations: { select: { name: true }, orderBy: { createdAt: 'asc' }, take: 1 },
    },
  },
  consents: {
    where: { type: 'marketing' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
    select: { granted: true, createdAt: true },
  },
} satisfies Prisma.CustomerSelect;

function toPreference(card: Prisma.CustomerGetPayload<{ select: typeof cardSelection }>) {
  return {
    customerId: card.id,
    salonName: card.organization.locations[0]?.name ?? card.organization.name,
    granted: card.consents[0]?.granted ?? false,
  };
}

@ApiTags('client app')
@Public()
@UseGuards(ClientGuard)
@ApiBearerAuth()
@Controller('client/me/marketing')
export class ClientMarketingController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'My marketing consent for each salon' })
  @ApiQuery({ name: 'locale', enum: LOCALES, required: false })
  @ApiZodResponse(list)
  async read(
    @CurrentClient() client: ClientAuth,
    @Query(new ZodValidationPipe(query)) { locale }: z.infer<typeof query>,
  ): Promise<z.infer<typeof list>> {
    const cards = await this.prisma.customer.findMany({
      where: { email: client.email, anonymizedAt: null },
      select: cardSelection,
      orderBy: { createdAt: 'asc' },
    });
    return { text: marketingText[locale], items: cards.map(toPreference) };
  }

  @Put(':customerId')
  @ApiOperation({ summary: 'Grant or withdraw my marketing consent for one salon' })
  @ApiZodBody(change)
  @ApiZodResponse(preference)
  async save(
    @CurrentClient() client: ClientAuth,
    @Param('customerId', new ParseUUIDPipe()) customerId: string,
    @Body(new ZodValidationPipe(change)) { granted, locale }: z.infer<typeof change>,
    @Req() req: AppRequest,
  ): Promise<z.infer<typeof preference>> {
    return this.prisma.$transaction(async (tx) => {
      // Share the unsubscribe link's lock. Recheck ownership before reading or appending history.
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM customer WHERE id = ${customerId}::uuid
          AND email = ${client.email} AND anonymized_at IS NULL FOR UPDATE`;
      if (!rows.length) throw notFound('Customer');
      const card = await tx.customer.findUniqueOrThrow({
        where: { id: customerId },
        select: cardSelection,
      });
      const current = toPreference(card);
      if (current.granted !== granted) {
        await tx.consentRecord.create({
          data: {
            customerId,
            type: 'marketing',
            version: BOOKING_TERMS_VERSION,
            // PostgreSQL now() is the transaction start, possibly before waiting for the lock.
            createdAt: new Date(
              Math.max(Date.now(), (card.consents[0]?.createdAt.getTime() ?? 0) + 1),
            ),
            granted,
            text: marketingText[locale],
            ip: req.ip ?? null,
          },
        });
      }
      return { ...current, granted };
    });
  }
}
