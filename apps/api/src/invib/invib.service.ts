import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import sharp from 'sharp';
import { ClientPushService } from '../client-push/client-push.service';
import { invibConsentPushText } from '../client-push/client-push.texts';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { channelOpen, openSql, publicationAllowed } from '../common/platform-access';
import type { MembershipContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { Prisma, type Locale } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { resizePhoto } from '../scheduling/photos.service';
import { distanceKm } from '../scheduling/public-directory.controller';
import { instantToLocal } from '../scheduling/time';
import { OffersService } from '../search/offers.service';
import { placeScope } from '../search/people.service';
import {
  CONSENT_VERSION,
  type AskConsentInput,
  type ClientWorksResponse,
  type FeedQuery,
  type VisitWorkResponse,
  type WorkQuery,
} from './invib.schemas';
import { styleName, traitNames } from './styles';
import { photoLink, SHOWN_WORK, workState } from './visible';

/** As many works as the portfolio of a specialist holds (photos.service.ts). */
const PORTFOLIO = 20;
const SMALL_WIDTH = 480;
const OTHERS = 10;
const SIMILAR = 6;

const conflict = (code: string, message: string) =>
  new AppException(HttpStatus.CONFLICT, code, message);
const exists = () => conflict('WORK_EXISTS', 'This visit already has its work');
const refused = () => conflict('CLIENT_REFUSED', 'The client did not agree: do not ask again');

/** Bookable, as in the catalogue: a work leads to a visit with its author. */
const AUTHOR = {
  active: true,
  services: { some: { service: { active: true } } },
  location: {
    onlineBookingEnabled: true,
    AND: [channelOpen('booking'), channelOpen('invib')],
  },
} satisfies Prisma.StaffMemberWhereInput;
const PUBLIC_WORK = {
  ...SHOWN_WORK,
  photo: { hiddenAt: null },
  staff: AUTHOR,
} satisfies Prisma.InvibWorkWhereInput;

const pictureFields = { id: true, width: true, height: true, photoId: true } as const;
const picture = (w: { id: string; width: number; height: number; photoId: string | null }) => ({
  id: w.id,
  smallUrl: photoLink(w.photoId!, 'small'),
  width: w.width,
  height: w.height,
});
const visitFields = {
  id: true,
  staffId: true,
  status: true,
  serviceId: true,
  staff: { select: { userId: true } },
  customer: { select: { email: true } },
  invibWork: {
    include: {
      photo: { select: { hiddenAt: true, copies: { select: { kind: true } } } },
    },
  },
} satisfies Prisma.AppointmentSelect;
type Visit = Prisma.AppointmentGetPayload<{ select: typeof visitFields }>;

const cursorOf = (at: Date, id: string) =>
  Buffer.from(`${at.toISOString()} ${id}`).toString('base64url');
function readCursor(cursor: string): { at: Date; id: string } | null {
  const [at, id] = Buffer.from(cursor, 'base64url').toString().split(' ');
  const date = new Date(at ?? '');
  return Number.isNaN(date.getTime()) || !/^[0-9a-f-]{36}$/.test(id ?? '')
    ? null
    : { at: date, id: id! };
}

/**
 * N23, InVib: works from visits. The specialist adds a photo to a finished visit, the client of
 * that visit agrees in the app, and only then is it shown — in the feed and among the
 * specialist's works. The client may take the consent back at any time.
 */
@Injectable()
export class InvibService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly offers: OffersService,
    private readonly push: ClientPushService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ── The salon ─────────────────────────────────────────

  async ofVisit(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<VisitWorkResponse> {
    await this.access.readable(m, locationId);
    return this.view(await this.visit(m, userId, locationId, appointmentId));
  }

  /** The photo of a finished visit: a draft nobody else sees until the client is asked. */
  async addPhoto(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    req: Request,
  ): Promise<VisitWorkResponse> {
    await this.access.readable(m, locationId);
    this.addable(await this.visit(m, userId, locationId, appointmentId));
    const image = await resizePhoto(req, 1600);
    const { width, height } = await sharp(image.data).metadata();
    const small = await smallCopy(image.data);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM appointment WHERE id = ${appointmentId}::uuid FOR UPDATE`;
      const visit = await this.visit(m, userId, locationId, appointmentId, tx);
      this.addable(visit);
      if (!(await publicationAllowed(tx, locationId, 'invib'))) throw forbidden();
      await tx.$queryRaw`SELECT id FROM staff_member WHERE id = ${visit.staffId}::uuid FOR UPDATE`;
      if (visit.invibWork?.photoId) {
        await tx.photo.delete({ where: { id: visit.invibWork.photoId } });
      }
      if ((await tx.photo.count({ where: { locationId, artistId: visit.staffId } })) >= PORTFOLIO) {
        throw conflict('PORTFOLIO_FULL', 'Up to 20 work examples per specialist');
      }
      const photo = await tx.photo.create({
        data: {
          locationId,
          artistId: visit.staffId,
          exampleServiceId: visit.serviceId,
          ...image,
          copies: { create: { kind: 'small', ...small } },
        },
        select: { id: true },
      });
      const work = {
        photoId: photo.id,
        staffId: visit.staffId,
        width,
        height,
        consent: 'draft' as const,
        personId: null,
      };
      await tx.invibWork.upsert({
        where: { appointmentId },
        create: { ...work, appointmentId, locationId },
        update: work,
      });
    });
    return this.view(await this.visit(m, userId, locationId, appointmentId));
  }

  /** "Przed": a part of what the client agrees to, so only while it is a draft. */
  async setBefore(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    req: Request | null,
  ): Promise<VisitWorkResponse> {
    await this.access.readable(m, locationId);
    const photoId = this.draftOf(await this.visit(m, userId, locationId, appointmentId)).photoId!;
    const image = req && (await resizePhoto(req, 1600));
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM appointment WHERE id = ${appointmentId}::uuid FOR UPDATE`;
      const work = this.draftOf(await this.visit(m, userId, locationId, appointmentId, tx));
      if (work.photoId !== photoId) throw exists();
      await tx.photoCopy.deleteMany({ where: { photoId, kind: 'before' } });
      if (image) {
        const { contentType, data } = image;
        await tx.photoCopy.create({ data: { photoId, kind: 'before', contentType, data } });
      }
    });
    return this.view(await this.visit(m, userId, locationId, appointmentId));
  }

  /** Asks the client once; the same request again changes and sends nothing. */
  async ask(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    input: AskConsentInput,
  ): Promise<VisitWorkResponse> {
    const location = await this.access.readable(m, locationId);
    const asked = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM appointment WHERE id = ${appointmentId}::uuid FOR UPDATE`;
      const visit = await this.visit(m, userId, locationId, appointmentId, tx);
      if (visit.invibWork?.photoId && visit.invibWork.consent === 'asked') return null;
      if (!(await publicationAllowed(tx, locationId, 'invib'))) throw forbidden();
      const work = this.draftOf(visit);
      const person = await this.account(visit, tx);
      if (!person) throw noAccount();
      await tx.photo.update({
        where: { id: work.photoId! },
        data: { caption: styleName(input.style, location.defaultLocale) },
      });
      await tx.invibWork.update({
        where: { id: work.id },
        data: { ...input, consent: 'asked', personId: person.id, askedAt: new Date() },
      });
      const staff = await tx.staffMember.findUniqueOrThrow({
        where: { id: visit.staffId },
        select: { displayName: true },
      });
      return { person, workId: work.id, staffName: staff.displayName };
    });
    if (asked) {
      void this.push.notify({
        email: asked.person.email,
        type: 'invib_consent',
        invibWorkId: asked.workId,
        locale: asked.person.locale,
        text: (l) => invibConsentPushText(l, { ...asked, salonName: location.name }),
      });
    }
    return this.view(await this.visit(m, userId, locationId, appointmentId));
  }

  async settings(m: MembershipContext, locationId: string) {
    return { review: (await this.access.readable(m, locationId)).invibReview };
  }

  /** The owner's own check before a work is shown; what is shown already stays. */
  async setSettings(m: MembershipContext, locationId: string, { review }: { review: boolean }) {
    await this.access.readable(m, locationId);
    if (m.role !== 'owner') throw forbidden();
    await this.prisma.location.update({ where: { id: locationId }, data: { invibReview: review } });
    return { review };
  }

  /** The salon's check is done: the owner or a manager. */
  async approve(m: MembershipContext, locationId: string, workId: string): Promise<void> {
    await this.access.readable(m, locationId);
    if (m.role === 'staff') throw forbidden();
    const { count } = await this.prisma.invibWork.updateMany({
      where: { id: workId, locationId, consent: 'given', approvedAt: null, photoId: { not: null } },
      data: { approvedAt: new Date() },
    });
    if (count) return;
    const work = await this.prisma.invibWork.findFirst({
      where: { id: workId, locationId, photoId: { not: null } },
    });
    if (!work) throw notFound('Work');
    if (work.consent !== 'given') throw refusedNow();
  }

  private async visit(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Visit> {
    const visit = await db.appointment.findFirst({
      where: { id: appointmentId, locationId },
      select: visitFields,
    });
    // Somebody else's visit does not exist for a specialist here.
    if (!visit || (m.role === 'staff' && visit.staff.userId !== userId)) {
      throw notFound('Appointment');
    }
    return visit;
  }

  private draftOf(visit: Visit) {
    const work = visit.invibWork;
    if (!work?.photoId) throw notFound('Work');
    if (work.consent === 'refused' || work.consent === 'withdrawn') throw refused();
    if (work.consent !== 'draft') throw exists();
    return work;
  }

  private addable(visit: Visit): void {
    if (visit.status !== 'completed') {
      throw conflict('VISIT_NOT_DONE', 'A work is added to a finished visit');
    }
    const work = visit.invibWork;
    if (!work) return;
    if (work.consent === 'refused' || work.consent === 'withdrawn') throw refused();
    if (work.photoId && work.consent !== 'draft') throw exists();
  }

  private account(visit: Visit, db: Prisma.TransactionClient = this.prisma) {
    const email = visit.customer?.email;
    return email
      ? db.person.findUnique({ where: { email }, select: { id: true, email: true, locale: true } })
      : null;
  }

  private async view(visit: Visit): Promise<VisitWorkResponse> {
    const row = visit.invibWork;
    const secret = this.config.JWT_ACCESS_SECRET;
    const before = row?.photo?.copies.some((c) => c.kind === 'before');
    let why: VisitWorkResponse['why'] = null;
    if (row && ['refused', 'withdrawn'].includes(row.consent)) why = 'refused';
    else if (row?.photoId && row.consent !== 'draft') why = 'exists';
    else if (visit.status !== 'completed') why = 'visit_not_done';
    else if (!(await this.account(visit))) why = 'no_account';
    return {
      work:
        row && (row.photoId || why === 'refused')
          ? {
              id: row.id,
              state: workState(row, row.photo),
              style: row.style,
              traits: row.traits,
              url: row.photoId && photoLink(row.photoId, undefined, secret),
              beforeUrl: row.photoId && before ? photoLink(row.photoId, 'before', secret) : null,
              askedAt: row.askedAt?.toISOString() ?? null,
              answeredAt: row.answeredAt?.toISOString() ?? null,
            }
          : null,
      canAdd: why === null,
      why,
    };
  }

  // ── The client ────────────────────────────────────────

  async forClient(personId: string): Promise<ClientWorksResponse> {
    const rows = await this.prisma.invibWork.findMany({
      where: { personId, consent: { not: 'draft' }, photoId: { not: null } },
      include: {
        photo: { select: { copies: { select: { kind: true } } } },
        staff: { select: { displayName: true } },
        location: { select: { name: true, timezone: true } },
        appointment: { select: { startAt: true, service: { select: { name: true } } } },
      },
      orderBy: [{ askedAt: 'desc' }, { id: 'desc' }],
    });
    const secret = this.config.JWT_ACCESS_SECRET;
    return {
      items: rows.map((w) => ({
        id: w.id,
        state: w.consent as ClientWorksResponse['items'][number]['state'],
        specialistName: w.staff.displayName,
        salonName: w.location.name,
        serviceName: w.appointment.service.name,
        visitDate: instantToLocal(w.appointment.startAt.getTime(), w.location.timezone).date,
        url: photoLink(w.photoId!, undefined, secret),
        beforeUrl: w.photo!.copies.some((c) => c.kind === 'before')
          ? photoLink(w.photoId!, 'before', secret)
          : null,
        askedAt: w.askedAt!.toISOString(),
        answeredAt: w.answeredAt?.toISOString() ?? null,
      })),
    };
  }

  /** Yes, no, and both again later: the last answer counts from this moment. */
  async answer(personId: string, workId: string, agree: boolean): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM invib_work WHERE id = ${workId}::uuid FOR UPDATE`;
      const work = await tx.invibWork.findFirst({
        where: { id: workId, personId, consent: { not: 'draft' }, photoId: { not: null } },
        select: { consent: true, location: { select: { invibReview: true } } },
      });
      if (!work) throw notFound('Work');
      const same = agree ? ['given'] : ['refused', 'withdrawn'];
      if (same.includes(work.consent)) return;
      const now = new Date();
      await tx.invibWork.update({
        where: { id: workId },
        data: agree
          ? {
              consent: 'given',
              consentVersion: CONSENT_VERSION,
              answeredAt: now,
              approvedAt: work.location.invibReview ? null : now,
            }
          : {
              consent: work.consent === 'asked' ? 'refused' : 'withdrawn',
              answeredAt: now,
              approvedAt: null,
            },
      });
    });
  }

  // ── Everybody ─────────────────────────────────────────

  async feed(query: FeedQuery) {
    const { style, city, radiusKm, limit, latitude, longitude } = query;
    const near =
      latitude !== undefined && longitude !== undefined ? { latitude, longitude } : undefined;
    const and = placeScope({ near, radiusKm });
    if (style) and.push(Prisma.sql`w.style = ${style}`);
    if (city) and.push(Prisma.sql`lower(l.city) = lower(${city})`);
    const after = query.cursor ? readCursor(query.cursor) : null;
    if (after) {
      and.push(Prisma.sql`(w.approved_at, w.id) < (${after.at}::timestamptz, ${after.id}::uuid)`);
    }
    const rows = await this.prisma.$queryRaw<
      { id: string; photoId: string; width: number; height: number; at: Date }[]
    >`
      SELECT w.id::text AS id, w.photo_id::text AS "photoId", w.width, w.height, w.approved_at AS at
      FROM invib_work w
      JOIN photo p ON p.id = w.photo_id AND p.hidden_at IS NULL
      JOIN location l ON l.id = w.location_id AND l.online_booking_enabled
        AND ${openSql('booking')} AND ${openSql('invib')}
      JOIN staff_member s ON s.id = w.staff_id AND s.active
      WHERE w.consent = 'given' AND w.approved_at IS NOT NULL AND w.person_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM staff_service x JOIN service v ON v.id = x.service_id AND v.active
          WHERE x.staff_id = s.id)
        ${and.length ? Prisma.sql`AND ${Prisma.join(and, ' AND ')}` : Prisma.empty}
      ORDER BY w.approved_at DESC, w.id DESC LIMIT ${limit + 1}`;
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return {
      items: shown.map(picture),
      next: rows.length > limit && last ? cursorOf(last.at, last.id) : null,
    };
  }

  async work(id: string, { locale, latitude, longitude }: WorkQuery) {
    const one = await this.prisma.invibWork.findFirst({
      where: { ...PUBLIC_WORK, id },
      include: {
        photo: { select: { exampleServiceId: true, copies: { select: { kind: true } } } },
        staff: {
          select: {
            id: true,
            handle: true,
            displayName: true,
            photo: { select: { id: true } },
            services: { where: { service: { active: true } }, include: { service: true } },
          },
        },
        location: true,
      },
    });
    if (!one) throw notFound('Work');
    const { staff, location } = one;
    const [stars, others, similar] = await Promise.all([
      this.offers.stars([staff.id]),
      this.prisma.invibWork.findMany({
        where: { ...PUBLIC_WORK, staffId: staff.id, id: { not: id } },
        select: pictureFields,
        orderBy: [{ approvedAt: 'desc' }, { id: 'desc' }],
        take: OTHERS,
      }),
      this.similar(one),
    ]);
    const link = staff.services.find((s) => s.serviceId === one.photo!.exampleServiceId);
    const rating = stars.get(staff.id);
    const name = styleName(one.style, locale as Locale);
    return {
      ...picture(one),
      photoId: one.photoId!,
      url: photoLink(one.photoId!),
      beforeUrl: one.photo!.copies.some((c) => c.kind === 'before')
        ? photoLink(one.photoId!, 'before')
        : null,
      style: name ? { key: one.style!, name } : null,
      traits: traitNames(one.traits, locale as Locale),
      service: link
        ? {
            id: link.serviceId,
            name: link.service.name,
            durationMinutes: link.durationMinutes ?? link.service.durationMinutes,
            priceGrosze: link.priceGrosze ?? link.service.priceGrosze,
          }
        : null,
      specialist: {
        id: staff.id,
        handle: staff.handle ?? staff.id,
        name: staff.displayName,
        photoUrl: staff.photo && photoLink(staff.photo.id),
        rating: rating?.average ?? null,
        reviewCount: rating?.count ?? 0,
      },
      salon: {
        slug: location.slug,
        name: location.name,
        city: location.city,
        currency: location.currency,
        timezone: location.timezone,
        distanceKm:
          latitude !== undefined &&
          longitude !== undefined &&
          location.latitude !== null &&
          location.longitude !== null
            ? distanceKm(
                { latitude, longitude },
                { latitude: location.latitude, longitude: location.longitude },
              )
            : null,
      },
      others: others.map(picture),
      similar,
    };
  }

  /** In the same city: a work from the other end of the country is of no use. */
  private async similar(one: {
    staffId: string;
    style: string | null;
    location: { city: string };
  }) {
    if (!one.style) return [];
    const rows = await this.prisma.invibWork.findMany({
      where: {
        ...PUBLIC_WORK,
        style: one.style,
        staffId: { not: one.staffId },
        location: { city: { equals: one.location.city, mode: 'insensitive' } },
      },
      select: {
        ...pictureFields,
        photo: { select: { exampleService: true } },
        staff: { select: { displayName: true, services: true } },
        location: { select: { currency: true } },
      },
      orderBy: [{ approvedAt: 'desc' }, { id: 'desc' }],
      take: SIMILAR,
    });
    return rows.map((w) => {
      const service = w.photo!.exampleService;
      const own = w.staff.services.find((s) => s.serviceId === service?.id);
      return {
        ...picture(w),
        specialistName: w.staff.displayName,
        priceGrosze: service?.active && own ? (own.priceGrosze ?? service.priceGrosze) : null,
        currency: w.location.currency,
      };
    });
  }
}

const noAccount = () =>
  conflict('CLIENT_HAS_NO_ACCOUNT', 'The client has no account in the app to agree in');
const refusedNow = () => conflict('CLIENT_REFUSED', 'The client does not agree');

async function smallCopy(data: Uint8Array) {
  const small = await sharp(data)
    .resize(SMALL_WIDTH, undefined, { withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
  return { contentType: 'image/webp', data: new Uint8Array(small) };
}
