// The API already orders each scope. Only consecutive visits share a day heading,
// including when another page starts in the middle of a day.
export function visitRows<T extends { date: string }>(items: readonly T[], limit: number) {
  return items.slice(0, limit).map((visit, index) => ({
    visit,
    startsDay: items[index - 1]?.date !== visit.date,
  }));
}
