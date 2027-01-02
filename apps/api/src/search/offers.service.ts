import { Injectable } from '@nestjs/common';
import { sameText } from '../common/same-text';
import { PrismaService } from '../prisma/prisma.service';
import { PUBLIC_REVIEW_WHERE } from '../reviews/took-place';
import { PUBLIC_PHOTO } from '../invib/visible';
import { photoUrl } from '../scheduling/photos.service';
import { CATALOGUE } from '../scheduling/public-directory.controller';
import { anySalon, offerWords, withoutSkills } from '../scheduling/search-words';
import { addDays } from '../scheduling/time';
import type { Offer, OfferAlternative, OffersResponse, OffersSearchInput } from './offers.schemas';
import {
  hasTimeCondition,
  PeopleService,
  type Candidate,
  type Conditions,
  type Person,
  type Sort,
} from './people.service';
import { EmptySearchesService } from './empty-searches.service';
import { VocabularyService } from './vocabulary.service';

/** Specialists whose calendars are read together, and how many times at most. */
/** A later day is looked for this far. */
const DAYS_AHEAD = 7;
export const BATCH = 200;
const MAX_BATCHES = 3;
/** People who meet everything but the time, asked once per search. */
type Read = (c: Conditions, sort: Sort) => Promise<Candidate[]>;
const WORKS = 3;

const NOBODY = Number.POSITIVE_INFINITY;
const startOf = (p: Person) => (p.times[0] ? Date.parse(p.times[0].start) : NOBODY);
const by = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);

function compare(sort: Sort) {
  const km = (p: Person) => p.km ?? NOBODY;
  return (a: Person, b: Person): number => {
    const first = {
      soonest: () => by(startOf(a), startOf(b)),
      distance: () => by(km(a), km(b)),
      price: () =>
        by(a.times[0]?.priceGrosze ?? a.service.price, b.times[0]?.priceGrosze ?? b.service.price),
      rating: () => by(b.average ?? -1, a.average ?? -1) || by(b.reviews, a.reviews),
    }[sort]();
    return (
      first || by(startOf(a), startOf(b)) || by(km(a), km(b)) || (a.staffId < b.staffId ? -1 : 1)
    );
  };
}

const EVERYONE = 1_000_000;
type Paging = Pick<OffersSearchInput, 'sort' | 'page' | 'pageSize' | 'perSalon' | 'salon'>;
const perSalonOf = (input: Pick<Paging, 'salon' | 'perSalon'>) =>
  input.salon ? EVERYONE : input.perSalon;

/** The first ones of each salon, and how many of it there are. */
function capped(people: Person[], perSalon: number) {
  const inSalon = new Map<string, number>();
  const listed = people.filter(({ location }) => {
    const nth = (inSalon.get(location.id) ?? 0) + 1;
    inSalon.set(location.id, nth);
    return nth <= perSalon;
  });
  return { listed, inSalon };
}

function matchedBy(p: Candidate, c: Conditions): Offer['matchedBy'] {
  if (p.byService && c.q) return 'service';
  if (p.byPerson || c.staffId) return 'specialist';
  return c.q || c.salon ? 'salon' : 'any';
}

@Injectable()
export class OffersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly people: PeopleService,
    private readonly vocabulary: VocabularyService,
    private readonly empty: EmptySearchesService,
  ) {}

  async search(input: OffersSearchInput, now = Date.now()): Promise<OffersResponse> {
    const { sort: _s, perSalon: _p, page, pageSize, ...asked } = input;
    let conditions: Conditions = asked;
    let correctedQuery: string | null = null;
    const read = this.reader();
    let found = await this.find(conditions, input, now, read);
    if (asked.q && found.nobody) {
      conditions = await this.readable(asked);
      if (conditions !== asked) {
        correctedQuery = conditions.q ?? null;
        found = await this.find(conditions, input, now, read);
      }
    }
    if (found.total === 0 && page === 1) this.empty.note(conditions, now);
    const words = conditions.q ? offerWords(conditions.q) : [];
    const understoodSkills = [
      ...new Set([...(asked.skills ?? []), ...words.flatMap((w) => w.skill ?? [])]),
    ];
    const some = found.shown[0];
    return {
      items: await this.cards(found.shown, conditions, found.inSalon, perSalonOf(input)),
      total: found.total,
      totalIsComplete: found.complete,
      page,
      pageSize,
      pageCount: Math.ceil(found.listed / pageSize),
      searchedFor: (await this.isSalonName(asked))
        ? 'salon'
        : some
          ? matchedBy(some, conditions)
          : words.some((w) => w.stems.length > 0)
            ? 'service'
            : conditions.q
              ? 'salon'
              : 'any',
      correctedQuery,
      understoodSkills,
      alternatives:
        found.total === 0 && page === 1 ? await this.alternatives(conditions, now, read) : [],
    };
  }

  /** Is anybody free for these conditions right now? */
  async anybody(c: Conditions, now: number): Promise<boolean> {
    const one = { sort: 'soonest', perSalon: 1, page: 1, pageSize: 1 } as const;
    return (await this.find(c, one, now, this.reader())).total > 0;
  }

  /** The conditions with a typing mistake put right; the same ones when there is none. */
  async readable<T extends Conditions>(c: T): Promise<T> {
    if (!c.q || (await this.people.known(c.q))) return c;
    const fixed = await this.vocabulary.correct(c.q);
    if (fixed && (await this.people.known(fixed))) return { ...c, q: fixed };
    // "Beauty salon" means everyone.
    return anySalon(c.q) ? { ...c, q: undefined } : c;
  }

  /** One page of people who meet everything, and how many there are. */
  /**
   * The words are the whole name of a salon ("Gestalt Barbershop"), though one of them is also a
   * service. A single word ("Barber") stays what it says.
   */
  private async isSalonName({ q, salon }: Conditions): Promise<boolean> {
    const name = q?.trim() ?? '';
    if (salon || !/\S\s+\S/.test(name)) return false;
    const found = await this.prisma.location.findFirst({
      where: { ...CATALOGUE, name: sameText(name) },
      select: { id: true },
    });
    return found !== null;
  }

  /**
   * Matching the words with every service in the country is the slow part, and it does not depend
   * on the day or the hours: the same people serve every batch and every alternative of a search.
   */
  private reader(): Read {
    const known = new Map<string, Promise<Candidate[]>>();
    return (c, sort) => {
      const key = JSON.stringify([
        sort,
        Object.entries({ ...c, date: undefined, fromMinute: undefined, toMinute: undefined })
          .filter(([, value]) => value !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : 1)),
      ]);
      let people = known.get(key);
      if (!people) {
        people = this.people.candidates(c, sort, {
          limit: BATCH * MAX_BATCHES,
          spread: sort === 'soonest' && !c.near,
        });
        known.set(key, people);
      }
      return people;
    };
  }

  private async find(c: Conditions, input: Paging, now: number, read: Read) {
    const { sort, page, pageSize } = input;
    const perSalon = perSalonOf(input);
    const free = !hasTimeCondition(c) && c.maxPriceGrosze === undefined;
    if (sort !== 'soonest' && free) {
      // No condition needs the calendar: only the times of this page are looked at.
      const rows = await this.people.candidates(c, sort, {
        limit: pageSize,
        offset: (page - 1) * pageSize,
        perSalon,
      });
      const count = rows[0] ?? (await this.people.candidates(c, sort, { limit: 1, perSalon }))[0];
      return {
        shown: await this.people.withTimes(rows, c, now),
        listed: count?.listed ?? 0,
        total: count?.total ?? 0,
        complete: true,
        nobody: !count,
        inSalon: new Map(rows.map((r) => [r.location.id, r.inSalon])),
      };
    }
    const people: Person[] = [];
    const candidates = await read(c, sort);
    const all = candidates[0]?.total ?? 0;
    let looked = 0;
    while (looked < candidates.length) {
      const rows = candidates.slice(looked, looked + BATCH);
      looked += rows.length;
      people.push(...(await this.people.withTimes(rows, c, now)));
      if (capped(people, perSalon).listed.length >= page * pageSize) break;
    }
    people.sort(compare(sort));
    const { listed, inSalon } = capped(people, perSalon);
    return {
      shown: listed.slice((page - 1) * pageSize, page * pageSize),
      listed: listed.length,
      // With no price or time to check nobody is dropped: everyone is counted, looked at or not.
      total: free ? all : people.length,
      complete: free || looked >= all,
      nobody: all === 0,
      inSalon,
    };
  }

  /** What the cards show: only what the salon page shows of the same specialist. */
  private async cards(
    people: Person[],
    c: Conditions,
    inSalon: Map<string, number>,
    perSalon: number,
  ): Promise<Offer[]> {
    if (people.length === 0) return [];
    const ids = people.map((p) => p.staffId);
    const [staff, stars] = await Promise.all([
      this.prisma.staffMember.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          displayName: true,
          specialties: true,
          customSpecialty: true,
          skills: true,
          languages: true,
          photo: { select: { id: true } },
          portfolio: {
            where: PUBLIC_PHOTO,
            select: { id: true, caption: true, exampleServiceId: true },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          },
          location: {
            select: {
              slug: true,
              name: true,
              addressLine: true,
              city: true,
              postalCode: true,
              state: true,
              latitude: true,
              longitude: true,
              timezone: true,
              currency: true,
            },
          },
        },
      }),
      this.stars(ids),
    ]);
    const of = new Map(staff.map((s) => [s.id, s]));
    return people.flatMap((p): Offer[] => {
      const one = of.get(p.staffId);
      if (!one) return [];
      const work = one.portfolio.find((w) => w.exampleServiceId === p.service.id);
      const rating = stars.get(p.staffId);
      return [
        {
          staffId: p.staffId,
          specialistName: one.displayName,
          specialistPhotoUrl: one.photo ? photoUrl(one.photo.id) : null,
          specialties: one.specialties,
          customSpecialty: one.customSpecialty,
          skills: one.skills,
          languages: one.languages,
          rating: rating?.average ?? null,
          reviewCount: rating?.count ?? 0,
          salon: one.location,
          service: {
            id: p.service.id,
            name: p.service.name,
            durationMinutes: p.service.minutes,
            priceGrosze: p.service.price,
          },
          matchedBy: matchedBy(p, c),
          workPhotoUrl: work ? photoUrl(work.id) : null,
          works: one.portfolio
            .slice(0, WORKS)
            .map((w) => ({ id: w.id, url: photoUrl(w.id), caption: w.caption ?? '' })),
          distanceKm: p.km === null ? null : Math.round(p.km * 10) / 10,
          times: p.times.slice(0, 3),
          moreInSalon: Math.max(0, (inSalon.get(p.location.id) ?? 0) - perSalon),
        },
      ];
    });
  }

  /** Public stars of specialists, only of salons that collect reviews (as on the salon page). */
  async stars(staffIds: string[]): Promise<Map<string, { average: number; count: number }>> {
    const rows = await this.prisma.visitReview.groupBy({
      by: ['staffId'],
      where: {
        staffId: { in: staffIds },
        location: { reviewSettings: { enabled: true } },
        ...PUBLIC_REVIEW_WHERE,
      },
      _count: { _all: true },
      _avg: { rating: true },
    });
    return new Map(
      rows.map((row) => [
        row.staffId,
        { average: Math.round((row._avg.rating ?? 0) * 10) / 10, count: row._count._all },
      ]),
    );
  }

  /** Nobody fits: which ONE changed condition brings somebody, each counted by a real search. */
  private async alternatives(c: Conditions, now: number, read: Read): Promise<OfferAlternative[]> {
    const people = async (changed: Conditions, sort: Sort = 'soonest') => {
      const rows = (await read(changed, sort)).slice(0, BATCH);
      return { rows, complete: rows.length >= (rows[0]?.total ?? 0) };
    };
    const counted = async (
      condition: OfferAlternative['condition'],
      change: OfferAlternative['change'],
      changed: Conditions,
      sort?: Sort,
    ): Promise<OfferAlternative | null> => {
      const { rows, complete } = await people(changed, sort);
      const { length } = await this.people.withTimes(rows, changed, now);
      if (length === 0) return null;
      return { condition, change, specialists: length, countIsComplete: complete };
    };
    const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const every = { everyTime: true };
    const { date, fromMinute, toMinute, near, radiusKm, maxPriceGrosze } = c;
    const tries: Promise<OfferAlternative | null>[] = [];

    if (date !== undefined) {
      tries.push(
        (async () => {
          const from = { ...c, date: addDays(date, 1) };
          const free = await this.people.withTimes((await people(c)).rows, from, now, {
            ...every,
            days: DAYS_AHEAD,
          });
          const next = free.flatMap((p) => p.times.map((t) => t.date)).sort()[0];
          return next ? counted('date', { date: next }, { ...c, date: next }) : null;
        })(),
      );
    }
    if (fromMinute !== undefined || toMinute !== undefined) {
      tries.push(
        (async () => {
          const whole = { ...c, fromMinute: undefined, toMinute: undefined };
          if (date === undefined)
            return counted('time', { fromMinute: null, toMinute: null }, whole);
          const free = await this.people.withTimes((await people(c)).rows, whole, now, every);
          let change: { fromMinute: number } | { toMinute: number } | null = null;
          let least = NOBODY;
          for (const minute of free.flatMap((p) => p.times.map((t) => minuteOf(t.time)))) {
            const early = (fromMinute ?? 0) - minute;
            const late = toMinute === undefined ? -1 : minute - toMinute;
            if (early > 0 && early < least) [least, change] = [early, { fromMinute: minute }];
            else if (late >= 0 && late < least)
              [least, change] = [
                late,
                { toMinute: Math.min(1440, (Math.floor(minute / 15) + 1) * 15) },
              ];
          }
          return change ? counted('time', change, { ...c, ...change }) : null;
        })(),
      );
    }
    if (near && radiusKm !== undefined) {
      tries.push(
        (async () => {
          const further = { ...c, radiusKm: Math.max(50, radiusKm * 3), beyondKm: radiusKm };
          const free = await this.people.withTimes(
            (await people(further, 'distance')).rows,
            further,
            now,
          );
          const km = Math.min(...free.map((p) => p.km ?? NOBODY));
          if (km === NOBODY) return null;
          const wider = Math.ceil(km);
          return counted('radius', { radiusKm: wider }, { ...c, radiusKm: wider }, 'distance');
        })(),
      );
    }
    if (maxPriceGrosze !== undefined) {
      tries.push(
        (async () => {
          const dearer = { ...c, maxPriceGrosze: undefined };
          const free = await this.people.withTimes(
            (await people(dearer, 'price')).rows,
            dearer,
            now,
            hasTimeCondition(c) ? every : {},
          );
          const price = Math.min(
            ...free.flatMap((p) =>
              p.times.length > 0 ? p.times.map((t) => t.priceGrosze) : [p.service.price],
            ),
          );
          if (price === NOBODY) return null;
          const max = Math.ceil(price / 1000) * 1000;
          return counted('price', { maxPriceGrosze: max }, { ...c, maxPriceGrosze: max }, 'price');
        })(),
      );
    }
    const words = c.q ? offerWords(c.q) : [];
    const plainWords = words.filter((w) => !w.skill).map((w) => w.text);
    if (c.skills?.length || (words.some((w) => w.skill) && plainWords.length > 0)) {
      // Without the mark nothing is known about the skill: the client may ask for anybody.
      const q = plainWords.length > 0 ? withoutSkills(c.q!) : undefined;
      const change = { skills: [], ...(c.q && q !== c.q ? { q: q ?? null } : {}) };
      tries.push(counted('skills', change, { ...c, skills: undefined, q }));
    }
    if (c.language?.length)
      tries.push(counted('language', { language: [] }, { ...c, language: undefined }));
    if (c.specialty)
      tries.push(counted('specialty', { specialty: null }, { ...c, specialty: undefined }));
    return (await Promise.all(tries)).filter((a) => a !== null);
  }
}
