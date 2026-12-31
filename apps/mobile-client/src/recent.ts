/** Task 402: a salon the client opened, remembered on this device only. */
export interface RecentSalon {
  slug: string;
  name: string;
}

/** How many salons "Ostatnio oglądane" keeps. */
export const RECENT_MAX = 5;

function readSalon(value: unknown): RecentSalon | null {
  if (!value || typeof value !== 'object' || !('slug' in value) || !('name' in value)) return null;
  const slug = typeof value.slug === 'string' && value.slug.trim().toLowerCase();
  const name = typeof value.name === 'string' && value.name.trim();
  // Match client booking links and reject names that would render a blank button.
  if (!slug || !/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  if (!name || !/[^\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/u.test(name)) return null;
  return { slug, name };
}

function firstDistinctSalons(entries: unknown[]): RecentSalon[] {
  const salons = new Map<string, RecentSalon>();
  for (const entry of entries) {
    const salon = readSalon(entry);
    if (!salon || salons.has(salon.slug)) continue;
    salons.set(salon.slug, salon);
    if (salons.size === RECENT_MAX) break;
  }
  return [...salons.values()];
}

/** The list with `salon` first (moved up when it was there already), at most RECENT_MAX. */
export function rememberViewed(list: RecentSalon[], salon: RecentSalon): RecentSalon[] {
  const next = readSalon(salon);
  if (!next) return list;
  return firstDistinctSalons([next, ...list]);
}

/** What was stored, without anything broken or foreign in it. */
export function parseRecent(raw: string | null): RecentSalon[] {
  try {
    const saved: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(saved) ? firstDistinctSalons(saved) : [];
  } catch {
    return [];
  }
}
