import { clockText } from '../american';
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
  const current = calendar?.from === date ? calendar : null;
  // A stale calendar must not override the zone for independently loaded blocks.
  const blockZone = current?.location?.timezone || timeZone;
  const all = useMemo(() => {
    if (!Array.isArray(current?.appointments)) return null;
    const appointments = current.appointments.filter(
      (a) => a?.id && typeof a.time === 'string' && typeof a.service?.name === 'string',
    );
    return visitsOfDay(
      { ...current, location: { ...current.location, timezone: blockZone }, appointments },
      date,
    );
  }, [current, date, blockZone]);
  const visits = useMemo(() => all && onlyMine(all, visitStaffId), [all, visitStaffId]);
  const working = useMemo(() => {
    if (!Array.isArray(current?.staff)) return [];
    const staff = current.staff.flatMap((member) => {
      if (!member?.id || typeof member.displayName !== 'string' || !Array.isArray(member.days))
        return [];
      const day = member.days.find((d) => d?.date === date);
      if (!Array.isArray(day?.intervals)) return [];
      const intervals = day.intervals.filter((i) => i?.start && i.end);
      return [{ ...member, days: [{ ...day, intervals }] }];
    });
    return staffOfDay({ ...current, staff }, date, visitStaffId);
  }, [current, date, visitStaffId]);
  const dayBlocks = useMemo(() => {
    if (!Array.isArray(blocks)) return [];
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
  return `${clockText(visit.start)} ${visit.waiting ? '⏳ ' : ''}${visit.birthday ? '🎂 ' : ''}${visit.customer ?? walkIn} · ${visit.service}`;
}
