import { publicationAllowed } from '../common/platform-access';
import sharp from 'sharp';
import { ownWork, ownWorkFields } from './profile-photos.schemas';
import { isSigned, photoLink, PUBLIC_PHOTO } from '../invib/visible';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import type { PhotoResponse } from '../common/system.responses';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { PhotoCopyKind, Prisma } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';

/** The web app shrinks pictures before sending; this is a safety limit, not the usual size. */
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
/** Photos in a salon's gallery (staff portraits are counted separately, one each). */
export const MAX_SALON_PHOTOS = 10;

export type { PhotoResponse } from '../common/system.responses';

export const photoUrl = (id: string): string => `/v1/public/photos/${id}`;

export const salonGallery = {
  staffId: null,
  catalogProductId: null,
  galleryCardId: null,
  staged: false,
  drinkId: null,
  serviceId: null,
  artistId: null,
} as const;

/** N97: the gallery as everybody sees it. */
export const publicGallery = { ...salonGallery, hiddenAt: null } as const;

const photoFields = { id: true, contentType: true, sizeBytes: true, createdAt: true } as const;

const toPhoto = (p: {
  id: string;
  contentType: string;
  sizeBytes: number;
  createdAt: Date;
}): PhotoResponse => ({
  id: p.id,
  url: photoUrl(p.id),
  contentType: p.contentType,
  sizeBytes: p.sizeBytes,
  createdAt: p.createdAt.toISOString(),
});

const tooLarge = (limit: number): AppException =>
  new AppException(
    HttpStatus.PAYLOAD_TOO_LARGE,
    'PHOTO_TOO_LARGE',
    `A photo may be at most ${limit / 1024 / 1024} MB`,
  );

const unsupported = (): AppException =>
  new AppException(
    HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    'UNSUPPORTED_PHOTO',
    'Send the picture itself (JPEG, PNG or WebP) as the request body',
  );

/** The real type of a picture, from its first bytes; null for anything else (HTML, SVG, PDF…). */
export function detectImageType(
  bytes: Uint8Array,
): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  const starts = (sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);
  if (bytes.length >= 3 && starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (bytes.length >= 8 && starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    starts([0x52, 0x49, 0x46, 0x46]) &&
    starts([0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Reads the uploaded picture from the request body (sent as is, Content-Type image/*),
 * stopping as soon as it is larger than the limit.
 */
export async function readImageBody(
  req: Request,
  limit = MAX_PHOTO_BYTES,
): Promise<{ bytes: Buffer; type: string }> {
  if (!/^image\//i.test(req.headers['content-type'] ?? '')) throw unsupported();
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) throw tooLarge(limit);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw tooLarge(limit);
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const type = detectImageType(bytes);
  if (!type) throw unsupported();
  return { bytes, type };
}

// Sharp's metadata() omits some fields (e.g. JPEG comments). Only pass through
// simple images with no metadata blocks, so clean thumbnails avoid a lossy encode.
function hasOnlyImageData(bytes: Buffer, type: string): boolean {
  if (type === 'image/jpeg') {
    // APP0–APP15, COM, or data after the end-of-image marker.
    return (
      !/\xff[\xe0-\xef\xfe]/.test(bytes.toString('latin1')) &&
      bytes.indexOf(Buffer.from([0xff, 0xd9])) === bytes.length - 2
    );
  }
  if (type === 'image/webp') {
    // A single VP8 or VP8L chunk, including its optional padding byte.
    if (bytes.length < 20 || !['VP8 ', 'VP8L'].includes(bytes.toString('latin1', 12, 16)))
      return false;
    const size = bytes.readUInt32LE(16);
    return 20 + size + (size % 2) === bytes.length;
  }
  if (type === 'image/png') {
    // Only the header, compressed pixels and end marker. Re-encode ancillary chunks.
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const chunk = bytes.toString('latin1', offset + 4, offset + 8);
      const size = bytes.readUInt32BE(offset);
      offset += size + 12;
      if (chunk === 'IEND') return size === 0 && offset === bytes.length;
      if (chunk !== 'IHDR' && chunk !== 'IDAT') return false;
    }
  }
  return false;
}

export async function preparePhoto(
  photo: { bytes: Buffer; type: string },
  {
    limit = MAX_PHOTO_BYTES,
    side,
    square = false,
  }: { limit?: number; side?: number; square?: boolean } = {},
) {
  const { bytes, type } = photo;
  try {
    const source = sharp(bytes, { limitInputPixels: 40_000_000 });
    const { width, height } = await source.metadata();
    if (!square && (!side || (width <= side && height <= side)) && hasOnlyImageData(bytes, type)) {
      // Validate before replacing an existing picture. Catalog originals can be large.
      if (!side) source.resize(1, 1);
      await source.raw().toBuffer();
      return photo;
    }
    const image = source.autoOrient();
    if (side)
      image.resize(side, side, { fit: square ? 'cover' : 'inside', withoutEnlargement: !square });
    if (square) image.webp({ quality: 82 });
    // Sharp applies the orientation to the pixels and strips metadata by default.
    const { data, info } = await image.toBuffer({ resolveWithObject: true });
    if (data.length > limit) throw tooLarge(limit);
    return { bytes: data, type: `image/${info.format}` };
  } catch (error) {
    if (error instanceof AppException) throw error;
    throw unsupported();
  }
}

/** Catalog photos retain their full resolution. */
export async function readOriginalPhoto(req: Request) {
  return preparePhoto(await readImageBody(req));
}

export async function resizePhoto(req: Request, side: number, square = false) {
  const { bytes, type } = await preparePhoto(await readImageBody(req), { side, square });
  return { data: new Uint8Array(bytes), sizeBytes: bytes.length, contentType: type };
}

/**
 * Salon gallery and staff portraits. Reads: any member with access; writes: owner or manager.
 * Task Q3: a product card's picture (`catalogProductId`) is stored here too but never counts as
 * a salon photo — see ../shop/shop.service.ts.
 */
@Injectable()
export class PhotosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async profile(m: MembershipContext, locationId: string) {
    const loc = await this.access.readable(m, locationId);
    const [salon, services, staff] = await Promise.all([
      this.prisma.photo.count({ where: { locationId, ...salonGallery } }),
      this.prisma.service.findMany({
        where: { locationId, active: true },
        select: { priceGrosze: true, image: { select: { id: true } } },
      }),
      this.prisma.staffMember.findMany({
        where: { locationId, active: true },
        select: {
          photo: { select: { id: true } },
          _count: { select: { workingHours: true, portfolio: true } },
        },
      }),
    ]);
    return {
      cover: salon > 0,
      salon: salon >= 3,
      description: !!loc.description?.trim(),
      address:
        !!loc.addressLine.trim() &&
        !!loc.city.trim() &&
        loc.latitude !== null &&
        loc.longitude !== null,
      hours: staff.some((s) => s._count.workingHours > 0),
      services: services.some((s) => s.priceGrosze > 0),
      portraits: staff.length > 0 && staff.every((s) => !!s.photo),
      images: services.length > 0 && services.every((s) => !!s.image),
      portfolio: staff.some((s) => s._count.portfolio > 0),
    };
  }

  async order(m: MembershipContext, locationId: string, ids: string[]) {
    await this.access.writable(m, locationId, 'manageSettings');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM location WHERE id=${locationId}::uuid FOR UPDATE`;
      const rows = await tx.photo.findMany({
        where: { locationId, ...salonGallery },
        select: { id: true },
      });
      const unique = new Set(ids);
      if (
        ids.length !== rows.length ||
        unique.size !== rows.length ||
        rows.some((p) => !unique.has(p.id))
      )
        throw new AppException(409, 'VERSION_CONFLICT', 'Gallery changed');
      for (const [position, id] of ids.entries())
        await tx.photo.update({ where: { id }, data: { position } });
    });
  }

  async serviceImage(m: MembershipContext, locationId: string, serviceId: string, req?: Request) {
    await this.access.writable(m, locationId, 'manageServices');
    const data = req ? await resizePhoto(req, 640, true) : null;
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM service WHERE id=${serviceId}::uuid AND location_id=${locationId}::uuid FOR UPDATE`;
      if (!locked.length) throw notFound('Service');
      await tx.photo.deleteMany({ where: { locationId, serviceId } });
      if (data) await tx.photo.create({ data: { locationId, serviceId, ...data } });
    });
  }

  async portfolio(m: MembershipContext, locationId: string, artistId: string) {
    await this.access.readable(m, locationId);
    await this.findStaff(locationId, artistId);
    const rows = await this.prisma.photo.findMany({
      where: { locationId, artistId },
      select: ownWorkFields,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ownWork(row, this.config.JWT_ACCESS_SECRET));
  }

  /** N22: the works of the whole team at once; the salon's own list, not a second storage. */
  async teamPortfolio(m: MembershipContext, userId: string, locationId: string) {
    await this.access.readable(m, locationId);
    const staff = await this.prisma.staffMember.findMany({
      where: { locationId, OR: [{ active: true }, { portfolio: { some: {} } }] },
      select: {
        id: true,
        displayName: true,
        active: true,
        userId: true,
        photo: { select: { id: true } },
        portfolio: { select: ownWorkFields, orderBy: { createdAt: 'asc' } },
      },
      orderBy: [{ active: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    return staff.map((s) => ({
      staffId: s.id,
      name: s.displayName,
      photoUrl: s.photo && photoUrl(s.photo.id),
      active: s.active,
      editable: m.role !== 'staff' || s.userId === userId,
      works: s.portfolio.map((row) => ownWork(row, this.config.JWT_ACCESS_SECRET)),
    }));
  }

  async editPortfolio(
    m: MembershipContext,
    userId: string,
    locationId: string,
    artistId: string,
    change: { remove: string } | { req: Request; caption: string; serviceId: string },
  ) {
    await this.access.readable(m, locationId);
    const staff = await this.prisma.staffMember.findFirst({
      where: { locationId, id: artistId },
      select: { userId: true },
    });
    if (!staff) throw notFound('Staff');
    if (m.role === 'staff' && staff.userId !== userId) throw forbidden();
    const data = 'req' in change ? await resizePhoto(change.req, 1600) : null;
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        { user_id: string | null; left_at: Date | null }[]
      >`SELECT user_id, left_at FROM staff_member WHERE id=${artistId}::uuid AND location_id=${locationId}::uuid FOR UPDATE`;
      if (!locked[0]) throw notFound('Staff');
      if (m.role === 'staff' && locked[0].user_id !== userId) throw forbidden();
      if (locked[0].left_at && !('remove' in change)) throw forbidden();
      if ('remove' in change) {
        if (
          !(await tx.photo.deleteMany({ where: { locationId, artistId, id: change.remove } })).count
        )
          throw notFound('Photo');
        return;
      }
      if (!(await publicationAllowed(tx, locationId, 'invib'))) throw forbidden();
      if (
        !(await tx.service.findFirst({
          where: { id: change.serviceId, locationId, staff: { some: { staffId: artistId } } },
          select: { id: true },
        }))
      )
        throw notFound('Service');
      if ((await tx.photo.count({ where: { locationId, artistId } })) >= 20)
        throw new AppException(409, 'PORTFOLIO_FULL', 'Up to 20 work examples per specialist');
      await tx.photo.create({
        data: {
          locationId,
          artistId,
          caption: change.caption,
          exampleServiceId: change.serviceId,
          ...data!,
        },
      });
    });
  }

  async drinkPhoto(m: MembershipContext, locationId: string, drinkId: string, req?: Request) {
    await this.access.writable(m, locationId, 'manageSettings');
    const drink = await this.prisma.locationDrink.findFirst({ where: { id: drinkId, locationId } });
    if (!drink) throw notFound('Drink');
    let data: Buffer | undefined;
    if (req) {
      const { bytes, type } = await readImageBody(req, 2 * 1024 * 1024);
      if (type !== 'image/jpeg' && type !== 'image/webp') throw unsupported();
      try {
        data = await sharp(bytes, { limitInputPixels: 40_000_000 })
          .autoOrient()
          .resize(256, 256, { fit: 'cover', position: 'centre' })
          .webp()
          .toBuffer();
      } catch {
        throw unsupported();
      }
    }
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM location_drink WHERE id = ${drinkId}::uuid AND location_id = ${locationId}::uuid FOR UPDATE`;
      if (!locked.length) throw notFound('Drink');
      await tx.photo.deleteMany({ where: { locationId, drinkId } });
      if (!data) return;
      return toPhoto(
        await tx.photo.create({
          data: {
            locationId,
            drinkId,
            contentType: 'image/webp',
            sizeBytes: data.length,
            data: new Uint8Array(data),
          },
          select: photoFields,
        }),
      );
    });
  }

  async listSalonPhotos(m: MembershipContext, locationId: string): Promise<PhotoResponse[]> {
    await this.access.readable(m, locationId);
    const photos = await this.prisma.photo.findMany({
      where: { locationId, ...salonGallery },
      select: { ...photoFields, hiddenAt: true },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    // N97: one hidden after a complaint is seen here only.
    return photos.map((p) => ({
      ...toPhoto(p),
      ...(p.hiddenAt && { url: photoLink(p.id, undefined, this.config.JWT_ACCESS_SECRET) }),
    }));
  }

  async addSalonPhoto(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    req: Request,
  ): Promise<PhotoResponse> {
    await this.access.writable(m, locationId, 'manageSettings');
    const count = await this.prisma.photo.count({
      where: { locationId, ...salonGallery },
    });
    if (count >= MAX_SALON_PHOTOS) throw tooMany();
    const image = await resizePhoto(req, 1600);
    const photo = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM location WHERE id=${locationId}::uuid FOR UPDATE`;
      const gallery = await tx.photo.aggregate({
        where: { locationId, ...salonGallery },
        _count: true,
        _max: { position: true },
      });
      if (gallery._count >= MAX_SALON_PHOTOS) throw tooMany();
      const created = await tx.photo.create({
        data: { locationId, ...image, position: (gallery._max.position ?? -1) + 1 },
        select: photoFields,
      });
      await this.record(tx, m, actorUserId, 'photo.added', 'photo', created.id);
      return created;
    });
    return toPhoto(photo);
  }

  async removeSalonPhoto(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    photoId: string,
  ): Promise<void> {
    await this.access.writable(m, locationId, 'manageSettings');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM location WHERE id=${locationId}::uuid FOR UPDATE`;
      const result = await tx.photo.deleteMany({
        where: { id: photoId, locationId, ...salonGallery },
      });
      if (result.count !== 1) throw notFound('Photo');
      await this.record(tx, m, actorUserId, 'photo.removed', 'photo', photoId);
    });
  }

  /** Replaces the staff member's portrait; the old picture (and its link) is gone. */
  async setStaffPhoto(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    staffId: string,
    req: Request,
  ): Promise<PhotoResponse> {
    await this.access.writable(m, locationId, 'manageTeam');
    await this.findStaff(locationId, staffId);
    const image = await resizePhoto(req, 1600);
    const photo = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM staff_member WHERE id=${staffId}::uuid AND location_id=${locationId}::uuid FOR UPDATE
      `;
      if (!locked.length) throw notFound('Staff member');
      await tx.photo.deleteMany({ where: { staffId, locationId } });
      const created = await tx.photo.create({
        data: {
          locationId,
          staffId,
          ...image,
        },
        select: photoFields,
      });
      await this.record(tx, m, actorUserId, 'staff.photo_set', 'staff_member', staffId);
      return created;
    });
    return toPhoto(photo);
  }

  async removeStaffPhoto(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    staffId: string,
  ): Promise<void> {
    await this.access.writable(m, locationId, 'manageTeam');
    await this.findStaff(locationId, staffId);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.photo.deleteMany({ where: { staffId } });
      if (result.count !== 1) throw notFound('Photo');
      await this.record(tx, m, actorUserId, 'staff.photo_removed', 'staff_member', staffId);
    });
  }

  /** The picture itself, for the public link. */
  /**
   * A picture, or a copy of it. Without a signature only what everybody may see; whether it may be
   * kept long depends on whether it can be taken back.
   */
  async file(
    photoId: string,
    { copy, exp, sig }: { copy?: PhotoCopyKind; exp?: string; sig?: string } = {},
  ): Promise<{ contentType: string; data: Uint8Array; cache: 'year' | 'fresh' | 'none' }> {
    const signed = sig !== undefined && isSigned(this.config.JWT_ACCESS_SECRET, photoId, exp, sig);
    const photo = await this.prisma.photo.findFirst({
      where: { id: photoId, ...(signed ? { staged: false } : PUBLIC_PHOTO) },
      select: {
        contentType: true,
        data: !copy,
        artistId: true,
        copies: copy ? { where: { kind: copy }, select: { contentType: true, data: true } } : false,
      },
    });
    // The whole photo stands in for a small copy that was never made.
    const file = copy ? photo?.copies?.[0] : photo;
    if (!photo || !file) {
      if (photo && copy === 'small') return this.file(photoId, { exp, sig });
      throw notFound('Photo');
    }
    return {
      contentType: file.contentType,
      data: file.data,
      cache: signed ? 'none' : photo.artistId ? 'fresh' : 'year',
    };
  }

  private async findStaff(locationId: string, staffId: string): Promise<void> {
    const staff = await this.prisma.staffMember.findFirst({
      where: { id: staffId, locationId },
      select: { id: true },
    });
    if (!staff) throw notFound('Staff member');
  }

  private record(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    actorUserId: string,
    action: string,
    entityType: string,
    entityId: string,
  ): Promise<void> {
    return this.audit.record(
      { organizationId: m.organizationId, actorUserId, action, entityType, entityId },
      tx,
    );
  }
}

const tooMany = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'TOO_MANY_PHOTOS',
    `A salon may have at most ${MAX_SALON_PHOTOS} photos. Remove one first`,
  );
