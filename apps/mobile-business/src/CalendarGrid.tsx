import { clockText, dayAndMonth } from './american';
import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import {
  ImageBackground,
  Modal,
  StyleSheet,
  Text,
  View,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import { serverNow } from './serverClock';
import {
  ApiError,
  type BusinessApi,
  type Calendar,
  type PermissionCatalog,
  type TimeBlock,
} from './api';
import { pickupLabel } from './pickupWords';
import { dayVisitLabel } from './screens/useDayList';
import { timeIn, todayIn, type DayVisit } from './day';
import { canRemoveBlock } from './blocks';
import { calendarEdgeScroll } from './calendarEdgeScroll';
import { CalendarGesture } from './CalendarGesture';
import {
  BUFFER,
  clock,
  freeRanges,
  gridEditRange,
  gridHours,
  gridItems,
  layoutLanes,
  minutes,
  overlaps,
  placeSlot,
  visitConflicts,
  resizeEnd,
  salonStep,
  shiftStart,
  slotAbove,
  skippedMinutes,
  updateCalendarBlock,
  type GridItem,
  type Lane,
  type Span,
  type CalendarAction,
  type CalendarSelection,
} from './calendarTouch';
import { errorText } from './errors';
import type { Dictionary } from './i18n';
import { createProblem, mayInColumn, mayMoveOrCancel } from './newVisit';
import { gridScale } from './calendarLoad';
import { gridEditCancelled } from './calendarGridWords';
import { calendarVisit } from './calendarVisit';
import { Button, colors, ErrorText, Pressable } from './ui';
import { VisitsInTheWay } from './VisitsInTheWay';
import { CalendarColumnHeader, type useColumnHeaders } from './CalendarColumnHeader';
import { CalendarNow, HourScale, NowLine } from './CalendarNowLine';
import type { SalonChoice } from './screens/SalonsScreen';
import { themedStyles } from './theme';

export type CalendarViewport = RefObject<ComponentRef<typeof ScrollView> | null>;

type Props = {
  detailed?: boolean;
  onMoved?: (
    before: Calendar['appointments'][number],
    after: Calendar['appointments'][number],
  ) => void;
  headers?: ReturnType<typeof useColumnHeaders>;
  dayVisits?: ReadonlyMap<string, DayVisit>;
  calendar: Calendar;
  date: string;
  salon: SalonChoice;
  t: Dictionary;
  api: BusinessApi;
  filter: string | null;
  mine: string | null;
  rights: PermissionCatalog['me'] | null;
  targets: { staffId: string | null }[];
  onAction: (
    action: CalendarAction,
    selection: CalendarSelection,
    block?: TimeBlock,
  ) => Promise<void>;
  onVisit: (id: string) => void;
  refresh: () => Promise<void>;
  lock: (value: boolean) => void;
};
/** Height of the time inside a lifted block with its border, before the phone's text size. */
const SLOT_TEXT = 17;
const WHOLE: Lane = { index: 0, count: 1 };
type GridEdit = Span & {
  item: GridItem;
  staffId: string;
  resize: boolean;
  saving: boolean;
};
/** The block lifted by a hold on free time. `menu` is open after the finger is released. */
type HeldSlot = Span & { staffId: string; column: number; menu: boolean };
const label = (s: Span) => clockText(clock(s.start) + '–' + clock(s.end));

/** "28.12", "28.12–03.01" or with hours: removing a long absence frees all of its days. */
function offRange(off: NonNullable<GridItem['off']>, tz: string) {
  const first = todayIn(tz, new Date(off.start));
  const last = todayIn(tz, new Date(Date.parse(off.end) - 1));
  const days = first === last ? dayAndMonth(first) : dayAndMonth(first) + '–' + dayAndMonth(last);
  const from = timeIn(off.start, tz);
  const to = timeIn(off.end, tz);
  return from === '00:00' && to === '00:00' ? days : days + ', ' + clockText(from + '–' + to);
}

function latestRows<T extends { id: string; version: number }>(rows: T[], saved: Map<string, T>) {
  if (!saved.size) return rows;
  return rows.map((row) => {
    const update = saved.get(row.id);
    return update && update.version > row.version ? update : row;
  });
}

export function CalendarGrid(props: Props) {
  return (
    <CalendarNow date={props.date} timezone={props.calendar.location.timezone}>
      <CalendarColumns {...props} />
    </CalendarNow>
  );
}

function CalendarColumns(props: Props) {
  const { salon, filter, date } = props;
  // A refresh can fail or be superseded by polling. Keep acknowledged edits in
  // the grid (including gaps and conflict checks) until the server catches up.
  const [savedVisits, setSavedVisits] = useState(
    new Map<string, Calendar['appointments'][number]>(),
  );
  const [savedBlocks, setSavedBlocks] = useState(new Map<string, TimeBlock>());
  const calendar = useMemo(
    () => ({
      ...props.calendar,
      appointments: latestRows(props.calendar.appointments, savedVisits),
      blocks: latestRows(props.calendar.blocks ?? [], savedBlocks),
    }),
    [props.calendar, savedVisits, savedBlocks],
  );
  const { t } = props;
  const dimensions = useWindowDimensions();
  const [width, setWidth] = useState(dimensions.width);
  const [edit, setEdit] = useState<GridEdit | null>(null);
  const [slot, setSlot] = useState<HeldSlot | null>(null);
  const [locked, setLocked] = useState(false);
  const lift = useCallback((next: GridEdit | null) => {
    setEdit((prev) =>
      prev &&
      next &&
      prev.item === next.item &&
      prev.staffId === next.staffId &&
      prev.start === next.start &&
      prev.end === next.end &&
      prev.resize === next.resize &&
      prev.saving === next.saving
        ? prev
        : next,
    );
  }, []);
  const horizontal = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollX = useRef(0);
  const [edges] = useState(calendarEdgeScroll);
  useLayoutEffect(() => edges.stop, [edges]);
  const lock = props.lock;
  const lockScroll = useCallback(
    (value: boolean) => {
      setLocked(value);
      if (!value) {
        edges.stop();
        setEdit((current) => (current?.saving ? current : null));
        setSlot((current) => (current?.menu ? current : null));
      }
      lock(value);
    },
    [lock, edges],
  );
  const saveBlock = useCallback(
    (block: TimeBlock) => setSavedBlocks((prev) => new Map(prev).set(block.id, block)),
    [],
  );
  const columns = useMemo(() => {
    // A salon can block the whole location before adding its first specialist.
    const staff =
      calendar.staff.length || salon.role === 'staff'
        ? calendar.staff
        : [{ id: '', displayName: t.blocks.wholeSalon, days: [] }];
    const step = salonStep(calendar.location.slotStepMinutes);
    const skipped = skippedMinutes(date, calendar.location.timezone);
    return staff
      .filter((s) => !filter || s.id === filter)
      .map((person) => {
        const items = gridItems(calendar, date, person.id, t.blocks.title, t.touch.absence);
        const shifts = (person.days.find((d) => d.date === date)?.intervals ?? []).map((i) => ({
          start: minutes(i.start),
          end: minutes(i.end),
        }));
        return {
          person,
          items,
          shifts,
          lanes: layoutLanes(items),
          gaps: freeRanges(shifts, skipped ? [...items, skipped] : items, step),
        };
      });
  }, [calendar, date, salon.role, filter, t]);
  const [picked, setPicked] = useState<string>();
  const [expanded, setExpanded] = useState<string | null>(null);
  const headerHeight = Math.ceil((expanded ? 78 : 46) * Math.max(1, dimensions.fontScale));
  const focused = columns.find((c) => c.person.id === picked) ?? columns[0];
  const visible = props.detailed && focused ? [focused] : columns;
  // A closed day still has a header row, with a zero-height time axis.
  const { begin, finish } = gridHours(visible) ?? { begin: 0, finish: 0 };
  const { fontScale } = dimensions;
  const scale = gridScale(fontScale, calendar.location.slotStepMinutes);
  const axis = Math.ceil(39 * Math.max(1, fontScale));
  const available = width - axis;
  // Allow for a full time range. On overflow, show the edge of the next column.
  const minWidth = 80 * Math.max(1, fontScale);
  const fit = Math.floor(available / minWidth);
  const scrollingColumns = Math.min(3, Math.max(1, fit - 1)) + 0.5;
  const columnWidth =
    visible.length <= Math.min(4, fit)
      ? available / Math.max(1, visible.length)
      : Math.ceil(Math.max(minWidth, available / scrollingColumns));
  const geometry = {
    width: available,
    columnWidth,
    headerHeight,
    trackHeight: (finish - begin) * scale,
  };
  // The screen around the calendar renders often. Its handlers keep one identity here, so the
  // columns draw again only when something in them changes.
  const latest = useRef({ ...props, visible, geometry });
  useLayoutEffect(() => {
    latest.current = { ...props, visible, geometry };
  });
  const [handlers] = useState(() => ({
    onAction: ((...args) => latest.current.onAction(...args)) as Props['onAction'],
    onVisit: (id: string) => latest.current.onVisit(id),
    saveVisit: (
      before: Calendar['appointments'][number],
      after: Calendar['appointments'][number],
    ) => {
      setSavedVisits((prev) => new Map(prev).set(after.id, after));
      latest.current.onMoved?.(before, after);
    },
    refresh: () => latest.current.refresh(),
    destination: (index: number) => latest.current.visible[index],
    trackMove: (
      x: number,
      y: number,
      released: boolean,
      draw: (dx: number, dy: number) => void,
    ) => {
      const { headers, visible } = latest.current;
      if (!headers?.height.current || !horizontal.current || !headers.viewport.current)
        return draw(0, 0);
      const { width, columnWidth, headerHeight, trackHeight } = latest.current.geometry;
      const top = headers.top.current + headerHeight;
      edges.track(
        {
          x: scrollX.current,
          y: headers.scroll.current,
          width,
          height: headers.height.current,
          maxX: Math.max(0, visible.length * columnWidth - width),
          maxY: Math.max(headers.scroll.current, top + trackHeight - headers.height.current),
          headerHeight,
          scrollX: (x) => horizontal.current?.scrollTo({ x, animated: false }),
          scrollY: (y) => headers.viewport.current?.scrollTo({ y, animated: false }),
        },
        x,
        top + y,
        released,
        draw,
      );
    },
  }));
  const arrivals = calendar.pickupTimes?.filter(
    (iso) => todayIn(calendar.location.timezone, new Date(iso)) === date,
  );
  const pickups = arrivals?.length ? (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, paddingVertical: 4 }}>
      {arrivals.map((iso, i) => (
        <Text
          key={iso + i}
          style={{
            color: colors.ink,
            fontSize: 13,
            fontWeight: '600',
            backgroundColor: colors.card,
            borderRadius: 8,
            padding: 5,
          }}
        >
          {pickupLabel(t)} ~{clockText(timeIn(iso, calendar.location.timezone))}
        </Text>
      ))}
    </View>
  ) : null;
  if (!columns.length)
    return (
      <View>
        {pickups}
        <Text style={{ color: colors.text }}>{t.day.nobodyWorks}</Text>
      </View>
    );
  return (
    <View>
      {pickups}
      {props.detailed && columns.length > 1 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          {columns.map(({ person }) => (
            <Button
              key={person.id}
              compact
              kind="secondary"
              label={person.displayName}
              selected={person.id === focused?.person.id}
              onPress={() => setPicked(person.id)}
            />
          ))}
        </View>
      )}
      <View
        ref={props.headers?.group}
        style={styles.group}
        onLayout={(e) => {
          setWidth(e.nativeEvent.layout.width);
          props.headers?.measure();
        }}
      >
        <View style={{ width: axis, marginTop: headerHeight }}>
          <HourScale begin={begin} finish={finish} scale={scale} />
        </View>
        <ScrollView
          testID="calendar-columns"
          ref={horizontal}
          onScroll={({ nativeEvent }) => {
            scrollX.current = nativeEvent.contentOffset.x;
          }}
          scrollEventThrottle={16}
          removeClippedSubviews={false}
          horizontal
          scrollEnabled={!locked}
          style={{ flex: 1 }}
          nestedScrollEnabled
        >
          {width > 0 &&
            visible.map(({ person, items, shifts, gaps, lanes }, index) => (
              <View
                key={date + person.id}
                testID={'calendar-column-' + person.id}
                style={{
                  width: columnWidth,
                  // Keep the shadow of the lifted block above the next column.
                  zIndex: slot?.staffId === person.id ? 1 : undefined,
                }}
              >
                <CalendarColumnHeader
                  offset={props.headers?.offset}
                  offDuty={person.id && !shifts.length ? t.day.offDuty : null}
                  accessibilityRole="button"
                  accessibilityLabel={
                    person.displayName + (shifts.length ? ' · ' + shifts.map(label).join(', ') : '')
                  }
                  aria-expanded={expanded === person.id}
                  onPress={() => setExpanded(expanded === person.id ? null : person.id)}
                  style={[styles.columnHeader, { height: headerHeight }]}
                >
                  {expanded === person.id && (
                    <Text style={[{ color: colors.text }, styles.avatar]}>
                      {person.displayName
                        .trim()
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((n) => n[0])
                        .join('')}
                    </Text>
                  )}
                  <Text numberOfLines={1} style={[{ color: colors.text }, styles.name]}>
                    {person.displayName}
                  </Text>
                  {(expanded === person.id || (!shifts.length && !!person.id)) && (
                    <Text numberOfLines={1} style={styles.hours}>
                      {shifts.map(label).join(', ') || (person.id ? t.day.offDuty : '—')}
                    </Text>
                  )}
                </CalendarColumnHeader>
                <StaffGrid
                  {...handlers}
                  t={t}
                  api={props.api}
                  salon={salon}
                  date={date}
                  mine={props.mine}
                  rights={props.rights}
                  targets={props.targets}
                  dayVisits={props.dayVisits}
                  // What may be moved and what is running now depend on the time.
                  minute={Math.floor(serverNow() / 60_000)}
                  calendar={calendar}
                  saveBlock={saveBlock}
                  lock={lockScroll}
                  person={person}
                  column={index}
                  columnWidth={columnWidth}
                  edit={
                    edit &&
                    (edit.staffId === person.id || items.some((item) => item.id === edit.item.id))
                      ? edit
                      : null
                  }
                  saving={!!edit?.saving}
                  lift={lift}
                  slot={slot?.staffId === person.id ? slot : null}
                  setSlot={setSlot}
                  items={items}
                  shifts={shifts}
                  gaps={gaps}
                  lanes={lanes}
                  begin={begin}
                  finish={finish}
                  scale={scale}
                />
              </View>
            ))}
        </ScrollView>
      </View>
    </View>
  );
}

const StaffGrid = memo(function StaffGrid(
  props: Omit<Props, 'detailed' | 'headers' | 'filter' | 'onMoved'> & {
    minute: number;
    trackMove: (
      x: number,
      y: number,
      released: boolean,
      draw: (dx: number, dy: number) => void,
    ) => void;
    person: Calendar['staff'][number];
    column: number;
    columnWidth: number;
    destination: (
      index: number,
    ) => { person: { id: string }; items: GridItem[]; gaps: Span[] } | undefined;
    /** The change of a card in this column; `saving` is for a change in any of them. */
    edit: GridEdit | null;
    saving: boolean;
    saveVisit: NonNullable<Props['onMoved']>;
    saveBlock: (block: TimeBlock) => void;
    lift: (edit: GridEdit | null) => void;
    slot: HeldSlot | null;
    setSlot: Dispatch<SetStateAction<HeldSlot | null>>;
    shifts: Span[];
    gaps: Span[];
    lanes: Map<GridItem, Lane>;
    items: GridItem[];
    begin: number;
    finish: number;
    scale: number;
  },
) {
  const {
    api,
    t,
    person,
    calendar,
    date,
    salon,
    rights,
    targets,
    lock,
    shifts,
    items,
    gaps,
    edit,
    slot,
    setSlot,
    begin,
    finish,
    scale,
  } = props;
  const step = salonStep(calendar.location.slotStepMinutes);
  const timezone = calendar.location.timezone;
  const skipped = useMemo(() => skippedMinutes(date, timezone), [date, timezone]);
  const { fontScale } = useWindowDimensions();
  const [failure, setFailure] = useState<{ at: number; message: string } | null>(null);
  const [pending, setPending] = useState(false);
  /** Visits under the new place of a block. The block waits there for the answer. */
  const [covered, setCovered] = useState<{ count?: number; block: () => void } | null>(null);
  // Repeating exactly the agreed change after a lost answer does not ask again.
  const agreed = useRef('');
  const writing = useRef(false);
  const selection = (span: Span): CalendarSelection => ({
    ...span,
    step,
    date,
    staffId: person.id,
  });
  const mayVisit = (staffId: string) =>
    mayInColumn(rights, props.mine, staffId, 'createOwnAppointments');
  const canVisit = mayVisit(person.id);
  // On a read-only colleague's visit the API hides even a recorded payment as null.
  const canSeePayment =
    salon.role !== 'staff' ||
    person.id === props.mine ||
    !!rights?.permissions.manageAllAppointments;
  const mayBlock = (staffId: string) => canRemoveBlock({ staffId }, targets);
  const canBlock = mayBlock(person.id);
  async function act(action: CalendarAction, span: Span, block?: TimeBlock) {
    if (writing.current) return;
    writing.current = true;
    setPending(true);
    setFailure(null);
    try {
      await props.onAction(action, selection(span), block);
      setSlot(null);
    } catch (e) {
      setFailure({
        at: span.start,
        message:
          e instanceof Error && e.message === t.newVisit.noServices
            ? t.newVisit.noServices
            : errorText(e, t),
      });
    } finally {
      writing.current = false;
      setPending(false);
    }
  }
  /**
   * Lift a block at the held place, then carry it whole. A tap starts it at the finger, a hold
   * carries it above the finger.
   */
  function hold(gap: Span, y: number, dy: number, x: number, menu: boolean, tap = false) {
    if (writing.current || props.saving) return;
    setFailure(null);
    // A slight drift during a hold must not move the block.
    const at = gap.start + (y + (Math.abs(dy) <= 4 ? 0 : dy)) / scale;
    const over = props.column + Math.floor(x / props.columnWidth);
    setSlot((current) => {
      // Over a column that cannot take the block, it stays in the last one that could.
      for (const column of [over, current?.column ?? props.column, props.column]) {
        const target = props.destination(column);
        if (!target) continue;
        const staffId = target.person.id;
        if (salon.role === 'staff' && !mayVisit(staffId) && !mayBlock(staffId)) continue;
        // At first only the range under the finger, even right next to a visit.
        const gaps = Math.abs(dy) <= 4 && column === props.column ? [gap] : target.gaps;
        const span = tap ? placeSlot(gaps, at, step) : slotAbove(gaps, at, step);
        if (!span) continue;
        return current?.staffId === staffId &&
          current.start === span.start &&
          current.end === span.end &&
          current.menu === menu
          ? current
          : { ...span, staffId, column, menu };
      }
      return null;
    });
  }
  function closeMenu() {
    if (writing.current) return;
    setFailure(null);
    setSlot(null);
  }
  const [dayOff, setDayOff] = useState<GridItem | null>(null);
  async function removeDayOff(off: NonNullable<GridItem['off']>) {
    if (writing.current) return;
    writing.current = true;
    setPending(true);
    setFailure(null);
    try {
      await api.removeTimeOff(salon.orgId, salon.locationId, off.staffId, off.id).catch((e) => {
        // Already removed: by another admin, or by a request whose answer was lost.
        if (!(e instanceof ApiError && e.status === 404)) throw e;
      });
      await props.refresh().catch(() => undefined);
      setDayOff(null);
    } catch (e) {
      setFailure({ at: begin, message: errorText(e, t) || t.error.network });
    } finally {
      writing.current = false;
      setPending(false);
    }
  }
  const dragging = useRef(false);
  function cancelEdit(item: GridItem) {
    // A swipe before the long press is ordinary scrolling.
    if (!dragging.current) return;
    dragging.current = false;
    props.lift(null);
    setFailure({ at: item.start, message: gridEditCancelled(t) });
  }
  function drag(item: GridItem, resize: boolean, dy: number, released: boolean, x = 0) {
    if (writing.current || props.saving) return;
    dragging.current = true;
    const canSwitch = !resize && (item.visit || item.block?.staffId);
    const column = canSwitch ? props.column + Math.floor(x / props.columnWidth) : props.column;
    const target = props.destination(column);
    if (
      !target ||
      (item.visit &&
        salon.role === 'staff' &&
        !mayInColumn(rights, props.mine, target.person.id, 'changeOwnAppointments')) ||
      (item.block?.staffId && !canRemoveBlock({ staffId: target.person.id }, targets))
    ) {
      if (released) cancelEdit(item);
      return;
    }
    const staffId = target.person.id;
    // A slight drift during a hold must not snap an existing off-grid time.
    const extending = resize && item.visit && Date.parse(item.visit.start) <= serverNow();
    const next =
      Math.abs(dy) <= 4 || (extending && dy < 0)
        ? { start: item.start, end: item.end }
        : resize
          ? { start: item.start, end: resizeEnd(item, dy / scale, step) }
          : shiftStart(item, Math.round((item.start + dy / scale) / step) * step);
    setFailure(null);
    setSlot(null);
    if (!released) {
      props.lift({ ...next, item, staffId, resize, saving: false });
      return;
    }
    dragging.current = false;
    props.lift(null);
    if (staffId === person.id && next.start === item.start && next.end === item.end) return;
    void save(item, next, resize, staffId, target.items);
  }
  async function save(
    item: GridItem,
    next: Span,
    resize: boolean,
    staffId: string,
    destination: GridItem[],
    anyway = false,
  ) {
    const fail = (message: string) => setFailure({ at: item.start, message });
    const range = gridEditRange(
      date,
      timezone,
      next,
      skipped,
      resize ? undefined : item.end - item.start,
    );
    if (!range) {
      fail(t.blocks.badRange);
      return;
    }
    const conflict = item.visit
      ? visitConflicts(calendar, item.visit, range.end, range.start, staffId)
      : // The server counts the visits in the way, and the person decides.
        destination.some(
          (other) =>
            other.id !== item.id &&
            !other.visit &&
            !other.id.endsWith(BUFFER) &&
            overlaps(next, other),
        );
    if (conflict) {
      fail(t.touch.overlap);
      return;
    }
    writing.current = true;
    setPending(true);
    props.lift({ ...next, item, staffId, resize, saving: true });
    let saved = false;
    const change = JSON.stringify([item.id, item.block?.version, range, staffId]);
    if (anyway) agreed.current = change;
    try {
      if (item.block) {
        const block = await updateCalendarBlock(api, salon.orgId, salon.locationId, item.block, {
          ...(resize ? { end: range.end } : range),
          ...(staffId === person.id ? {} : { staffId }),
          ...(agreed.current === change ? { allowAppointments: true } : {}),
        });
        props.saveBlock(block);
      } else if (item.visit) {
        const updated = await api.reschedule(
          salon.orgId,
          salon.locationId,
          item.id,
          item.visit.version,
          resize ? item.visit.start : range.start,
          resize ? (Date.parse(range.end) - Date.parse(item.visit.start)) / 60_000 : undefined,
          staffId === person.id ? undefined : staffId,
        );
        props.saveVisit(item.visit, updated);
      }
      saved = true;
      await props.refresh();
      props.lift(null);
    } catch (e) {
      if (item.block && e instanceof ApiError && e.code === 'APPOINTMENTS_IN_THE_WAY') {
        setCovered({
          count: e.affectedCount,
          block: () => void save(item, next, resize, staffId, destination, true),
        });
        return;
      }
      props.lift(null);
      const problem = createProblem(e);
      fail(problem === 'other' ? errorText(e, t) || t.error.network : t.newVisit.problem[problem]);
      if (!saved) await props.refresh().catch(() => undefined);
    } finally {
      writing.current = false;
      setPending(false);
    }
  }
  const choices: { action: CalendarAction; label: string }[] = [];
  if (canVisit) choices.push({ action: 'visit', label: t.touch.visit });
  if (canBlock) choices.push({ action: 'block', label: t.blocks.add });
  // Keep the source responder mounted while the finger crosses into another column.
  const destination =
    edit && (edit.staffId === person.id || (edit.item.block && !edit.item.block.staffId));
  const displayed =
    destination && !items.some((item) => item.id === edit.item.id) ? [...items, edit.item] : items;
  if (finish < begin) return <Text style={{ color: colors.text }}>{t.day.nobodyWorks}</Text>;
  return (
    <View
      style={[styles.track, { height: (finish - begin) * scale }]}
      accessibilityLabel={t.touch.grid}
    >
      <Hatching />
      {shifts.map((shift, i) => (
        <View
          key={i}
          pointerEvents="none"
          style={[
            styles.lane,
            {
              backgroundColor: colors.card,
              top: (shift.start - begin) * scale,
              height: (shift.end - shift.start) * scale,
            },
          ]}
        />
      ))}
      {Array.from({ length: (finish - begin) / 15 }, (_, i) => (
        <View
          key={i}
          pointerEvents="none"
          style={[
            styles.gridLine,
            {
              top: i * 15 * scale,
              backgroundColor: i % 4 === 0 ? colors.gridHour : colors.gridQuarter,
            },
          ]}
        />
      ))}
      {gaps.map((gap) => (
        <View
          key={gap.start}
          style={[
            styles.lane,
            styles.free,
            {
              left: 0,
              top: (gap.start - begin) * scale,
              height: (gap.end - gap.start) * scale,
            },
          ]}
        >
          <CalendarGesture
            holdOnly
            label={t.touch.free + ' ' + label(gap)}
            testID={'free-' + clock(gap.start)}
            onLock={lock}
            onCancel={() => setSlot(null)}
            onTap={(y) => hold(gap, y, 0, 0, true, true)}
            onDrag={(y, dy, end, x) => hold(gap, y, dy, x, end)}
          >
            <View />
          </CalendarGesture>
        </View>
      ))}
      {displayed.map((item) => {
        const active = edit?.item.id === item.id ? edit : null;
        const hidden = !!active && !destination;
        const span = hidden ? item : (active ?? item);
        const moving = active && !hidden && !active.resize && !active.saving;
        // A lifted card takes the whole column, like any card without an overlap.
        const lane = (active && !hidden ? undefined : props.lanes.get(item)) ?? WHOLE;
        const itemWidth = props.columnWidth / lane.count;
        // The gesture reports x from the left edge of this card, not of the column.
        const inset = props.lanes.get(item) ?? WHOLE;
        const left = (inset.index * props.columnWidth) / inset.count;
        // A day off lasts until midnight, the calendar only shows the working hours of it.
        const top = active ? span.start : Math.max(begin, span.start);
        const bottom = active ? span.end : Math.min(finish, span.end);
        if (bottom <= top) return null;
        const cut = bottom - top < span.end - span.start;
        const itemHeight = (bottom - top) * scale;
        if (edit?.item.visit && item.id === edit.item.id + BUFFER) return null;
        const mayRemoveOff = !!item.off && salon.role !== 'staff';
        const mayEditBlock = !!item.block && canRemoveBlock(item.block, targets);
        const canChange =
          item.whole &&
          !cut &&
          (item.block
            ? mayEditBlock
            : item.visit &&
              (salon.role !== 'staff' ||
                mayInColumn(rights, props.mine, person.id, 'changeOwnAppointments')));
        const now = serverNow();
        const editable = canChange && (!item.visit || mayMoveOrCancel(item.visit, true, now));
        // A running appointment can grow at the end, but its start stays locked.
        const canExtend =
          canChange && item.visit?.status === 'confirmed' && Date.parse(item.visit.end) > now;
        const tap = () => {
          if (item.kind === 'visit') props.onVisit(item.id);
          else if (item.block && mayEditBlock) void act('block', item, item.block);
          else if (mayRemoveOff) {
            setFailure(null);
            setDayOff(item);
          }
        };
        const category = item.visit
          ? item.kind === 'busy'
            ? t.visit.status.held
            : t.visit.title
          : item.block
            ? t.blocks.title
            : item.title;
        const description =
          (category === item.title ? category : category + ' · ' + item.title) + ' ' + label(span);
        const visit = item.visit;
        const dayVisit = props.dayVisits?.get(item.id);
        const appearance = visit && calendarVisit(visit, t, now, canSeePayment);
        const marker = appearance?.marker;
        const visitLabel = dayVisit
          ? dayVisitLabel({ ...dayVisit, start: clock(span.start) }, t.day.walkIn)
          : description;
        const current = appearance?.current;
        // On marked cards, fit the name beside the start if two lines and the frame won't fit.
        const singleLine = marker && itemHeight < 26 * fontScale + 4;
        const clientName = visit?.customer?.name || t.day.walkIn;
        const showService = moving || itemHeight >= 40 * fontScale;
        const contentHeight = visit ? (appearance?.hint ? 52 : 40) : 26;
        const itemText = hidden ? null : (
          <View pointerEvents="none" testID={moving ? 'calendar-lifted' : undefined}>
            <Text
              style={[
                styles.itemText,
                itemWidth < 100 && styles.compactTime,
                current && styles.light,
              ]}
              numberOfLines={1}
            >
              {marker && <Text style={styles.marker}>{marker.symbol} </Text>}
              {singleLine || itemWidth < (marker ? 78 : 64) * fontScale
                ? // A shared column has room for the start only. The spoken label keeps the rest.
                  clockText(clock(span.start))
                : visit || active
                  ? label(span)
                  : (span.start === 0 && span.end === 1440
                      ? ''
                      : clockText(clock(span.start)) + ' · ') +
                    (item.block && props.dayVisits ? t.day.blocked : item.title)}
              {singleLine && ' · ' + clientName}
            </Text>
            {active && !visit && (
              <Text style={styles.itemText} numberOfLines={1}>
                {item.title}
              </Text>
            )}
            {visit && !singleLine && (
              <>
                <Text numberOfLines={1} style={[styles.client, current && styles.light]}>
                  {clientName}
                </Text>
                {showService && (
                  <Text numberOfLines={1} style={[styles.itemText, current && styles.light]}>
                    {item.title}
                  </Text>
                )}
                {showService && !!appearance?.hint && (
                  <Text numberOfLines={1} style={[styles.itemText, current && styles.light]}>
                    {appearance.hint}
                  </Text>
                )}
              </>
            )}
          </View>
        );
        return (
          <View
            testID={visit && !hidden ? 'calendar-visit-' + item.id : undefined}
            aria-hidden={hidden}
            pointerEvents={active?.saving ? 'none' : 'auto'}
            // Remount the gesture if another admin edits the held card during a refresh.
            key={[item.id, item.start, visit?.version ?? item.block?.version].join('/')}
            style={[
              styles.lane,
              styles.item,
              appearance?.style,
              moving && styles.lifted,
              // A card held over blocked time stays above it.
              active && !hidden && { zIndex: 2 },
              hidden && { opacity: 0 },
              {
                left: lane.index * itemWidth,
                right: undefined,
                width: itemWidth,
                top: (top - begin) * scale,
                height: Math.max(2, itemHeight),
                minHeight: moving ? contentHeight * fontScale : undefined,
              },
            ]}
          >
            {!visit && <Hatching />}
            {item.kind === 'visit' || mayEditBlock || mayRemoveOff ? (
              <CalendarGesture
                label={marker ? visitLabel + ' · ' + marker.label : visitLabel}
                onLock={lock}
                onCancel={() => cancelEdit(item)}
                onTap={tap}
                onLift={
                  editable && item.visit ? (x) => drag(item, false, 0, false, left + x) : undefined
                }
                onDrag={(y, dy, end, x) => {
                  if (editable && item.visit && !writing.current && !props.saving) {
                    props.trackMove(
                      props.column * props.columnWidth + left + x,
                      (item.start - begin) * scale + y + dy,
                      end,
                      (scrollX, scrollY) =>
                        drag(item, false, dy + scrollY, end, left + x + scrollX),
                    );
                  } else if (editable) drag(item, false, dy, end, left + x);
                  // A day off or a cut block does not move, so a hold opens it like a tap.
                  else if (end && !item.visit && Math.abs(dy) <= 7) tap();
                }}
              >
                {itemText}
              </CalendarGesture>
            ) : (
              <View accessible accessibilityRole="text" accessibilityLabel={description}>
                {itemText}
              </View>
            )}
            {(editable || canExtend) && (
              <View style={[styles.handle, { height: Math.min(14, itemHeight / 3) }]}>
                <CalendarGesture
                  label={t.touch.resize + ' · ' + item.title}
                  testID={hidden ? undefined : 'resize-' + item.id}
                  onLock={lock}
                  onCancel={() => cancelEdit(item)}
                  onTap={tap}
                  onDrag={(_, dy, end) => drag(item, true, dy, end)}
                >
                  <View />
                </CalendarGesture>
              </View>
            )}
          </View>
        );
      })}
      <NowLine begin={begin} finish={finish} scale={scale} />
      {slot && (
        <View
          testID="calendar-slot"
          pointerEvents="none"
          style={[
            styles.lane,
            styles.lifted,
            styles.slot,
            {
              // A short range at the end of the day still leaves room for its time.
              top: Math.min(
                (slot.start - begin) * scale,
                (finish - begin) * scale - SLOT_TEXT * fontScale,
              ),
              height: (slot.end - slot.start) * scale,
              minHeight: SLOT_TEXT * fontScale,
            },
          ]}
        >
          <Text numberOfLines={1} style={styles.slotTime}>
            {label(slot)}
          </Text>
        </View>
      )}
      {slot?.menu && (
        <Modal transparent onRequestClose={closeMenu}>
          <View style={styles.backdrop}>
            <View
              testID="slot-menu"
              style={styles.menu}
              accessibilityViewIsModal
              onAccessibilityEscape={closeMenu}
            >
              <Text style={styles.menuTitle}>
                {person.displayName} · {label(slot)}
              </Text>
              {choices.map(({ action, label }) => (
                <View key={action} style={styles.menuRow}>
                  <Button
                    kind="link"
                    label={label}
                    disabled={pending}
                    onPress={() => act(action, slot)}
                  />
                </View>
              ))}
              <View style={styles.menuRow}>
                <Button
                  kind="link"
                  label={t.blocks.cancel}
                  disabled={pending}
                  onPress={closeMenu}
                />
              </View>
              {failure && (
                <View style={[styles.menuRow, { padding: 12 }]}>
                  <ErrorText>{failure.message}</ErrorText>
                </View>
              )}
            </View>
            {/* Behind the card, but after it in order: focus starts at the first action. */}
            <Pressable
              accessible={false}
              testID="slot-menu-backdrop"
              style={StyleSheet.absoluteFill}
              onPress={closeMenu}
            />
          </View>
        </Modal>
      )}
      {dayOff?.off && (
        <Modal transparent onRequestClose={() => setDayOff(null)}>
          <View style={styles.backdrop}>
            <View testID="day-off-menu" style={styles.menu} accessibilityViewIsModal>
              <Text style={styles.menuTitle}>
                {person.displayName} · {dayOff.title}
                {'\n'}
                {offRange(dayOff.off, calendar.location.timezone)}
              </Text>
              <Text style={styles.menuText}>{t.blocks.removeAsk}</Text>
              <View style={styles.menuRow}>
                <Button
                  kind="link"
                  label={t.blocks.remove}
                  disabled={pending}
                  onPress={() => void removeDayOff(dayOff.off!)}
                />
              </View>
              <View style={styles.menuRow}>
                <Button
                  kind="link"
                  label={t.blocks.cancel}
                  disabled={pending}
                  onPress={() => setDayOff(null)}
                />
              </View>
              {failure && (
                <View style={[styles.menuRow, { padding: 12 }]}>
                  <ErrorText>{failure.message}</ErrorText>
                </View>
              )}
            </View>
          </View>
        </Modal>
      )}
      {covered && (
        <VisitsInTheWay
          t={t}
          count={covered.count}
          onBlock={() => {
            setCovered(null);
            covered.block();
          }}
          onBack={() => {
            setCovered(null);
            props.lift(null);
          }}
        />
      )}
      {failure && !slot?.menu && !dayOff && (
        <View style={[styles.popup, { top: (failure.at - begin) * scale }]}>
          <ErrorText>{failure.message}</ErrorText>
          <Button compact kind="link" label={t.visit.close} onPress={() => setFailure(null)} />
        </View>
      )}
    </View>
  );
});
// An 8 px diagonal tile repeats without adding a view for every stripe.
const hatch = {
  uri: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAKklEQVR4nGMI8HeTA2IGXBinBBTL4ZXEZ4IcPivk8LkBw8F4JZEV4PQqACFCOjGPHgU9AAAAAElFTkSuQmCC',
};
function Hatching() {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <ImageBackground
        accessible={false}
        resizeMode="repeat"
        source={hatch}
        // The stripes are dark by themselves.
        imageStyle={colors.dark && { tintColor: colors.ink }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}
const styles = themedStyles(() => ({
  group: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderRadius: 16,
    overflow: 'hidden',
  },
  columnHeader: { height: 72, alignItems: 'center', justifyContent: 'center', gap: 2 },
  avatar: {
    borderRadius: 13,
    overflow: 'hidden',
    textAlign: 'center',
    width: 26,
    lineHeight: 26,
    backgroundColor: colors.blocked,
    fontWeight: '700',
    fontSize: 11,
  },
  name: { fontWeight: '700', fontSize: 12 },
  hours: { fontSize: 10, color: colors.muted },
  track: { position: 'relative', backgroundColor: colors.background },
  lane: { position: 'absolute', left: 0, right: 0 },
  gridLine: { position: 'absolute', left: 0, right: 0, height: 1 },
  free: { backgroundColor: 'transparent' },
  item: {
    overflow: 'hidden',
    borderRadius: 5,
    borderWidth: 1,
    borderColor: colors.blockedBorder,
    backgroundColor: colors.blocked,
  },
  itemText: { color: colors.ink, fontSize: 10, lineHeight: 12, paddingHorizontal: 3 },
  marker: { fontWeight: '800', fontSize: 12 },
  compactTime: { paddingHorizontal: 1 },
  client: {
    color: colors.ink,
    fontSize: 12,
    lineHeight: 14,
    fontWeight: '700',
    paddingHorizontal: 3,
  },
  light: { color: colors.onVisitInk },
  handle: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  lifted: {
    zIndex: 2,
    boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
  },
  slot: {
    borderRadius: 5,
    borderStyle: 'dashed',
    borderWidth: 1,
    borderColor: colors.ink,
    backgroundColor: colors.card,
  },
  slotTime: {
    color: colors.ink,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    paddingHorizontal: 2,
    paddingTop: 1,
  },
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  menu: {
    zIndex: 1,
    width: '100%',
    maxWidth: 280,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: colors.card,
  },
  menuTitle: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    textAlign: 'center',
    color: colors.muted,
  },
  menuText: { paddingHorizontal: 12, paddingBottom: 12, textAlign: 'center', color: colors.ink },
  menuRow: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  popup: {
    position: 'absolute',
    zIndex: 5,
    left: 1,
    right: 3,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    padding: 4,
    elevation: 4,
  },
}));
