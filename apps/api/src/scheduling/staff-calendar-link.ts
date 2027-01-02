import { randomUUID } from 'node:crypto';
import { Body, Controller, Get, Param, ParseUUIDPipe, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { lockLocation, versionConflict } from '../booking/appointment-writer';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse, responseSchema } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { Prisma } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import {
  CurrentMembership,
  MembershipGuard,
  RequireRoles,
} from '../organizations/membership.guard';
import { PrismaService } from '../prisma/prisma.service';
import { instantToLocal } from './time';

const changeSchema = z.strictObject({ otherStaffId: z.uuid(), linked: z.boolean() });
const profile = z.strictObject({
  id: z.string(),
  displayName: z.string(),
  locationName: z.string(),
});
const calendarLink = responseSchema(
  'StaffCalendarLink',
  z.strictObject({
    linked: profile.nullable(),
    choices: z.array(profile),
    timezone: z.string(),
    overlaps: z.array(z.strictObject({ start: z.string(), end: z.string() })),
  }),
);
type CalendarLink = z.infer<typeof calendarLink>;
const uuid = new ParseUUIDPipe({ exceptionFactory: () => notFound('Staff member') });

@ApiTags('staff')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/staff/:staffId/calendar-link')
@UseGuards(MembershipGuard)
@RequireRoles('owner', 'manager')
export class StaffCalendarLinkController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Other branch profiles and existing calendar overlaps in local time' })
  @ApiZodResponse(calendarLink)
  async get(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid) locationId: string,
    @Param('staffId', uuid) staffId: string,
  ): Promise<CalendarLink> {
    const location = await this.access.writable(m, locationId);
    return this.read(this.prisma, m, location.id, staffId, location.timezone);
  }

  @Put()
  @ApiOperation({
    summary: 'Link or unlink two calendars without moving any visits or granting access',
  })
  @ApiZodBody(changeSchema)
  @ApiZodResponse(calendarLink)
  async set(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid) locationId: string,
    @Param('staffId', uuid) staffId: string,
    @Body(new ZodValidationPipe(changeSchema)) change: z.infer<typeof changeSchema>,
  ): Promise<CalendarLink> {
    const location = await this.access.writable(m, locationId);
    const other = await this.prisma.staffMember.findFirst({
      where: {
        id: change.otherStaffId,
        locationId: { not: location.id },
        location: this.allowed(m),
      },
      select: { id: true, locationId: true },
    });
    if (!other) throw notFound('Staff member');
    return this.prisma.$transaction(async (tx) => {
      // Both locations exclusively, in canonical order, before reading either key.
      // Every writer holds at least one of these, even when the profiles are still separate.
      for (const id of [location.id, other.locationId].sort()) await lockLocation(tx, id);
      const member = await this.member(tx, location.id, staffId);
      const peer = await this.member(tx, other.locationId, other.id);
      const same = member.calendarPersonId && member.calendarPersonId === peer.calendarPersonId;
      if (!same && (member.calendarPersonId || peer.calendarPersonId)) throw versionConflict();
      if (!!same !== change.linked) {
        await tx.staffMember.updateMany({
          where: { id: { in: [member.id, peer.id] } },
          data: { calendarPersonId: change.linked ? randomUUID() : null },
        });
      }
      return this.read(tx, m, location.id, member.id, location.timezone);
    });
  }

  private allowed(m: MembershipContext) {
    return {
      organizationId: m.organizationId,
      ...(m.role === 'manager' ? { id: { in: m.locationIds } } : {}),
    };
  }

  private async member(tx: Prisma.TransactionClient, locationId: string, id: string) {
    const row = await tx.staffMember.findFirst({
      where: { locationId, id },
      select: { id: true, calendarPersonId: true },
    });
    if (!row) throw notFound('Staff member');
    return row;
  }

  private async read(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    locationId: string,
    staffId: string,
    timezone: string,
  ): Promise<CalendarLink> {
    const member = await this.member(tx, locationId, staffId);
    const rows = await tx.staffMember.findMany({
      where: {
        location: this.allowed(m),
        locationId: { not: locationId },
        calendarPersonId: member.calendarPersonId,
      },
      select: { id: true, displayName: true, location: { select: { name: true } } },
      orderBy: [{ location: { name: 'asc' } }, { displayName: 'asc' }],
    });
    const profiles = rows.map(({ id, displayName, location }) => ({
      id,
      displayName,
      locationName: location.name,
    }));
    const linked = member.calendarPersonId ? (profiles[0] ?? null) : null;
    const overlaps = linked
      ? await tx.$queryRaw<{ start: Date; end: Date }[]>`
      SELECT DISTINCT greatest(a.start_at, b.start_at) AS start, least(a.end_at, b.end_at) AS "end"
      FROM staff_busy_interval a JOIN staff_busy_interval b
        ON a.start_at < b.end_at AND b.start_at < a.end_at
      WHERE a.staff_id = ${member.id}::uuid AND b.staff_id = ${linked.id}::uuid
        AND (a.expires_at IS NULL OR a.expires_at > statement_timestamp())
        AND (b.expires_at IS NULL OR b.expires_at > statement_timestamp())
      ORDER BY 1, 2`
      : [];
    const local = (value: Date) => {
      const { date, time } = instantToLocal(value.getTime(), timezone);
      return date + ' ' + time;
    };
    return {
      linked,
      choices: member.calendarPersonId ? [] : profiles,
      timezone,
      overlaps: overlaps.map(({ start, end }) => ({ start: local(start), end: local(end) })),
    };
  }
}
