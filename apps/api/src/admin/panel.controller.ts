import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { OutboxService } from '../booking/outbox.service';
import { notFound } from '../common/app-exception';
import { ApiZodResponse, responseSchema } from '../common/openapi';
import { outboxStatsSchema } from '../common/system.responses';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { isDatabaseUp } from '../health/database';
import { PrismaService } from '../prisma/prisma.service';
import { panelSalon, panelSalonList, readSalons, salonQuery } from './panel-salons';
import { PlatformAdminGuard } from './platform-admin.guard';

const panelSystem = responseSchema(
  'PanelSystem',
  z.strictObject({
    database: z.enum(['up', 'down']),
    emails: outboxStatsSchema.nullable(),
    lastBackupAt: z.iso
      .datetime()
      .nullable()
      .describe('Last successful local dump, null if unknown'),
  }),
);

@ApiTags('platform admin')
@ApiBearerAuth()
@Controller('admin')
@UseGuards(PlatformAdminGuard)
export class PanelController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
  ) {}

  @Get('salons')
  @ApiOperation({ summary: 'Salon activity by location, including reasons to call' })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    description: 'Part of the salon name, city or NIP',
  })
  @ApiQuery({ name: 'filter', required: false, enum: salonQuery.shape.filter.unwrap().options })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  @ApiZodResponse(panelSalonList)
  list(@Query(new ZodValidationPipe(salonQuery)) query: z.infer<typeof salonQuery>) {
    return readSalons(this.prisma, query);
  }

  @Get('salons/:id')
  @ApiOperation({ summary: 'Salon activity card' })
  @ApiZodResponse(panelSalon)
  async card(@Param('id', ParseUUIDPipe) id: string) {
    const { items } = await readSalons(this.prisma, salonQuery.parse({}), id);
    if (!items[0]) throw notFound('Salon');
    return items[0];
  }

  @Get('system')
  @ApiOperation({ summary: 'Database, email queue and last successful backup' })
  @ApiZodResponse(panelSystem)
  async system(): Promise<z.infer<typeof panelSystem>> {
    if (!(await isDatabaseUp(this.prisma))) {
      return { database: 'down', emails: null, lastBackupAt: null };
    }
    const [emails, backup] = await Promise.all([
      this.outbox.stats(),
      this.prisma.backupStatus.findUnique({ where: { id: true } }),
    ]);
    return panelSystem.parse({
      database: 'up',
      emails,
      lastBackupAt: backup?.completedAt.toISOString() ?? null,
    });
  }
}
