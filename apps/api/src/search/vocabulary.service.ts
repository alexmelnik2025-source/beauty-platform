import { openSql } from '../common/platform-access';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { offerWords, plain } from '../scheduling/search-words';

/** Words of a service clients type, for when no salon writes in their language. */
const COMMON = `strzyżenie fryzjer barber broda paznokcie manicure pedicure makijaż masaż brwi rzęsy
  kosmetyczka стрижка барбер борода маникюр педикюр макияж массаж брови ресницы парикмахер косметолог
  манікюр педікюр макіяж масаж вії перукар haircut beard nails makeup massage eyebrows eyelashes
  hairdresser кудрявые кучерявые kręcone curly`.split(/\s+/);

type Word = { text: string; written: string; seen: number };

const SHORTEST = 4;

/** Letters to add, drop, change or swap with the next one, up to `limit`; more = limit + 1. */
export function typos(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let cost = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        cost = Math.min(cost, before[j - 2]! + 1);
      row.push(cost);
    }
    if (Math.min(...row) > limit) return limit + 1;
    before = last;
    last = row;
  }
  return last[b.length]!;
}

/**
 * Owner 02.01.2027: typing mistakes, looked at only when nothing is written as typed. The words
 * that bookable salons use (names, streets, services, specialists) are kept in memory for some
 * minutes and compared here: no database extension and nothing about clients.
 */
@Injectable()
export class VocabularyService {
  /** Longest use of one list, and how long before a word not found makes it read again. */
  maxAgeMs = 5 * 60_000;
  retryMs = 60_000;
  private loaded: { at: number; words: Promise<Word[]> } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** The query with its unknown words put right; null when there is nothing to put right. */
  async correct(q: string): Promise<string | null> {
    const first = this.fix(q, await this.words(this.maxAgeMs));
    if (first || !this.loaded || Date.now() - this.loaded.at < this.retryMs) return first;
    return this.fix(q, await this.words(this.retryMs));
  }

  private fix(q: string, words: Word[]): string | null {
    let changed = false;
    const parts = q
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((typed) => {
        const text = plain(typed);
        if (text.length < SHORTEST || /\d/.test(text)) return typed;
        if (offerWords(text).some((w) => w.stems.length > 0)) return typed;
        if (words.some((w) => w.text.includes(text))) return typed;
        const limit = text.length >= 8 ? 2 : 1;
        let best: { word: Word; off: number } | null = null;
        for (const word of words) {
          const off = typos(text, word.text, limit);
          if (off > limit) continue;
          if (!best || off < best.off || (off === best.off && word.seen > best.word.seen))
            best = { word, off };
        }
        if (!best) return typed;
        changed = true;
        return best.word.written;
      });
    return changed ? parts.join(' ') : null;
  }

  private words(maxAge: number): Promise<Word[]> {
    if (this.loaded && Date.now() - this.loaded.at < maxAge) return this.loaded.words;
    const entry = { at: Date.now(), words: this.read() };
    this.loaded = entry;
    // A failed reading is not kept.
    entry.words.catch(() => {
      if (this.loaded === entry) this.loaded = null;
    });
    return entry.words;
  }

  private async read(): Promise<Word[]> {
    const rows = await this.prisma.$queryRaw<{ written: string; seen: number }[]>`
      WITH lo AS (SELECT l.id, l.name, l.city, l.address_line FROM location l
        WHERE l.online_booking_enabled AND ${openSql('booking')}),
      texts AS (
        SELECT name || ' ' || city || ' ' || address_line AS t, 1 AS n FROM lo
        UNION ALL SELECT s.name, count(*)::int FROM service s JOIN lo ON lo.id = s.location_id
          WHERE s.active GROUP BY s.name
        UNION ALL SELECT c.name, count(*)::int FROM service_category c
          JOIN lo ON lo.id = c.location_id GROUP BY c.name
        UNION ALL SELECT sm.display_name, count(*)::int FROM staff_member sm
          JOIN lo ON lo.id = sm.location_id WHERE sm.active GROUP BY sm.display_name
      )
      SELECT w AS written, sum(n)::int AS seen
      FROM texts, regexp_split_to_table(lower(t), ${String.raw`[][:space:]0-9.,:;!?()&+*/|"'«»„”·–—-]+`}) AS w
      WHERE length(w) >= ${SHORTEST} GROUP BY w`;
    const known = new Map<string, Word>();
    for (const row of [...rows, ...COMMON.map((written) => ({ written, seen: 0 }))]) {
      const text = plain(row.written);
      const same = known.get(text);
      if (!same) known.set(text, { text, ...row });
      else if (row.seen > same.seen)
        known.set(text, { text, written: row.written, seen: row.seen + same.seen });
      else same.seen += row.seen;
    }
    return [...known.values()];
  }
}
