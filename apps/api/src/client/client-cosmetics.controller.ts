import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { ApiZodResponse } from '../common/openapi';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { myCosmetics } from '../shop/my-cosmetics';
import {
  type CosmeticsQuery,
  cosmeticsQuery,
  type MyCosmetics,
  myCosmeticsSchema,
} from '../shop/my-cosmetics.schemas';
import { ClientGuard, readClientToken } from './client-auth';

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
}
