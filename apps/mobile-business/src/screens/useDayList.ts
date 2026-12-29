import { useMemo } from 'react';
import type { Calendar, StaffList, TimeBlockList } from '../api';
import { blocksOfDay } from '../blocks';
import { onlyMine, staffOfDay, visitsOfDay, type DayVisit } from '../day';

export function useDayList(
  calendar: Calendar | null,
  date: string,
  visitStaffId: string | null,
  blocks: TimeBlockList | null,
  staff: StaffList,
  timeZone: string,
  blockStaffId: string | null,
) {
  const all = useMemo(
    () => (calendar?.from === date ? visitsOfDay(calendar, date) : null),
    [calendar, date],
  );
  const visits = useMemo(() => all && onlyMine(all, visitStaffId), [all, visitStaffId]);
  const working = useMemo(
    () => (calendar?.from === date ? staffOfDay(calendar, date, visitStaffId) : []),
    [calendar, date, visitStaffId],
  );
  // The calendar may have a newer salon zone than the one saved at sign-in.
  const blockZone = calendar?.from === date ? calendar.location.timezone || timeZone : timeZone;
  const dayBlocks = useMemo(() => {
    if (!blocks) return [];
    const valid = blocks.filter(
      (block) =>
        block &&
        (!blockStaffId || !block.staffId || block.staffId === blockStaffId) &&
        Date.parse(block.start) < Date.parse(block.end),
    );
    return blocksOfDay(valid, staff, date, blockZone);
  }, [blocks, staff, date, blockZone, blockStaffId]);
  return { visits, working, dayBlocks };
}

export function dayVisitLabel(visit: DayVisit, walkIn: string) {
  return `${visit.start} ${visit.waiting ? '⏳ ' : ''}${visit.birthday ? '🎂 ' : ''}${visit.customer ?? walkIn} · ${visit.service}`;
}
