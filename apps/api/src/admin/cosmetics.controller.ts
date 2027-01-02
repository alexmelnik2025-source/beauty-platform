import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import type { AuthContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { readCompliance, reviewCompliance } from '../shop/cosmetics';
import { reviewCosmetic, type Review } from '../shop/cosmetics.schemas';
import { ConfirmAgain, PlatformAdminGuard } from './platform-admin.guard';

@ApiExcludeController()
@Controller('admin/cosmetics')
@UseGuards(PlatformAdminGuard)
export class CosmeticsReviewController {
  constructor(private readonly db: PrismaService) {}

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return readCompliance(this.db, { id });
  }

  @Patch(':id')
  @ConfirmAgain(true)
  review(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(reviewCosmetic)) input: Review,
  ) {
    return this.db.$transaction((tx) => reviewCompliance(tx, id, auth.userId, input));
  }
}
