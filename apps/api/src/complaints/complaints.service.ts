import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException, notFound } from '../common/app-exception';
import { PUBLIC_PHOTO } from '../invib/visible';
import { PrismaService } from '../prisma/prisma.service';
import type { ReportInput } from './complaints.schemas';

const DAY_MS = 86_400_000;
/** Complaints of one person in 24 hours. */
export const REPORTS_A_DAY = 10;

/** N23: complaints about what everybody sees, all in one list. */
@Injectable()
export class ComplaintsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The same complaint again is the same one. */
  async add(personId: string, { photoId, reason, text }: ReportInput): Promise<void> {
    const photo = await this.prisma.photo.findFirst({
      where: { id: photoId, ...PUBLIC_PHOTO },
      select: { id: true },
    });
    if (!photo) throw notFound('Photo');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM person WHERE id = ${personId}::uuid FOR NO KEY UPDATE`;
      const same = { photoId_reporterPersonId: { photoId, reporterPersonId: personId } };
      if (await tx.contentReport.findUnique({ where: same, select: { id: true } })) return;
      const today = await tx.contentReport.count({
        where: { reporterPersonId: personId, createdAt: { gt: new Date(Date.now() - DAY_MS) } },
      });
      if (today >= REPORTS_A_DAY) {
        throw new AppException(
          HttpStatus.TOO_MANY_REQUESTS,
          'RATE_LIMITED',
          'Too many complaints today',
        );
      }
      await tx.contentReport.create({
        data: { photoId, reporterPersonId: personId, reason, text },
      });
    });
  }
}
