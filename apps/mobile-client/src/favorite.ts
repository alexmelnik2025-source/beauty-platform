import type { ClientAppointment, FavoriteSalon } from './api';
import type { BookingPreset } from './booking';

/**
 * Task 165d: "your specialist" — in each salon, the specialist the client went to most often
 * (on a tie, the latest one), with the service of their latest visit to them, so the booking
 * opens on that specialist's free times in one tap. Only visits that took place and that the
 * salon still takes online. No React Native here (tested in test/favorite.test.ts).
 */
export interface FavoriteSpecialist {
  slug: string;
  salonName: string;
  staffName: string;
  serviceName: string;
  /** Visits that took place with this specialist. */
  visits: number;
  preset: BookingPreset & { staffId: string };
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function tookPlace(visit: ClientAppointment, now: number): boolean {
  if (visit.status === 'completed') return true;
  return (
    visit.status === 'confirmed' && typeof visit.end === 'string' && Date.parse(visit.end) <= now
  );
}

function bookableHistory(past: ClientAppointment[], now: number) {
  if (!Array.isArray(past)) return [];
  const seen = new Set<string>();
  // Latest first, so the first visit seen with a specialist is their latest one.
  return past
    .filter(
      (v) =>
        v != null &&
        tookPlace(v, now) &&
        typeof v.start === 'string' &&
        Number.isFinite(Date.parse(v.start)) &&
        hasText(v.salon?.name) &&
        hasText(v.service?.name) &&
        hasText(v.staff?.id) &&
        v.bookAgain?.staffId === v.staff.id &&
        hasText(v.staff.displayName) &&
        hasText(v.bookAgain.slug) &&
        hasText(v.bookAgain.serviceId),
    )
    .sort((a, b) => Date.parse(b.start) - Date.parse(a.start))
    .filter((visit) => {
      // Overlapping pages can contain the same appointment.
      if (!hasText(visit.id)) return true;
      if (seen.has(visit.id)) return false;
      seen.add(visit.id);
      return true;
    });
}

function nameKey(name: string) {
  return name.trim().toLowerCase().normalize('NFC');
}

export function recentSpecialists(past: ClientAppointment[], now = Date.now()) {
  const specialists = new Map<string, FavoriteSpecialist>();
  const names = new Map<string, number>();
  for (const visit of bookableHistory(past, now)) {
    const { slug, serviceId } = visit.bookAgain!;
    const { id: staffId, displayName: staffName } = visit.staff;
    const key = JSON.stringify([slug, staffId]);
    const seen = specialists.get(key);
    if (seen) {
      seen.visits++;
      continue;
    }
    specialists.set(key, {
      slug,
      staffName,
      salonName: visit.salon.name,
      serviceName: visit.service.name,
      visits: 1,
      preset: { serviceId, staffId },
    });
    const name = nameKey(staffName);
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  return Array.from(specialists.values(), (specialist) => ({
    ...specialist,
    showSalon: names.get(nameKey(specialist.staffName))! > 1,
  }));
}

export function favoriteSpecialists(
  past: ClientAppointment[],
  limit = 3,
  now = Date.now(),
): FavoriteSpecialist[] {
  const visits = bookableHistory(past, now);
  const bySalon = new Map<string, Map<string, { latest: ClientAppointment; count: number }>>();
  for (const v of visits) {
    const slug = v.bookAgain!.slug;
    const staff = bySalon.get(slug) ?? new Map();
    const seen = staff.get(v.staff.id);
    if (seen) seen.count += 1;
    else staff.set(v.staff.id, { latest: v, count: 1 });
    bySalon.set(slug, staff);
  }
  const result: FavoriteSpecialist[] = [];
  if (limit <= 0) return result;
  // Map keeps insertion order: salons by their latest visit.
  for (const [slug, staff] of bySalon) {
    let best: { latest: ClientAppointment; count: number } | null = null;
    for (const entry of staff.values()) {
      if (!best || entry.count > best.count) best = entry;
    }
    if (!best) continue;
    const v = best.latest;
    result.push({
      slug,
      salonName: v.salon.name,
      staffName: v.staff.displayName,
      serviceName: v.service.name,
      visits: best.count,
      preset: { serviceId: v.bookAgain!.serviceId, staffId: v.staff.id },
    });
    if (result.length >= limit) break;
  }
  return result;
}

/** Keep the newest card per salon when the saved list contains duplicate entries. */
export function distinctFavoriteSalons(items: FavoriteSalon[]): FavoriteSalon[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  return items.filter((salon) => {
    if (!hasText(salon?.slug) || !hasText(salon.name)) return false;
    const slug = salon.slug.trim().toLowerCase();
    if (seen.has(slug)) return false;
    seen.add(slug);
    return true;
  });
}
