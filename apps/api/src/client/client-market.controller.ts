import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { enabledMarkets } from '../shop/country-settings';
import { ClientGuard, CurrentClient } from './client-auth';
import type { ClientAuth } from './client.service';
import {
  addressOrder,
  marketData,
  marketChoice,
  marketProfile,
  readChoice,
  type MarketChoice,
  type MarketProfile,
  type MarketCountry,
} from './client-market';

@ApiTags('client app')
@Public()
@Controller('client/market')
export class ClientMarketController {
  constructor(private readonly prisma: PrismaService) {}

  private async countries(): Promise<MarketCountry[]> {
    const versions = await enabledMarkets(this.prisma);
    return versions.flatMap((settings) => {
      const addressFields = addressOrder(settings.addressFields);
      const {
        countryCode,
        country,
        currency,
        currencyPrecision,
        defaultLanguage,
        phonePrefix,
        localPhonePattern,
        postalCodePattern,
      } = settings;
      if (!addressFields || !localPhonePattern) return [];
      return [
        {
          country: countryCode,
          name: country.name,
          currency,
          currencyPrecision,
          defaultLanguage,
          phonePrefix,
          localPhonePattern,
          postalCodePattern,
          addressFields,
        },
      ];
    });
  }

  @Get('countries')
  @ApiOperation({ summary: 'Current Market choices for guests, without account data' })
  @ApiZodResponse(marketProfile)
  async options(): Promise<MarketProfile> {
    return { countries: await this.countries(), selection: null };
  }

  @Get()
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'My Market choice and the currently enabled countries' })
  @ApiZodResponse(marketProfile)
  async profile(@CurrentClient() client: ClientAuth): Promise<MarketProfile> {
    const [countries, row] = await Promise.all([
      this.countries(),
      this.prisma.clientMarket.findUnique({ where: { personId: client.personId } }),
    ]);
    return { countries, selection: readChoice(row) };
  }

  @Put()
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Replace my Market choice with an address or just a country' })
  @ApiZodBody(marketChoice)
  @ApiZodResponse(marketProfile)
  async save(
    @CurrentClient() { personId }: ClientAuth,
    @Body(new ZodValidationPipe(marketChoice)) choice: MarketChoice,
  ): Promise<MarketProfile> {
    const countries = await this.countries();
    const data = marketData(choice, countries);
    const row = await this.prisma.clientMarket.upsert({
      where: { personId },
      create: { personId, ...data },
      update: data,
    });
    return { countries, selection: readChoice(row) };
  }
}
