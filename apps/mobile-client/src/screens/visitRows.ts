// The API already orders each scope. Only consecutive visits share a day heading,
// including when another page starts in the middle of a day.
export function visitRows<T extends { date: string }>(
  items: readonly (T | null | undefined)[],
  limit: number,
) {
  const visible = items.slice(0, Math.max(0, limit)).filter((visit) => visit != null);
  return visible.map((visit, index) => ({
    visit,
    startsDay: !!visit.date?.trim() && visible[index - 1]?.date !== visit.date,
  }));
}
