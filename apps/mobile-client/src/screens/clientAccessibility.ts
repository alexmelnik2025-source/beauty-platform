import type { Dictionary } from '../i18n';

export function favoriteLabel(t: Dictionary, saved: boolean, salon: string) {
  const action = saved ? t.favorites.remove : t.favorites.add;
  const name = salon?.trim();
  return name ? `${action}: ${name}` : action;
}

export function choiceLabel(title: string, meta?: string, free?: string, price?: string) {
  return [title, meta, free, price]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(', ');
}

export function filterLabel(label: string, count: number) {
  return Number.isSafeInteger(count) && count > 0 ? `${label} (${count})` : label;
}
