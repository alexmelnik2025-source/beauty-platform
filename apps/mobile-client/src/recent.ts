/** Task 402: a salon the client opened, remembered on this device only. */
export interface RecentSalon {
  slug: string;
  name: string;
}

/** How many salons "Ostatnio oglądane" keeps. */
export const RECENT_MAX = 5;

function readSalon(value: unknown): RecentSalon | null {
  if (!value || typeof value !== 'object' || !('slug' in value) || !('name' in value)) return null;
  const slug = typeof value.slug === 'string' && value.slug.trim();
  const name = typeof value.name === 'string' && value.name.trim();
  return slug && name ? { slug, name } : null;
}

/** The list with `salon` first (moved up when it was there already), at most RECENT_MAX. */
export function rememberViewed(list: RecentSalon[], salon: RecentSalon): RecentSalon[] {
  const next = readSalon(salon);
  if (!next) return list;
  return [next, ...list.filter((s) => s.slug !== next.slug)].slice(0, RECENT_MAX);
}

/** What was stored, without anything broken or foreign in it. */
export function parseRecent(raw: string | null): RecentSalon[] {
  try {
    const saved: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(saved)) return [];
    const salons = new Map<string, RecentSalon>();
    for (const entry of saved) {
      const salon = readSalon(entry);
      if (!salon || salons.has(salon.slug)) continue;
      salons.set(salon.slug, salon);
      if (salons.size === RECENT_MAX) break;
    }
    return [...salons.values()];
  } catch {
    return [];
  }
}
