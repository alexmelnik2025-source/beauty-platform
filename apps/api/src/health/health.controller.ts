import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../auth/decorators';
import { ApiZodResponse } from '../common/openapi';
import { healthSchema, type HealthResponse } from '../common/system.responses';
import { PrismaService } from '../prisma/prisma.service';
import { isDatabaseUp } from './database';

export type { HealthResponse } from '../common/system.responses';

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  /** Liveness and database connectivity. 200 when healthy, 503 otherwise. */
  @Get()
  @ApiZodResponse(healthSchema)
  async check(@Res({ passthrough: true }) res: Response): Promise<HealthResponse> {
    const databaseUp = await isDatabaseUp(this.prisma);
    if (!databaseUp) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return {
      status: databaseUp ? 'ok' : 'error',
      checks: { database: databaseUp ? 'up' : 'down' },
      time: new Date().toISOString(),
    };
  }
}
