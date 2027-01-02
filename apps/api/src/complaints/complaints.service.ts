import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { AppException, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Locale, Prisma } from '../generated/prisma/client';
import { photoLink, PUBLIC_PHOTO } from '../invib/visible';
import { MailService } from '../mail/mail.service';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { PUBLIC_REVIEW_WHERE } from '../reviews/took-place';
import type {
  CaseListQuery,
  ContentDecision,
  DecisionInput,
  ReportInput,
  SalonReportInput,
} from './complaints.schemas';
import { caseOfToken, caseToken, renderNotice } from './notice';

const DAY_MS = 86_400_000;
/** Complaints of one person in 24 hours. */
export const REPORTS_A_DAY = 10;
/** Days to answer a decision. */
export const ANSWER_DAYS = 14;
const PAGE = 30;
/** As many complaints about one thing are listed; the number of all is given too. */
const LISTED_REPORTS = 20;

/** The salon's own pictures and works: not product cards, and not pictures of services. */
const REPORTABLE_PHOTO = {
  ...PUBLIC_PHOTO,
  staffId: null,
  catalogProductId: null,
  galleryCardId: null,
  drinkId: null,
  serviceId: null,
} satisfies Prisma.PhotoWhereInput;

const place = {
  select: { id: true, organizationId: true, name: true, city: true, timezone: true },
} as const;
const about = {
  photo: { select: { id: true, location: place, artist: { select: { userId: true } } } },
  review: {
    select: {
      id: true,
      rating: true,
      text: true,
      updatedAt: true,
      location: place,
      appointment: {
        select: { customer: { select: { email: true, locale: true, anonymizedAt: true } } },
      },
    },
  },
} satisfies Prisma.ContentCaseInclude;
type Case = Prisma.ContentCaseGetPayload<{ include: typeof about }>;

type Reporter = { reporterPersonId: string } | { reporterUserId: string };
type About = { photoId: string } | { reviewId: string };

const conflict = () =>
  new AppException(HttpStatus.CONFLICT, 'VERSION_CONFLICT', 'The complaint has changed. Reload it');

/** N23, N97: complaints about what everybody sees, all in one list, and what is decided. */
@Injectable()
export class ComplaintsService {
  private readonly logger = new Logger(ComplaintsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async add(personId: string, input: ReportInput): Promise<void> {
    const { reason, text, ...of } = input;
    if ('photoId' in of) {
      const photo = await this.prisma.photo.findFirst({
        where: { id: of.photoId, ...REPORTABLE_PHOTO },
        select: { id: true },
      });
      if (!photo) throw notFound('Photo');
    } else await this.publicReview(of.reviewId);
    await this.save({ reporterPersonId: personId }, of, { reason, text });
  }

  async addBySalon(
    m: MembershipContext,
    userId: string,
    locationId: string,
    { reviewId, ...why }: SalonReportInput,
  ): Promise<void> {
    await this.access.readable(m, locationId);
    await this.publicReview(reviewId, locationId);
    await this.save({ reporterUserId: userId }, { reviewId }, why);
  }

  private async publicReview(id: string, locationId?: string): Promise<void> {
    const review = await this.prisma.visitReview.findFirst({
      where: { id, locationId, ...PUBLIC_REVIEW_WHERE },
      select: { id: true },
    });
    if (!review) throw notFound('Review');
  }

  /** The same complaint again is the same one; a new one opens a kept case again. */
  private async save(
    by: Reporter,
    of: About,
    why: Pick<ReportInput, 'reason' | 'text'>,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if ('reporterPersonId' in by)
        await tx.$queryRaw`SELECT id FROM person WHERE id = ${by.reporterPersonId}::uuid FOR NO KEY UPDATE`;
      else
        await tx.$queryRaw`SELECT id FROM app_user WHERE id = ${by.reporterUserId}::uuid FOR NO KEY UPDATE`;
      if (await tx.contentReport.findFirst({ where: { ...by, ...of }, select: { id: true } }))
        return;
      const today = await tx.contentReport.count({
        where: { ...by, createdAt: { gt: new Date(Date.now() - DAY_MS) } },
      });
      if (today >= REPORTS_A_DAY) {
        throw new AppException(
          HttpStatus.TOO_MANY_REQUESTS,
          'RATE_LIMITED',
          'Too many complaints today',
        );
      }
      await tx.contentReport.create({ data: { ...by, ...of, ...why } });
      await tx.contentCase.createMany({ data: [of], skipDuplicates: true });
      await tx.contentCase.updateMany({
        where: { ...of, status: 'kept' },
        data: { status: 'open' },
      });
    });
  }

  // ── The platform administrator ───────────────────────

  async list({ decided, before }: CaseListQuery) {
    const rows = await this.prisma.contentCase.findMany({
      where: {
        status: { in: decided ? ['kept', 'hidden', 'closed'] : ['open', 'answered'] },
        ...(before ? { updatedAt: decided ? { lt: before } : { gt: before } } : {}),
      },
      include: about,
      // What waits longest first; of the decided, the latest.
      orderBy: { updatedAt: decided ? 'desc' : 'asc' },
      take: PAGE + 1,
    });
    const page = rows.slice(0, PAGE);
    return {
      items: await Promise.all(page.map((row) => this.toCase(row))),
      next: rows.length > PAGE ? page.at(-1)!.updatedAt.toISOString() : null,
    };
  }

  private async toCase(row: Case) {
    const where = row.photoId ? { photoId: row.photoId } : { reviewId: row.reviewId };
    const [count, reports] = await Promise.all([
      this.prisma.contentReport.count({ where }),
      this.prisma.contentReport.findMany({
        where,
        select: { reason: true, text: true, createdAt: true, reporterUserId: true },
        orderBy: { id: 'desc' },
        take: LISTED_REPORTS,
      }),
    ]);
    const location = (row.photo ?? row.review)!.location;
    return {
      id: row.id,
      kind: row.photo ? ('photo' as const) : ('review' as const),
      status: row.status,
      updatedAt: row.updatedAt.toISOString(),
      salonName: location.name,
      city: location.city,
      // The administrator also sees what is hidden.
      photoUrl: row.photo && photoLink(row.photo.id, undefined, this.config.JWT_ACCESS_SECRET),
      rating: row.review?.rating ?? null,
      text: row.review?.text ?? null,
      count,
      // Who complained is not shown: the salon or a client is enough to decide.
      reports: reports.map(({ reporterUserId, createdAt, ...report }) => ({
        ...report,
        createdAt: createdAt.toISOString(),
        by: reporterUserId ? ('salon' as const) : ('client' as const),
      })),
      reason: row.reason,
      note: row.note,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      notified: row.notifiedAt !== null,
      answerUntil: row.answerUntil?.toISOString() ?? null,
      answer: row.answer,
    };
  }

  /**
   * Keep or hide. Hiding deletes nothing: the photo or the review leaves every public page, the
   * salon or the author gets the reason and 14 days to answer, and after the answer the same
   * decision is made once more, for good. The same decision again only sends an unsent letter.
   */
  async decide(actorUserId: string, id: string, input: DecisionInput) {
    const row = await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM content_case WHERE id = ${id}::uuid FOR UPDATE`;
      if (!locked) throw notFound('Complaint');
      const current = await tx.contentCase.findUniqueOrThrow({ where: { id }, include: about });
      const { status } = current;
      if (input.hide ? status === 'hidden' || status === 'closed' : status === 'kept')
        return current;
      if (current.updatedAt.toISOString() !== new Date(input.seen).toISOString()) throw conflict();
      const now = new Date();
      const next =
        input.hide && status === 'answered'
          ? { status: 'closed' as const }
          : input.hide
            ? {
                status: 'hidden' as const,
                reason: input.reason,
                note: input.note ?? null,
                notifiedAt: null,
                answerUntil: new Date(now.getTime() + ANSWER_DAYS * DAY_MS),
                answer: null,
                answeredAt: null,
              }
            : { status: 'kept' as const };
      const hiddenAt = input.hide ? now : null;
      if (current.photoId) {
        await tx.photo.update({ where: { id: current.photoId }, data: { hiddenAt } });
      } else {
        await tx.visitReview.update({
          where: { id: current.reviewId! },
          // Not an edit of the review.
          data: { hiddenAt, updatedAt: current.review!.updatedAt },
        });
      }
      await this.audit.record(
        {
          actorUserId,
          action: 'content.decided',
          entityType: 'content_case',
          entityId: id,
          metadata: { status: next.status, previousStatus: status },
        },
        tx,
      );
      return tx.contentCase.update({
        where: { id },
        data: { ...next, decidedAt: now },
        include: about,
      });
    });
    if (row.status === 'hidden' && !row.notifiedAt) await this.notify(row);
    return this.toCase(
      await this.prisma.contentCase.findUniqueOrThrow({ where: { id }, include: about }),
    );
  }

  /** The letter; one that did not go out is sent by the same decision made again. */
  private async notify(row: Case): Promise<void> {
    const to = await this.recipients(row);
    const location = (row.photo ?? row.review)!.location;
    const token = caseToken(this.config.JWT_ACCESS_SECRET, row.id);
    const sent = await Promise.allSettled(
      to.map(({ email, locale }) =>
        this.mail.sendWithDeadline(
          {
            to: email,
            ...renderNotice(locale, {
              kind: row.photo ? 'photo' : 'review',
              salonName: location.name,
              timezone: location.timezone,
              reason: row.reason!,
              note: row.note,
              until: row.answerUntil!,
              link: `${this.config.APP_WEB_URL}/${locale}/content/${token}`,
            }),
          },
          { idempotencyKey: `content-case:${row.id}:${row.decidedAt!.getTime()}:${email}` },
        ),
      ),
    );
    const failed = sent.filter((one) => one.status === 'rejected').length;
    if (failed) this.logger.error(`${failed} letters about content case ${row.id} did not go out`);
    if (!to.length || failed) return;
    // `updatedAt` is the version of the decision and stays.
    await this.prisma.contentCase.update({
      where: { id: row.id },
      data: { notifiedAt: new Date(), updatedAt: row.updatedAt },
    });
  }

  /** The author of the review; of a photo, who runs the salon, and the specialist of the work. */
  private async recipients(row: Case): Promise<{ email: string; locale: Locale }[]> {
    if (row.review) {
      const author = row.review.appointment.customer;
      return author?.email && !author.anonymizedAt
        ? [{ email: author.email, locale: author.locale }]
        : [];
    }
    const { location, artist } = row.photo!;
    const members = await this.prisma.membership.findMany({
      where: {
        organizationId: location.organizationId,
        status: 'active',
        OR: [
          { role: 'owner' },
          { role: 'manager', locations: { some: { locationId: location.id } } },
          ...(artist?.userId ? [{ userId: artist.userId }] : []),
        ],
      },
      select: { user: { select: { email: true, locale: true } } },
    });
    return members.flatMap(({ user }) =>
      user.email ? [{ email: user.email, locale: user.locale }] : [],
    );
  }

  // ── The salon or the author, by the link from the letter ─────────────

  async decision(token: string): Promise<ContentDecision> {
    return this.toDecision(await this.byToken(token));
  }

  async answer(token: string, text: string): Promise<ContentDecision> {
    const { id } = await this.byToken(token);
    // Until the platform decides, the answer may be changed.
    const { count } = await this.prisma.contentCase.updateMany({
      where: { id, status: { in: ['hidden', 'answered'] }, answerUntil: { gt: new Date() } },
      data: { status: 'answered', answer: text, answeredAt: new Date() },
    });
    if (!count)
      throw new AppException(HttpStatus.CONFLICT, 'ANSWER_CLOSED', 'It is too late to answer');
    return this.decision(token);
  }

  private async byToken(token: string): Promise<Case> {
    const id = caseOfToken(this.config.JWT_ACCESS_SECRET, token);
    const row = id && (await this.prisma.contentCase.findUnique({ where: { id }, include: about }));
    if (!row || !row.reason) throw notFound('Decision');
    return row;
  }

  private toDecision(row: Case): ContentDecision {
    return {
      kind: row.photo ? 'photo' : 'review',
      // Opened by a new complaint: visible as before.
      status: row.status === 'open' ? 'kept' : row.status,
      salonName: (row.photo ?? row.review)!.location.name,
      photoUrl: row.photo && photoLink(row.photo.id, undefined, this.config.JWT_ACCESS_SECRET),
      text: row.review?.text ?? null,
      reason: row.reason!,
      note: row.note,
      answerUntil: row.answerUntil!.toISOString(),
      canAnswer:
        (row.status === 'hidden' || row.status === 'answered') &&
        row.answerUntil!.getTime() > Date.now(),
      answer: row.answer,
    };
  }
}
