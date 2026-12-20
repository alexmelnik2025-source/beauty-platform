import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ApiZodResponse, responseSchema } from '../common/openapi';
import { PrismaService } from '../prisma/prisma.service';
import { PlatformAdminGuard } from './platform-admin.guard';

const locationReview = responseSchema(
  'LocationCurrencyReview',
  z.array(
    z.strictObject({
      id: z.string(),
      slug: z.string(),
      name: z.string(),
      country: z.string(),
      currency: z.string(),
      expectedCurrency: z.string().nullable(),
    }),
  ),
);

@ApiTags('platform admin')
@ApiBearerAuth()
@Controller('admin/locations')
@UseGuards(PlatformAdminGuard)
export class LocationReviewController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('currency-review')
  @ApiOperation({ summary: 'Locations with missing or incompatible country currency settings' })
  @ApiZodResponse(locationReview)
  review(): Promise<z.infer<typeof locationReview>> {
    // A live list also catches later version changes and clears corrected rows immediately.
    return this.prisma.$queryRaw`
      SELECT l.id, l.slug, l.name, l.country, l.currency, s.currency AS "expectedCurrency"
      FROM location l LEFT JOIN country_settings s ON s.country_code = l.country
        AND s.valid_from <= now() AND (s.valid_to IS NULL OR s.valid_to > now())
      WHERE l.currency IS DISTINCT FROM s.currency OR s.currency_precision <> 2
      ORDER BY l.name, l.id`;
  }
}
