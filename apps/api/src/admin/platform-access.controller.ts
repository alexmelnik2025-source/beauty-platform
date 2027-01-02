import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentAuth } from '../auth/decorators';
import { AppException, notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse, responseSchema } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { PlatformAccessEvent, Prisma } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import {
  CurrentMembership,
  MembershipGuard,
  RequireRoles,
} from '../organizations/membership.guard';
import { PrismaService } from '../prisma/prisma.service';
import { ConfirmAgain, PlatformAdminGuard } from './platform-admin.guard';
import { PLATFORM_ACCESS_MAIL } from './platform-access.mail';

const channel = z.enum(['booking', 'market', 'invib']);
const decision = z.strictObject({
  channel,
  version: z.number().int().nonnegative(),
  stopped: z.boolean(),
  reason: z.string().trim().min(1).max(500),
});
const reply = z.strictObject({ text: z.string().trim().min(1).max(2000) });
const event = z.strictObject({
  id: z.uuid(),
  channel,
  version: z.number().int(),
  action: z.enum(['stop', 'resume', 'reply']),
  text: z.string(),
  createdAt: z.iso.datetime(),
});
const adminEvent = event.extend({ actorUserId: z.uuid() });
const adminHistory = responseSchema('PlatformAccessHistory', z.array(adminEvent));
const ownerHistory = responseSchema('SalonAccessHistory', z.array(event));
const changeResult = responseSchema('PlatformAccessDecision', adminEvent);
const replyResult = responseSchema('SalonAccessReply', event);

function forOwner(row: PlatformAccessEvent) {
  const { id, channel, version, action, text, createdAt } = row;
  return { id, channel, version, action, text, createdAt: createdAt.toISOString() };
}
function forAdmin(row: PlatformAccessEvent) {
  return { ...forOwner(row), actorUserId: row.actorUserId };
}
const newestFirst = [
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.PlatformAccessEventOrderByWithRelationInput[];

@ApiTags('platform admin')
@ApiBearerAuth()
@Controller('admin/locations/:locationId/platform-access')
@UseGuards(PlatformAdminGuard)
export class PlatformAccessController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @ApiOperation({
    summary:
      'Access history, newest first. Highest non-reply version per channel determines status, initially open at version 0.',
  })
  @ApiZodResponse(adminHistory)
  async history(@Param('locationId', ParseUUIDPipe) locationId: string) {
    const location = await this.db.location.findUnique({
      where: { id: locationId },
      select: { platformAccessEvents: { orderBy: newestFirst } },
    });
    if (!location) throw notFound('Location');
    return location.platformAccessEvents.map(forAdmin);
  }

  @Patch()
  @ConfirmAgain(true)
  @ApiOperation({ summary: 'Stop or restore one channel without changing salon settings' })
  @ApiZodBody(decision)
  @ApiZodResponse(changeResult)
  change(
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body(new ZodValidationPipe(decision)) input: z.infer<typeof decision>,
  ) {
    return this.db.$transaction(async (tx) => {
      const [location] = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM location WHERE id = ${locationId}::uuid FOR NO KEY UPDATE`;
      if (!location) throw notFound('Location');
      const { channel, stopped, reason } = input;
      const key = { locationId, channel };
      const where = { locationId_channel: key };
      const current = await tx.platformAccess.findUnique({ where });
      if ((current?.version ?? 0) !== input.version || (current?.stopped ?? false) === stopped)
        throw new AppException(409, 'VERSION_CONFLICT', 'Reload platform access');
      const version = input.version + 1;
      await tx.platformAccess.upsert({
        where,
        create: { ...key, version, stopped },
        update: { version, stopped },
      });
      const row = await tx.platformAccessEvent.create({
        data: {
          ...key,
          version,
          action: stopped ? 'stop' : 'resume',
          text: reason,
          actorUserId: auth.userId,
        },
      });
      await tx.notificationOutbox.create({
        data: {
          type: PLATFORM_ACCESS_MAIL,
          payload: { eventId: row.id },
          dedupeKey: PLATFORM_ACCESS_MAIL + ':' + row.id,
        },
      });
      return forAdmin(row);
    });
  }
}

@ApiTags('organizations')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/platform-access')
@UseGuards(MembershipGuard)
@RequireRoles('owner')
export class SalonAccessController {
  constructor(
    private readonly db: PrismaService,
    private readonly access: LocationAccessService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Decisions and replies for this salon, newest first' })
  @ApiZodResponse(ownerHistory)
  async history(
    @CurrentMembership() membership: MembershipContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
  ) {
    await this.access.readable(membership, locationId);
    const rows = await this.db.platformAccessEvent.findMany({
      where: { locationId },
      orderBy: newestFirst,
    });
    return rows.map(forOwner);
  }

  @Post(':stopId/reply')
  @ApiOperation({
    summary: 'One owner reply per stop, identified by channel and version in history',
  })
  @ApiZodBody(reply)
  @ApiZodResponse(replyResult, 201)
  async reply(
    @CurrentMembership() membership: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Param('stopId', ParseUUIDPipe) stopId: string,
    @Body(new ZodValidationPipe(reply)) input: z.infer<typeof reply>,
  ) {
    await this.access.readable(membership, locationId);
    const stop = await this.db.platformAccessEvent.findFirst({
      where: { id: stopId, locationId, action: 'stop' },
    });
    if (!stop) throw notFound('Stop');
    const [row] = await this.db.platformAccessEvent.createManyAndReturn({
      data: [
        {
          locationId,
          channel: stop.channel,
          version: stop.version,
          action: 'reply',
          actorUserId: auth.userId,
          text: input.text,
        },
      ],
      skipDuplicates: true,
    });
    if (!row) throw new AppException(409, 'ALREADY_REPLIED', 'This stop already has a reply');
    return forOwner(row);
  }
}
