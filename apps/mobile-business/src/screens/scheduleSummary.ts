import type { weekRows } from '../day';

export const scheduleSummaryCopy = {
  pl: {
    days: ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb', 'Nd'],
    all: 'Pokaż wszystkie',
    less: 'Pokaż mniej',
  },
  en: {
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    all: 'Show all',
    less: 'Show less',
  },
  uk: {
    days: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'],
    all: 'Показати всі',
    less: 'Показати менше',
  },
  ru: {
    days: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'],
    all: 'Показать все',
    less: 'Показать меньше',
  },
};

export function groupScheduleDays(rows: ReturnType<typeof weekRows>) {
  const groups: { first: number; last: number; hours: string | null }[] = [];
  for (const { weekday, hours } of rows) {
    const previous = groups[groups.length - 1];
    if (previous && previous.last + 1 === weekday && previous.hours === hours) {
      previous.last = weekday;
    } else {
      groups.push({ first: weekday, last: weekday, hours });
    }
  }
  return groups;
}
