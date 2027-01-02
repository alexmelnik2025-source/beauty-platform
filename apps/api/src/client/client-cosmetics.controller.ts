import { Body, Controller, Get, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { myCosmetics } from '../shop/my-cosmetics';
import {
  buyAgainSwitch,
  type BuyAgainSwitch,
  type CosmeticsQuery,
  cosmeticsQuery,
  type MyCosmetics,
  myCosmeticsSchema,
} from '../shop/my-cosmetics.schemas';
import { ClientGuard, CurrentClient, readClientToken } from './client-auth';
import type { ClientAuth } from './client.service';

@ApiTags('client app')
@Public()
@Controller('client/cosmetics')
@UseGuards(ClientGuard)
@ApiBearerAuth()
export class ClientCosmeticsController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @ApiOperation({
    summary: '"Moje kosmetyki": used at my visits, recommended by my specialist, bought by me',
    description:
      'Task N62. Three separate lists, newest first, one line per product; nothing is suggested automatically. `offer` has the current price and only what is on sale.',
  })
  @ApiQuery({ name: 'country', required: false, type: String, example: 'PL' })
  @ApiZodResponse(myCosmeticsSchema)
  list(
    @Req() req: AppRequest,
    @Query(new ZodValidationPipe(cosmeticsQuery)) query: CosmeticsQuery,
  ): Promise<MyCosmetics> {
    const token = readClientToken(req);
    return this.db.$transaction((tx) => myCosmetics(tx, query, token), {
      isolationLevel: 'RepeatableRead',
    });
  }

  @Put('reminders')
  @ApiOperation({
    summary: 'Turn the reminder to buy a product again on or off',
    description:
      'Task N65. From the third purchase, after the client’s own usual break. Advertising: it also needs the salon’s marketing consent and counts towards one such message in 30 days.',
  })
  @ApiZodBody(buyAgainSwitch)
  @ApiZodResponse(buyAgainSwitch)
  async reminders(
    @CurrentClient() client: ClientAuth,
    @Body(new ZodValidationPipe(buyAgainSwitch)) { reminders }: BuyAgainSwitch,
  ): Promise<BuyAgainSwitch> {
    const saved = await this.db.person.update({
      where: { id: client.personId },
      data: { buyAgainReminders: reminders },
      select: { buyAgainReminders: true },
    });
    return { reminders: saved.buyAgainReminders };
  }
}
