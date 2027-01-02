import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Public } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse, responseSchema } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { openMarkets } from '../shop/country-settings';
import { offerWhere } from '../shop/offer-visibility';
import { ClientGuard, CurrentClient } from './client-auth';
import type { ClientAuth } from './client.service';

const productKey = z
  .string()
  .regex(/^(?:catalog-)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i)
  .toLowerCase()
  .describe('catalog-UUID for a shared card or UUID for a standalone salon product');
const keyPipe = new ZodValidationPipe(productKey);
const favorites = responseSchema('MarketFavorites', z.strictObject({ ids: z.array(productKey) }));
const importInput = z.strictObject({
  importId: z.uuid().describe('Reuse the same id when retrying a guest list import'),
  ids: z.array(productKey).min(1).max(500),
});

// A device can have hearts from several countries. Only store keys from public shops.
// The actual cards and prices are still resolved by the public catalogue in the current country.
async function published(db: Prisma.TransactionClient, ids: string[]) {
  const markets = await openMarkets(db);
  const rows = await db.product.findMany({
    where: {
      AND: [
        { OR: markets.map((market) => offerWhere(market, 'salon')) },
        {
          OR: [
            {
              catalogProductId: {
                in: ids.filter((id) => id.startsWith('catalog-')).map((id) => id.slice(8)),
              },
            },
            { catalogProductId: null, id: { in: ids.filter((id) => !id.startsWith('catalog-')) } },
          ],
        },
      ],
    },
    select: { id: true, catalogProductId: true },
  });
  return new Set(
    rows.map((row) => (row.catalogProductId ? 'catalog-' + row.catalogProductId : row.id)),
  );
}

@ApiTags('client app')
@Public()
@UseGuards(ClientGuard)
@ApiBearerAuth()
@Controller('client/market/favorites')
export class MarketFavoritesController {
  constructor(
    private readonly db: PrismaService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'My saved product keys across all markets' })
  @ApiZodResponse(favorites)
  async list(@CurrentClient() { personId }: ClientAuth): Promise<z.infer<typeof favorites>> {
    const rows = await this.db.marketFavorite.findMany({
      where: { personId },
      select: { productKey: true },
      orderBy: [{ createdAt: 'asc' }, { productKey: 'asc' }],
    });
    return { ids: rows.map((row) => row.productKey) };
  }

  @Put(':key')
  @HttpCode(204)
  @ApiOperation({ summary: 'Save a product in my account' })
  async add(@CurrentClient() { personId }: ClientAuth, @Param('key', keyPipe) key: string) {
    this.limiter.hit('market-favorites:' + personId, 120, 60_000);
    if (!(await published(this.db, [key])).has(key)) throw notFound('Product');
    await this.db.marketFavorite.createMany({
      data: [{ personId, productKey: key }],
      skipDuplicates: true,
    });
  }

  @Delete(':key')
  @HttpCode(204)
  @ApiOperation({ summary: 'Forget a saved product, even if no longer available' })
  async remove(@CurrentClient() { personId }: ClientAuth, @Param('key', keyPipe) key: string) {
    await this.db.marketFavorite.deleteMany({ where: { personId, productKey: key } });
  }

  @Post('import')
  @HttpCode(204)
  @ApiOperation({ summary: 'Merge a guest list once, skipping unavailable products' })
  @ApiZodBody(importInput)
  async importGuest(
    @CurrentClient() { personId }: ClientAuth,
    @Body(new ZodValidationPipe(importInput)) { ids, importId }: z.infer<typeof importInput>,
  ) {
    this.limiter.hit('market-favorites-import:' + personId, 20, 60_000);
    await this.db.$transaction(async (tx) => {
      const receipt = await tx.marketFavoriteImport.createMany({
        data: [{ personId, importId }],
        skipDuplicates: true,
      });
      if (!receipt.count) return;
      const keys = await published(tx, ids);
      await tx.marketFavorite.createMany({
        data: [...keys].sort().map((productKey) => ({ personId, productKey })),
        skipDuplicates: true,
      });
    });
  }
}
