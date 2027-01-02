import { safeError } from '../common/safe-error';
import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { Request } from 'express';
import { AppException, notFound } from '../common/app-exception';
import { hashToken } from '../common/crypto';
import type { MembershipContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Appointment, Prisma, VisitPhoto } from '../generated/prisma/client';
import { photoLink, PUBLIC_PHOTO, SHOWN_WORK } from '../invib/visible';
import { PrismaService } from '../prisma/prisma.service';
import { resizePhoto } from '../scheduling/photos.service';
import { PhotoLinks } from './photo-links';
import { ResultPhotosService } from './result-photos.service';
import { AppointmentsService } from './appointments.service';
import type { VisitPhotoListResponse, VisitPhotoResponse } from './visit-photos.responses';

/** "Pokaż, co chcesz": at most this many photos per visit. */
export const MAX_VISIT_PHOTOS = 3;
/** Photos are deleted this many days after the visit ends. */
export const KEEP_DAYS = 90;
const DAY_MS = 86_400_000;
const EVERY_MS = 60 * 60_000;

// Signed URLs and lists must stop working even between hourly cleanup runs.
const dueForDeletion = (now: number): Prisma.AppointmentWhereInput => ({
  OR: [
    { endAt: { lte: new Date(now - KEEP_DAYS * DAY_MS) } },
    { status: { in: ['expired', 'cancelled'] } },
    { status: 'held', OR: [{ holdExpiresAt: null }, { holdExpiresAt: { lte: new Date(now) } }] },
  ],
});

const fields = {
  id: true,
  contentType: true,
  sizeBytes: true,
  createdAt: true,
} as const;
type PhotoRow = Pick<VisitPhoto, 'id' | 'contentType' | 'sizeBytes' | 'createdAt'>;

export const visiblePhotoRows = (appointmentId?: string) =>
  ({
    where: { appointmentId, appointment: { NOT: dueForDeletion(Date.now()) } },
    select: { ...fields, locationId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  }) satisfies Prisma.VisitPhotoFindManyArgs;

const notAsked = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'PHOTOS_NOT_ASKED',
    'The salon does not ask for example photos for this service',
  );
const tooMany = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'TOO_MANY_PHOTOS',
    `At most ${MAX_VISIT_PHOTOS} photos per visit`,
  );
const holdExpired = (): AppException =>
  new AppException(HttpStatus.GONE, 'HOLD_EXPIRED', 'The time is no longer held: pick it again');
const tooLate = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'TOO_LATE_TO_CHANGE',
    'The visit has started: the photos can no longer be changed',
  );

/**
 * Task 80b: example photos the client adds when booking ("Pokaż, co chcesz"), for services
 * where the salon switched it on. Added to the hold (with its token), so they come with the
 * confirmed visit; the specialist sees them like the visit note; the client can remove them
 * by the visit link until the visit starts. Deleted 90 days after the visit, at once for
 * holds never confirmed and cancelled visits, and when the client's data is erased.
 * The pictures are served by signed links valid for an hour, so <img> works without a header.
 */
@Injectable()
export class VisitPhotosService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('VisitPhotos');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly appointments: AppointmentsService,
    private readonly links: PhotoLinks,
    private readonly results: ResultPhotosService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.config.OUTBOX_POLL_MS > 0) {
      this.timer = setInterval(() => void this.tick(), EVERY_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    try {
      const removed = await this.purge();
      if (removed > 0) this.logger.log(`Deleted ${removed} old visit photos`);
    } catch (error) {
      this.logger.error('Visit photo purge failed', safeError(error));
    }
  }

  // ── While booking (the hold) ──────────────────────────

  async addToHold(holdId: string, holdToken: string, req: Request): Promise<VisitPhotoResponse> {
    const hold = await this.activeHold(holdId, holdToken);
    const count = await this.prisma.visitPhoto.count({ where: { appointmentId: hold.id } });
    if (count >= MAX_VISIT_PHOTOS) throw tooMany();
    const image = await resizePhoto(req, 1600);
    const photo = await this.prisma.$transaction(async (tx) => {
      // Only lock after receiving the body. The hold may have changed during the upload.
      await tx.$queryRaw`SELECT id FROM appointment WHERE id=${hold.id}::uuid FOR UPDATE`;
      await this.activeHold(holdId, holdToken, tx);
      const again = await tx.visitPhoto.count({ where: { appointmentId: hold.id } });
      if (again >= MAX_VISIT_PHOTOS) throw tooMany();
      return tx.visitPhoto.create({
        data: {
          appointmentId: hold.id,
          locationId: hold.locationId,
          ...image,
        },
        select: fields,
      });
    });
    return this.toResponse(photo);
  }

  async listForHold(holdId: string, holdToken: string): Promise<VisitPhotoListResponse> {
    const hold = await this.activeHold(holdId, holdToken);
    return { items: await this.list(hold.id), deleteAfter: null };
  }

  async removeFromHold(holdId: string, holdToken: string, photoId: string): Promise<void> {
    const hold = await this.activeHold(holdId, holdToken);
    const removed = await this.prisma.visitPhoto.deleteMany({
      where: { id: photoId, appointmentId: hold.id },
    });
    if (removed.count !== 1) throw notFound('Photo');
  }

  // ── The client's visit link ───────────────────────────

  async listByManageToken(token: string): Promise<VisitPhotoListResponse> {
    const visit = await this.byManageToken(token);
    return { items: await this.list(visit.id), deleteAfter: this.deleteAfter(visit) };
  }

  /** Until the visit starts; after that the specialist may still need them. */
  async removeByManageToken(token: string, photoId: string): Promise<void> {
    await this.removeFromVisit(await this.byManageToken(token), photoId);
  }

  // ── The signed-in client ("My visits" in the app) ─────

  /** Task 80j: the photos of one of the client's visits (the caller checks it is theirs). */
  async listForVisit(visit: Pick<Appointment, 'id' | 'endAt'>): Promise<VisitPhotoListResponse> {
    return { items: await this.list(visit.id), deleteAfter: this.deleteAfter(visit) };
  }

  /** Removes a photo of the client's own visit, until the visit starts (409 TOO_LATE_TO_CHANGE). */
  async removeFromVisit(
    visit: Pick<Appointment, 'id' | 'status' | 'startAt'>,
    photoId: string,
  ): Promise<void> {
    if (visit.status !== 'confirmed' || Date.now() >= visit.startAt.getTime()) throw tooLate();
    const removed = await this.prisma.visitPhoto.deleteMany({
      where: { id: photoId, appointmentId: visit.id },
    });
    const example =
      !removed.count &&
      (await this.prisma.appointment.updateMany({
        where: { id: visit.id, exampleWork: { is: { photoId } } },
        data: { exampleWorkId: null },
      }));
    if (!removed.count && !(example && example.count)) throw notFound('Photo');
  }

  // ── The salon ─────────────────────────────────────────

  /** Whoever may see the visit (and its note) sees its photos. */
  async listForStaff(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<VisitPhotoListResponse> {
    const visit = await this.appointments.visible(m, userId, locationId, appointmentId);
    return { items: await this.list(visit.id), deleteAfter: this.deleteAfter(visit) };
  }

  // ── The picture by its signed link ────────────────────

  signedUrl(photoId: string, now = Date.now()): string {
    return this.links.url('visit-photo', photoId, now);
  }

  /** A downloaded JSON file has no base URL to resolve a relative path against. */
  exportPhoto(p: PhotoRow): VisitPhotoResponse {
    const photo = this.toResponse(p);
    return { ...photo, url: new URL(photo.url, this.config.APP_WEB_URL).href };
  }

  async file(photoId: string, exp: string, sig: string): Promise<VisitPhoto> {
    this.links.verify('visit-photo', photoId, exp, sig);
    const photo = await this.prisma.visitPhoto.findUnique({
      where: { id: photoId, appointment: { NOT: dueForDeletion(Date.now()) } },
    });
    if (!photo) throw notFound('Photo');
    return photo;
  }

  // ── Deleting ──────────────────────────────────────────

  /**
   * Deletes the photos of visits that ended 90 days ago, of holds that were never confirmed
   * and of cancelled visits. Salon results have a separate 24-month retention policy.
   */
  async purge(now = Date.now()): Promise<number> {
    const result = await this.prisma.visitPhoto.deleteMany({
      where: { appointment: dueForDeletion(now) },
    });
    return result.count + (await this.results.purge(now));
  }

  // ── Helpers ───────────────────────────────────────────

  private toResponse(p: PhotoRow): VisitPhotoResponse {
    return {
      id: p.id,
      url: this.signedUrl(p.id),
      contentType: p.contentType,
      sizeBytes: p.sizeBytes,
      createdAt: p.createdAt.toISOString(),
    };
  }

  private async list(appointmentId: string): Promise<VisitPhotoResponse[]> {
    const rows = await this.prisma.visitPhoto.findMany(visiblePhotoRows(appointmentId));
    // N24: the work from InVib the client booked from, as long as everybody may see it.
    const visit = await this.prisma.appointment.findFirst({
      where: {
        id: appointmentId,
        NOT: dueForDeletion(Date.now()),
        exampleWork: { is: { ...SHOWN_WORK, photo: { is: PUBLIC_PHOTO } } },
      },
      select: { exampleWork: { select: { photo: { select: fields } } } },
    });
    const example = visit?.exampleWork?.photo;
    return [
      ...(example ? [{ ...this.toResponse(example), url: photoLink(example.id) }] : []),
      ...rows.map((p) => this.toResponse(p)),
    ];
  }

  private deleteAfter(visit: Pick<Appointment, 'endAt'>): string {
    return new Date(visit.endAt.getTime() + KEEP_DAYS * DAY_MS).toISOString();
  }

  private async activeHold(
    holdId: string,
    holdToken: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const hold = await db.appointment.findFirst({
      where: { id: holdId, holdTokenHash: hashToken(String(holdToken ?? '')) },
      include: { service: { select: { wishPhotos: true } } },
    });
    if (!hold) throw notFound('Hold');
    if (
      hold.status !== 'held' ||
      !hold.holdExpiresAt ||
      hold.holdExpiresAt.getTime() <= Date.now()
    ) {
      throw holdExpired();
    }
    if (!hold.service.wishPhotos) throw notAsked();
    return hold;
  }

  private async byManageToken(token: string): Promise<Appointment> {
    const access = await this.prisma.appointmentAccessToken.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { appointment: true },
    });
    if (!access || access.expiresAt.getTime() <= Date.now()) throw notFound('Appointment');
    return access.appointment;
  }
}
