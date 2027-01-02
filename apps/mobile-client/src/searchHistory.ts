import type { SearchSubject, Skill } from './offers';

/** "Ostatnie wyszukiwania": kept on this phone only, never sent. No React Native here. */
export const HISTORY_MAX = 5;

function read(value: unknown): SearchSubject | null {
  if (!value || typeof value !== 'object') return null;
  const { text, q, skills, staffId } = value as Record<string, unknown>;
  const words = typeof text === 'string' ? text.trim().slice(0, 100) : '';
  if (!words) return null;
  return {
    text: words,
    ...(typeof q === 'string' && q.trim() && { q: q.trim().slice(0, 100) }),
    ...(Array.isArray(skills) &&
      skills.length && { skills: skills.filter((s): s is Skill => typeof s === 'string') }),
    ...(typeof staffId === 'string' && staffId && { staffId }),
  };
}

function distinct(entries: unknown[]): SearchSubject[] {
  const list = new Map<string, SearchSubject>();
  for (const entry of entries) {
    const subject = read(entry);
    const key = subject?.text.toLocaleLowerCase();
    if (!subject || !key || list.has(key)) continue;
    list.set(key, subject);
    if (list.size === HISTORY_MAX) break;
  }
  return [...list.values()];
}

export const rememberSearch = (list: SearchSubject[], subject: SearchSubject) =>
  distinct([subject, ...list]);

/** What was stored, without anything broken in it. */
export function parseHistory(raw: string | null | undefined): SearchSubject[] {
  try {
    const saved: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(saved) ? distinct(saved) : [];
  } catch {
    return [];
  }
}
