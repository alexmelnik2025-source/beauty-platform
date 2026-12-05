import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
} from 'react';
import { StyleSheet, Text, View, type ScrollView, useWindowDimensions } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Calendar,
  type PermissionCatalog,
  type TimeBlock,
} from './api';
import { canRemoveBlock } from './blocks';
import { CalendarGesture } from './CalendarGesture';
import {
  clock,
  freeRanges,
  gridEditRange,
  gridItems,
  minutes,
  overlaps,
  resizedVisitConflicts,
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
import { Button, colors, ErrorText } from './ui';
import type { SalonChoice } from './screens/SalonsScreen';

export type CalendarViewport = RefObject<ComponentRef<typeof ScrollView> | null>;

type Props = {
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
const label = (s: Span) => clock(s.start) + '–' + clock(s.end);

export function CalendarGrid(props: Props) {
  const { calendar, salon, filter, mine, date } = props;
  const staff = calendar.staff.filter(
    (s) => (salon.role !== 'staff' || s.id === mine) && (!filter || s.id === filter),
  );
  const [picked, setPicked] = useState<string>();
  const person = staff.find((s) => s.id === picked) ?? staff[0];
  if (!person) return null;
  return (
    <View style={styles.group}>
      {staff.length > 1 && (
        <View style={styles.row}>
          {staff.map((s) => (
            <Button
              key={s.id}
              kind="secondary"
              compact
              label={s.displayName}
              selected={s.id === person.id}
              onPress={() => setPicked(s.id)}
            />
          ))}
        </View>
      )}
      <Text style={styles.name}>{person.displayName}</Text>
      <StaffGrid key={date + person.id} {...props} person={person} />
    </View>
  );
}

function StaffGrid(props: Props & { person: Calendar['staff'][number] }) {
  const { api, t, person, calendar, date, salon, rights, targets, lock } = props;
  const step = salonStep(calendar.location.slotStepMinutes);
  const items = useMemo(
    () => gridItems(calendar, date, person.id, t.blocks.title, t.touch.absence),
    [calendar, date, person.id, t],
  );
  const timezone = calendar.location.timezone;
  const skipped = useMemo(() => skippedMinutes(date, timezone), [date, timezone]);
  const { gaps, begin, finish } = useMemo(() => {
    const shifts = (person.days.find((d) => d.date === date)?.intervals ?? []).map((i) => ({
      start: minutes(i.start),
      end: minutes(i.end),
    }));
    const extents = [...shifts, ...items];
    return {
      gaps: freeRanges(shifts, skipped ? [...items, skipped] : items, step),
      begin: Math.floor(Math.min(...extents.map((s) => s.start)) / 60) * 60,
      finish: Math.ceil(Math.max(...extents.map((s) => s.end)) / 60) * 60,
    };
  }, [person.days, date, items, skipped, step]);
  const [preview, setPreview] = useState<(Span & { menuAt?: number; id?: string }) | null>(null);
  const track = useRef<ComponentRef<typeof View>>(null);
  const [menuHeight, setMenuHeight] = useState(0);
  const [menuTop, setMenuTop] = useState<number>();
  const { height, width, fontScale } = useWindowDimensions();
  const textScale = Math.max(1, fontScale);
  const scale = Math.max(2, Math.ceil(20 * textScale) / step);
  const laneLeft = Math.ceil(48 * textScale);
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
  function drag(item: GridItem, resize: boolean, dy: number, released: boolean) {
    if (writing.current) return;
    const next = resize
      ? { start: item.start, end: resizeEnd(item, dy / scale, step) }
      : shiftStart(item, Math.round((item.start + dy / scale) / step) * step);
    if (!released) {
      setFailure(null);
      setPreview({ ...next, id: item.id });
      return;
    }
    setPreview(null);
    if (dy === 0 || (next.start === item.start && next.end === item.end)) return;
    void save(item, next, resize);
  }
  async function save(item: GridItem, next: Span, resize: boolean) {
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
    const conflict =
      item.visit && resize
        ? resizedVisitConflicts(calendar, item.visit, range.end)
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
    setPreview({ ...next, id: item.id });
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
            ? errorText(e, t)
            : t.newVisit.problem[problem],
      );
      if (!saved) await props.refresh().catch(() => undefined);
    } finally {
      setPreview(null);
      writing.current = false;
      setPending(false);
    }
  }
  if (finish < begin) return <Text>{t.day.nobodyWorks}</Text>;
  return (
    <View
      ref={track}
      collapsable={false}
      style={[styles.track, { height: (finish - begin) * scale }]}
      accessibilityLabel={t.touch.grid}
    >
      {Array.from({ length: (finish - begin) / 60 }, (_, i) => (
        <Text key={i} style={[styles.tick, { top: i * 60 * scale }]}>
          {clock(begin + i * 60)}
        </Text>
      ))}
      {gaps.map((gap) => (
        <View
          key={gap.start}
          style={[
            styles.lane,
            styles.free,
            {
              left: laneLeft,
              top: (gap.start - begin) * scale,
              height: (gap.end - gap.start) * scale,
            },
          ]}
        >
          <CalendarGesture
            label={t.touch.free + ' ' + label(gap)}
            testID={'free-' + clock(gap.start)}
            onLock={lock}
            onCancel={() => setPreview(null)}
            onTap={(y) => mark(gap, y, 0, true)}
            onDrag={(y, dy, end) => mark(gap, y, dy, end)}
          >
            <Text style={styles.hint}>{t.touch.free}</Text>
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
        const itemText = (
          <Text numberOfLines={2} style={styles.itemText}>
            {item.visit ? label(item) : clock(item.start)} · {item.title}
          </Text>
        );
        return (
          <View
            key={item.id + '/' + item.start}
            style={[
              styles.lane,
              styles.item,
              {
                left: laneLeft,
                top: (item.start - begin) * scale,
                height: Math.max(2, (item.end - item.start) * scale),
              },
            ]}
          >
            {item.kind === 'visit' || mayEditBlock ? (
              <CalendarGesture
                label={description}
                onLock={lock}
                onCancel={() => setPreview(null)}
                onTap={tap}
                onDrag={(_, dy, end) => {
                  if (editable) drag(item, false, dy, end);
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
                style={[styles.handle, { height: Math.min(32, (item.end - item.start) * scale) }]}
              >
                <CalendarGesture
                  label={t.touch.resize + ' · ' + item.title}
                  testID={'resize-' + item.id}
                  onLock={lock}
                  onCancel={() => setPreview(null)}
                  onTap={tap}
                  onDrag={(_, dy, end) => drag(item, true, dy, end)}
                >
                  <Text style={styles.handleText}>↕</Text>
                </CalendarGesture>
              </View>
            )}
          </View>
        );
      })}
      {preview && (
        <View
          pointerEvents="none"
          style={[
            styles.lane,
            styles.preview,
            {
              left: laneLeft,
              top: (preview.start - begin) * scale,
              height: (preview.end - preview.start) * scale,
            },
          ]}
        >
          <Text style={styles.range}>{label(preview)}</Text>
        </View>
      )}
      {preview?.menuAt !== undefined && (
        <View
          onLayout={(event) => setMenuHeight(event.nativeEvent.layout.height)}
          style={[
            styles.popup,
            { top: menuTop ?? preview.menuAt, opacity: menuTop === undefined ? 0 : 1 },
          ]}
          accessibilityLabel={t.touch.free}
        >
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
        </View>
      )}
      {failure && (
        <View style={[styles.popup, { top: (failure.at - begin) * scale }]}>
          <ErrorText>{failure.message}</ErrorText>
          <Button compact kind="link" label={t.visit.close} onPress={() => setFailure(null)} />
        </View>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  group: { gap: 6 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  name: { fontWeight: '700' },
  track: { position: 'relative', backgroundColor: colors.soft, marginBottom: 8 },
  tick: { position: 'absolute', left: 2, fontSize: 12, color: colors.muted },
  lane: { position: 'absolute', right: 2 },
  free: { backgroundColor: colors.card, borderTopWidth: 1, borderColor: colors.line },
  hint: { paddingLeft: 6, fontSize: 12, color: colors.muted },
  item: {
    overflow: 'hidden',
    backgroundColor: colors.ink,
    borderBottomWidth: 1,
    borderColor: colors.line,
  },
  itemText: { color: colors.card, fontWeight: '600', paddingHorizontal: 6, paddingRight: 48 },
  handle: { position: 'absolute', bottom: 0, right: 0, width: 46, backgroundColor: colors.muted },
  handleText: { color: colors.card, textAlign: 'center', fontSize: 14 },
  preview: {
    borderStyle: 'dashed',
    borderWidth: 2,
    borderColor: colors.accent,
    backgroundColor: 'rgba(120,120,120,0.12)',
  },
  range: { alignSelf: 'flex-start', backgroundColor: colors.card, fontWeight: '700' },
  popup: {
    position: 'absolute',
    zIndex: 5,
    left: 44,
    right: 3,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    padding: 4,
    elevation: 4,
  },
});
