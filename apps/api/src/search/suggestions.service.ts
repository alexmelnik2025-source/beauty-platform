import { openSql } from '../common/platform-access';
import { Injectable } from '@nestjs/common';
import { likeText } from '../common/same-text';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { photoUrl, salonGallery } from '../scheduling/photos.service';
import { MARKED, offerWords, PLAIN, plain, saysSkill } from '../scheduling/search-words';
import { offerMatch } from './offer-match';
import type { SuggestionsResponse } from './offers.schemas';
import { VocabularyService } from './vocabulary.service';

/** Lines of each kind under the search field. */
const SHOWN = 5;
/** Services read before the ones that differ only in letters are put together. */
const READ = 40;

const plainSql = (text: Prisma.Sql) => Prisma.sql`translate(lower(${text}), ${MARKED}, ${PLAIN})`;

/** Owner 02.01.2027: what the client may mean, while typing. Nothing typed is kept. */
@Injectable()
export class SuggestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vocabulary: VocabularyService,
  ) {}

  async suggest(q: string): Promise<SuggestionsResponse> {
    const found = await this.find(q);
    if (found.services.length + found.specialists.length + found.salons.length > 0)
      return { ...found, correctedQuery: null };
    const correctedQuery = await this.vocabulary.correct(q);
    if (!correctedQuery) return { ...found, correctedQuery: null };
    const fixed = await this.find(correctedQuery);
    const some = fixed.services.length + fixed.specialists.length + fixed.salons.length > 0;
    return { ...fixed, correctedQuery: some ? correctedQuery : null };
  }

  private async find(q: string): Promise<Omit<SuggestionsResponse, 'correctedQuery'>> {
    const [services, specialists, salons] = await Promise.all([
      this.services(q),
      this.specialists(q),
      this.salons(q),
    ]);
    return { services, specialists, salons };
  }

  /** Services as salons write them; of a skill, the services of the specialists who have it. */
  private async services(q: string): Promise<SuggestionsResponse['services']> {
    const words = offerWords(q);
    if (words.length === 0) return [];
    const rows = await this.prisma.$queryRaw<{ name: string; level: number; people: string[] }[]>`
      WITH ${offerMatch(words)}
      SELECT name, min(level)::int AS level, array_agg(DISTINCT staff_id::text) AS people
      FROM hit WHERE level <= 1 AND by_service AND NOT by_person
      GROUP BY name ORDER BY min(level), count(DISTINCT staff_id) DESC, length(name), name
      LIMIT ${READ}`;
    const skills = [...new Set(words.flatMap((w) => w.skill ?? []))];
    const groups = new Map<string, { q: string; level: number; people: Set<string> }>();
    for (const { name, level, people } of rows) {
      const key = plain(name).replace(/\s+/g, ' ').trim();
      const group = groups.get(key);
      if (group) for (const id of people) group.people.add(id);
      else groups.set(key, { q: name.trim(), level, people: new Set(people) });
    }
    return [...groups.values()]
      .sort((a, b) => a.level - b.level || b.people.size - a.people.size)
      .slice(0, SHOWN)
      .map((group) => ({
        q: group.q,
        skills: skills.filter((skill) => !saysSkill(group.q, skill)),
        specialists: group.people.size,
      }));
  }

  /** Specialists who take bookings online and whose name has every word. */
  private async specialists(q: string): Promise<SuggestionsResponse['specialists']> {
    const words = typed(q);
    if (words.length === 0) return [];
    const name = Prisma.sql`' ' || ${plainSql(Prisma.sql`sm.display_name`)}`;
    const ids = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT sm.id::text FROM staff_member sm JOIN location l ON l.id = sm.location_id
      WHERE sm.active AND l.online_booking_enabled AND ${openSql('booking')} AND EXISTS (
        SELECT 1 FROM staff_service ss JOIN service s ON s.id = ss.service_id
        WHERE ss.staff_id = sm.id AND s.active)
      AND ${Prisma.join(
        words.map((w) => Prisma.sql`${name} LIKE ${`% ${likeText(w)}%`}`),
        ' AND ',
      )}
      ORDER BY length(sm.display_name), sm.display_name, sm.id LIMIT ${SHOWN}`;
    const rows = await this.prisma.staffMember.findMany({
      where: { id: { in: ids.map((r) => r.id) } },
      select: {
        id: true,
        displayName: true,
        specialties: true,
        customSpecialty: true,
        photo: { select: { id: true } },
        location: { select: { slug: true, name: true } },
      },
    });
    return inOrder(ids, rows).map((s) => ({
      staffId: s.id,
      name: s.displayName,
      photoUrl: s.photo ? photoUrl(s.photo.id) : null,
      specialties: s.specialties,
      customSpecialty: s.customSpecialty,
      salonSlug: s.location.slug,
      salonName: s.location.name,
    }));
  }

  /** Salons: every word in the name, city or street, and at least one of them in the name. */
  private async salons(q: string): Promise<SuggestionsResponse['salons']> {
    const words = typed(q);
    if (words.length === 0) return [];
    const has = (text: Prisma.Sql, glue: string) =>
      Prisma.join(
        words.map((w) => Prisma.sql`${text} LIKE ${`% ${likeText(w)}%`}`),
        glue,
      );
    const ids = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id::text FROM (
        SELECT l.id, l.name, ' ' || ${plainSql(Prisma.sql`l.name`)} AS plain_name,
          ' ' || ${plainSql(Prisma.sql`l.name || ' ' || l.city || ' ' || l.address_line`)} AS whole
        FROM location l WHERE l.online_booking_enabled AND ${openSql('booking')}
      ) l WHERE ${has(Prisma.sql`whole`, ' AND ')} AND (${has(Prisma.sql`plain_name`, ' OR ')})
      ORDER BY plain_name NOT LIKE ${` ${likeText(words.join(' '))}%`}, length(name), name, id
      LIMIT ${SHOWN}`;
    const rows = await this.prisma.location.findMany({
      where: { id: { in: ids.map((r) => r.id) } },
      select: {
        id: true,
        slug: true,
        name: true,
        addressLine: true,
        city: true,
        photos: {
          where: { ...salonGallery },
          select: { id: true },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          take: 1,
        },
      },
    });
    return inOrder(ids, rows).map(({ id: _id, photos, ...salon }) => ({
      ...salon,
      photoUrl: photos[0] ? photoUrl(photos[0].id) : null,
    }));
  }
}

const typed = (q: string): string[] =>
  plain(q)
    .split(/[\s,]+/)
    .filter(Boolean)
    .slice(0, 8);

const inOrder = <T extends { id: string }>(ids: { id: string }[], rows: T[]): T[] =>
  ids.flatMap(({ id }) => rows.find((row) => row.id === id) ?? []);
