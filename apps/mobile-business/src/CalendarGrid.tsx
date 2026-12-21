import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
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
import { CalendarGesture } from './CalendarGesture';
import {
  clock,
  freeRanges,
  gridEditRange,
  gridItems,
  minutes,
  overlaps,
  visitConflicts,
  resizeEnd,
  salonStep,
  selectRange,
  shiftStart,
  skippedMinutes,
  updateCalendarBlock,
  type GridItem,
  type Span,
  type CalendarAction,
  type CalendarSelection,
} from './calendarTouch';
import { errorText } from './errors';
import type { Dictionary } from './i18n';
import { createProblem, mayAddVisits, mayMoveOrCancel } from './newVisit';
import { calendarVisit } from './calendarVisit';
import { Button, colors, ErrorText } from './ui';
import { CalendarColumnHeader, type useColumnHeaders } from './CalendarColumnHeader';
import type { SalonChoice } from './screens/SalonsScreen';

export type CalendarViewport = RefObject<ComponentRef<typeof ScrollView> | null>;

type Props = {
  detailed?: boolean;
  headers?: ReturnType<typeof useColumnHeaders>;
  dayVisits?: ReadonlyMap<string, DayVisit>;
  viewport: CalendarViewport;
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
type LiftedVisit = Span & { column: number; customer: string };
const label = (s: Span) => clock(s.start) + '–' + clock(s.end);

export function CalendarGrid(props: Props) {
  const { calendar, salon, filter, mine, date } = props;
  const { t } = props;
  const dimensions = useWindowDimensions();
  const [width, setWidth] = useState(dimensions.width);
  const [lifted, setLifted] = useState<LiftedVisit | null>(null);
  const [locked, setLocked] = useState(false);
  const lift = (next: LiftedVisit | null) => {
    // Movement inside the same time slot does not change the preview.
    setLifted((prev) =>
      prev?.column === next?.column && prev?.start === next?.start ? prev : next,
    );
  };
  const lock = props.lock;
  const lockScroll = useCallback(
    (value: boolean) => {
      setLocked(value);
      if (!value) setLifted(null);
      lock(value);
    },
    [lock],
  );
  const columns = useMemo(() => {
    // A salon can block the whole location before adding its first specialist.
    const staff =
      calendar.staff.length || salon.role === 'staff'
        ? calendar.staff
        : [{ id: '', displayName: t.blocks.wholeSalon, days: [] }];
    return staff
      .filter((s) => (salon.role !== 'staff' || s.id === mine) && (!filter || s.id === filter))
      .map((person) => ({
        person,
        items: gridItems(calendar, date, person.id, t.blocks.title, t.touch.absence),
        shifts: (person.days.find((d) => d.date === date)?.intervals ?? []).map((i) => ({
          start: minutes(i.start),
          end: minutes(i.end),
        })),
      }));
  }, [calendar, date, salon.role, mine, filter, t]);
  const [picked, setPicked] = useState<string>();
  const [expanded, setExpanded] = useState<string | null>(null);
  const headerHeight = Math.ceil((expanded ? 78 : 46) * Math.max(1, dimensions.fontScale));
  const focused = columns.find((c) => c.person.id === picked) ?? columns[0];
  const visible = props.detailed && focused ? [focused] : columns;
  const spans = visible.flatMap((c) => [...c.shifts, ...c.items]);
  // A closed day still has a header row, with a zero-height time axis.
  if (columns.length && !spans.length) spans.push({ start: 0, end: 0 });
  const begin = Math.floor(Math.min(...spans.map((s) => s.start)) / 60) * 60;
  const finish = Math.ceil(Math.max(...spans.map((s) => s.end)) / 60) * 60;
  const { fontScale } = dimensions;
  const scale =
    props.detailed || fontScale > 1.15
      ? Math.max(
          2,
          Math.ceil(20 * Math.max(1, fontScale)) / salonStep(calendar.location.slotStepMinutes),
        )
      : 1.2;
  const axis = Math.ceil(39 * Math.max(1, fontScale));
  const now = new Date();
  const minute =
    date === todayIn(calendar.location.timezone, now)
      ? minutes(timeIn(now.toISOString(), calendar.location.timezone))
      : NaN;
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
          {pickupLabel(t)} ~{timeIn(iso, calendar.location.timezone)}
        </Text>
      ))}
    </View>
  ) : null;
  if (!columns.length || !spans.length)
    return (
      <View>
        {pickups}
        <Text>{t.day.nobodyWorks}</Text>
      </View>
    );
  const columnWidth = Math.max(104 * fontScale, (width - axis) / Math.min(3, visible.length));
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
          {Array.from({ length: (finish - begin) / 60 }, (_, i) => (
            <Text key={i} style={[styles.tick, { top: i * 60 * scale }]}>
              {clock(begin + i * 60)}
            </Text>
          ))}
        </View>
        <ScrollView
          testID="calendar-columns"
          horizontal
          scrollEnabled={!locked}
          style={{ flex: 1 }}
          nestedScrollEnabled
        >
          {width > 0 &&
            visible.map(({ person, items, shifts }, index) => (
              <View
                key={date + person.id}
                testID={'calendar-column-' + person.id}
                style={{
                  width: columnWidth,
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
                    <Text style={styles.avatar}>
                      {person.displayName
                        .trim()
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((n) => n[0])
                        .join('')}
                    </Text>
                  )}
                  <Text numberOfLines={1} style={styles.name}>
                    {person.displayName}
                  </Text>
                  {(expanded === person.id || (!shifts.length && !!person.id)) && (
                    <Text numberOfLines={1} style={styles.hours}>
                      {shifts.map(label).join(', ') || (person.id ? t.day.offDuty : '—')}
                    </Text>
                  )}
                </CalendarColumnHeader>
                <StaffGrid
                  {...props}
                  lock={lockScroll}
                  person={person}
                  column={index}
                  columnWidth={columnWidth}
                  destination={(index) => visible[index]?.person.id}
                  lift={lift}
                  items={items}
                  shifts={shifts}
                  begin={begin}
                  finish={finish}
                  scale={scale}
                  minute={minute}
                />
              </View>
            ))}
          {lifted && (
            <View
              pointerEvents="none"
              testID="calendar-lifted"
              style={[
                styles.item,
                styles.lifted,
                {
                  left: lifted.column * columnWidth,
                  width: columnWidth,
                  top: headerHeight + (lifted.start - begin) * scale,
                  minHeight: (lifted.end - lifted.start) * scale,
                },
              ]}
            >
              <Text style={styles.itemText}>{label(lifted)}</Text>
              <Text style={styles.client} numberOfLines={1}>
                {lifted.customer}
              </Text>
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

function StaffGrid(
  props: Props & {
    person: Calendar['staff'][number];
    column: number;
    columnWidth: number;
    destination: (index: number) => string | undefined;
    lift: (visit: LiftedVisit | null) => void;
    shifts: Span[];
    items: GridItem[];
    begin: number;
    finish: number;
    scale: number;
    minute: number;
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
    begin,
    finish,
    scale,
    minute,
  } = props;
  const step = salonStep(calendar.location.slotStepMinutes);
  const timezone = calendar.location.timezone;
  const skipped = useMemo(() => skippedMinutes(date, timezone), [date, timezone]);
  const gaps = useMemo(
    () => freeRanges(shifts, skipped ? [...items, skipped] : items, step),
    [shifts, items, skipped, step],
  );
  const [preview, setPreview] = useState<(Span & { menuAt?: number; id?: string }) | null>(null);
  const track = useRef<ComponentRef<typeof View>>(null);
  const [menuHeight, setMenuHeight] = useState(0);
  const [menuTop, setMenuTop] = useState<number>();
  const { height, width, fontScale } = useWindowDimensions();
  const menuAt = preview?.menuAt;
  const { viewport } = props;
  useLayoutEffect(() => {
    if (menuAt === undefined || !menuHeight) return;
    let active = true;
    viewport.current?.measureInWindow((_, viewportY, _width, viewportHeight) => {
      track.current?.measureInWindow((_, trackY) => {
        if (!active) return;
        const top = viewportY - trackY;
        const bottom = top + viewportHeight;
        const below = menuAt + 8;
        const preferred = below + menuHeight <= bottom ? below : menuAt - menuHeight - 8;
        setMenuTop(Math.max(top, Math.min(preferred, bottom - menuHeight)));
      });
    });
    return () => {
      active = false;
    };
  }, [menuAt, menuHeight, viewport, height, width, fontScale]);
  const [failure, setFailure] = useState<{ at: number; message: string } | null>(null);
  const [pending, setPending] = useState(false);
  const writing = useRef(false);
  const selection = (span: Span): CalendarSelection => ({
    ...span,
    step,
    date,
    staffId: person.id,
  });
  const canVisit = !!rights && mayAddVisits(rights, props.mine);
  const canBlock = canRemoveBlock({ staffId: person.id }, targets);
  async function act(action: CalendarAction, span: Span, block?: TimeBlock) {
    if (writing.current) return;
    writing.current = true;
    setPending(true);
    setFailure(null);
    try {
      await props.onAction(action, selection(span), block);
      setPreview(null);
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
  function mark(gap: Span, y: number, delta: number, menu: boolean) {
    if (writing.current || (!canVisit && !canBlock && salon.role === 'staff')) return;
    const anchor = gap.start + y / scale;
    setFailure(null);
    const cursor = anchor + delta / scale;
    const endPoint = Math.max(gap.start, Math.min(cursor, gap.end));
    setPreview({
      ...selectRange(anchor, cursor, step, gap),
      menuAt: menu ? (endPoint - begin) * scale : undefined,
    });
  }
  function drag(item: GridItem, resize: boolean, dy: number, released: boolean, x = 0) {
    if (writing.current) return;
    const moving = !resize && item.visit;
    const column = moving ? props.column + Math.floor(x / props.columnWidth) : props.column;
    const staffId = props.destination(column);
    if (moving && (!staffId || released)) props.lift(null);
    if (staffId === undefined) return;
    const next = resize
      ? { start: item.start, end: resizeEnd(item, dy / scale, step) }
      : shiftStart(
          item,
          Math.abs(dy) <= 4 ? item.start : Math.round((item.start + dy / scale) / step) * step,
        );
    if (!released) {
      setFailure(null);
      if (moving) {
        setPreview(null);
        props.lift({ ...next, column, customer: moving.customer?.name || t.day.walkIn });
      } else setPreview({ ...next, id: item.id });
      return;
    }
    setPreview(null);
    if (staffId === person.id && (dy === 0 || (next.start === item.start && next.end === item.end)))
      return;
    void save(item, next, resize, staffId);
  }
  async function save(item: GridItem, next: Span, resize: boolean, staffId: string) {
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
      : items.some(
          (other) =>
            other.id !== item.id && other.id !== item.id + '-buffer' && overlaps(next, other),
        );
    if (conflict) {
      fail(t.touch.overlap);
      return;
    }
    writing.current = true;
    setPending(true);
    if (staffId === person.id) setPreview({ ...next, id: item.id });
    let saved = false;
    try {
      if (item.block)
        await updateCalendarBlock(
          api,
          salon.orgId,
          salon.locationId,
          item.block,
          resize ? { end: range.end } : range,
        );
      else if (item.visit)
        await api.reschedule(
          salon.orgId,
          salon.locationId,
          item.id,
          item.visit.version,
          resize ? item.visit.start : range.start,
          resize ? (Date.parse(range.end) - Date.parse(item.visit.start)) / 60_000 : undefined,
          staffId === person.id ? undefined : staffId,
        );
      saved = true;
      await props.refresh();
    } catch (e) {
      setPreview(null);
      const problem = createProblem(e);
      fail(
        e instanceof ApiError && e.code === 'APPOINTMENTS_IN_THE_WAY'
          ? t.blocks.inTheWay
          : problem === 'other'
            ? errorText(e, t) || t.error.network
            : t.newVisit.problem[problem],
      );
      if (!saved) await props.refresh().catch(() => undefined);
    } finally {
      setPreview(null);
      writing.current = false;
      setPending(false);
    }
  }
  const menu = preview?.menuAt !== undefined && (
    <>
      {canVisit && (
        <Button
          compact
          kind="link"
          label={t.touch.visit}
          disabled={pending}
          onPress={() => act('visit', preview)}
        />
      )}
      {canBlock && (
        <Button
          compact
          kind="link"
          label={t.blocks.add}
          disabled={pending}
          onPress={() => act('block', preview)}
        />
      )}
      {salon.role !== 'staff' && (
        <Button
          compact
          kind="link"
          label={t.touch.absence}
          disabled={pending}
          onPress={() => act('absence', preview)}
        />
      )}
      <Button
        compact
        kind="link"
        label={t.blocks.cancel}
        disabled={pending}
        onPress={() => setPreview(null)}
      />
    </>
  );
  if (finish < begin) return <Text>{t.day.nobodyWorks}</Text>;
  return (
    <View
      ref={track}
      collapsable={false}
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
            { top: i * 15 * scale, backgroundColor: i % 4 === 0 ? '#d5d4ce' : '#eeede9' },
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
            onCancel={() => setPreview(null)}
            onTap={(y) => mark(gap, y, 0, true)}
            onDrag={(y, dy, end) => mark(gap, y, dy, end)}
          >
            <View />
          </CalendarGesture>
        </View>
      ))}
      {items.map((item) => {
        const mayEditBlock = !!item.block && canRemoveBlock(item.block, targets);
        const editable =
          item.whole &&
          (item.block
            ? mayEditBlock
            : item.visit &&
              mayMoveOrCancel(
                item.visit,
                salon.role !== 'staff' ||
                  (props.mine === person.id && !!rights?.permissions.changeOwnAppointments),
              ));
        const tap = () => {
          if (item.kind === 'visit') props.onVisit(item.id);
          else if (item.block && mayEditBlock) void act('block', item, item.block);
        };
        const category = item.visit
          ? item.kind === 'busy'
            ? t.visit.status.held
            : t.visit.title
          : item.block
            ? t.blocks.title
            : item.title;
        const description =
          (category === item.title ? category : category + ' · ' + item.title) + ' ' + label(item);
        const visit = item.visit;
        const dayVisit = props.dayVisits?.get(item.id);
        const appearance = visit && calendarVisit(visit, t);
        const current = appearance?.current;
        const showService = (item.end - item.start) * scale >= 40 * fontScale;
        const itemText = (
          <View pointerEvents="none">
            <Text style={[styles.itemText, current && styles.light]} numberOfLines={1}>
              {visit
                ? label(item)
                : clock(item.start) +
                  ' · ' +
                  (item.block && props.dayVisits ? t.day.blocked : item.title)}
            </Text>
            {visit && (
              <>
                <Text numberOfLines={1} style={[styles.client, current && styles.light]}>
                  {visit.customer?.name || t.day.walkIn}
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
            testID={visit ? 'calendar-visit-' + item.id : undefined}
            key={item.id + '/' + item.start}
            style={[
              styles.lane,
              styles.item,
              appearance?.style,
              {
                left: 0,
                top: (item.start - begin) * scale,
                height: Math.max(2, (item.end - item.start) * scale),
              },
            ]}
          >
            {!visit && <Hatching />}
            {item.kind === 'visit' || mayEditBlock ? (
              <CalendarGesture
                label={dayVisit ? dayVisitLabel(dayVisit, t.day.walkIn) : description}
                onLock={lock}
                onCancel={() => setPreview(null)}
                onTap={tap}
                onDrag={(_, dy, end, x) => {
                  if (editable) drag(item, false, dy, end, x);
                }}
              >
                {itemText}
              </CalendarGesture>
            ) : (
              <View accessible accessibilityRole="text" accessibilityLabel={description}>
                {itemText}
              </View>
            )}
            {editable && (
              <View
                style={[
                  styles.handle,
                  { height: Math.min(14, ((item.end - item.start) * scale) / 3) },
                ]}
              >
                <CalendarGesture
                  label={t.touch.resize + ' · ' + item.title}
                  testID={'resize-' + item.id}
                  onLock={lock}
                  onCancel={() => setPreview(null)}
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
      {minute >= begin && minute < finish && (
        <View
          pointerEvents="none"
          style={[
            styles.gridLine,
            { top: (minute - begin) * scale, height: 2, backgroundColor: '#d74639' },
          ]}
        />
      )}
      {preview && (
        <View
          pointerEvents="none"
          style={[
            styles.lane,
            styles.preview,
            {
              left: 0,
              top: (preview.start - begin) * scale,
              height: (preview.end - preview.start) * scale,
            },
          ]}
        >
          <Text style={styles.range}>{label(preview)}</Text>
        </View>
      )}
      {menu &&
        (props.detailed ? (
          <View
            onLayout={(event) => setMenuHeight(event.nativeEvent.layout.height)}
            style={[
              styles.popup,
              { top: menuTop ?? menuAt, opacity: menuTop === undefined ? 0 : 1 },
            ]}
            accessibilityLabel={t.touch.free}
          >
            {menu}
          </View>
        ) : (
          <Modal transparent onRequestClose={() => setPreview(null)}>
            <View style={styles.backdrop}>
              <View style={styles.sheet}>
                <Text style={styles.name}>
                  {person.displayName} · {preview && label(preview)}
                </Text>
                {menu}
                {failure && <ErrorText>{failure.message}</ErrorText>}
              </View>
            </View>
          </Modal>
        ))}
      {failure && (
        <View style={[styles.popup, { top: (failure.at - begin) * scale }]}>
          <ErrorText>{failure.message}</ErrorText>
          <Button compact kind="link" label={t.visit.close} onPress={() => setFailure(null)} />
        </View>
      )}
    </View>
  );
}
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
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}
const styles = StyleSheet.create({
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
    backgroundColor: '#ecebe7',
    fontWeight: '700',
    fontSize: 11,
  },
  name: { fontWeight: '700', fontSize: 12 },
  hours: { fontSize: 10, color: colors.muted },
  track: { position: 'relative', backgroundColor: '#f4f4f2' },
  tick: { position: 'absolute', fontSize: 10, color: colors.muted, left: 3 },
  lane: { position: 'absolute', left: 0, right: 0 },
  gridLine: { position: 'absolute', left: 0, right: 0, height: 1 },
  free: { backgroundColor: 'transparent' },
  item: {
    overflow: 'hidden',
    borderRadius: 5,
    borderWidth: 1,
    borderColor: '#d9d8d2',
    backgroundColor: '#ecebe7',
  },
  itemText: { color: colors.ink, fontSize: 10, lineHeight: 12, paddingHorizontal: 3 },
  client: {
    color: colors.ink,
    fontSize: 12,
    lineHeight: 14,
    fontWeight: '700',
    paddingHorizontal: 3,
  },
  light: { color: '#fff' },
  handle: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  lifted: {
    position: 'absolute',
    zIndex: 2,
    backgroundColor: colors.card,
    borderColor: colors.ink,
    boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
    transform: [{ scale: 1.04 }],
  },
  preview: {
    borderStyle: 'dashed',
    borderWidth: 2,
    borderColor: colors.accent,
    backgroundColor: 'rgba(120,120,120,0.12)',
  },
  range: { alignSelf: 'flex-start', backgroundColor: colors.card, fontWeight: '700' },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.3)' },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 16,
    gap: 4,
  },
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
});
