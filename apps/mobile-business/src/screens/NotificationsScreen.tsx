import { serverNow } from '../serverClock';
import { OfflineError, onReadRetry } from '../network';
import { memo, useMemo, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, FlatList, Platform, Text, View } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import { businessMenuAccess } from '../businessMenu';
import { localToIso } from '../blocks';
import { type DayVisit, DEFAULT_TIME_ZONE, isScheduleDate, salonFormatter, todayIn } from '../day';
import { SettlementScreen } from './SettlementScreen';
import { NoticeDayScreen } from './NoticeDayScreen';
import { MyShopScreen } from './MyShopScreen';
import { shippingCache, ShopOrdersScreen } from './ShopOrdersScreen';
import { invalidateReviewPages, ReviewsScreen } from './ReviewsScreen';
import { VouchersScreen } from './VouchersScreen';
import { ShopSettingsScreen } from './ShopSettingsScreen';
import { StaffAlertSettingsSection } from './StaffAlertSettingsSection';
import { DailyReportScreen } from './DailyReportScreen';
import { DailyReportSettingsScreen } from './DailyReportSettingsScreen';
import { dailyReportWords } from './dailyReportWords';
import { NoticeRow } from './NoticeRow';
import { OpenVisitsCard, OpenVisitsFailure, OpenVisitsScreen } from './OpenVisitsScreen';
import { OpenVisitsDay, OpenVisitsStep } from './OpenVisitsDay';
import type { OpenVisit } from './openVisitDays';
import { useOpenVisits } from './useOpenVisits';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import {
  type InboxDestination,
  appendInboxPage,
  newsRows,
  type NewsRow,
  noticesOfSalon,
  readInboxPage,
  type InboxPage,
  preserveReadReceipts,
  type Notice,
} from '../notifications';
import { Button, colors, ErrorText, Heading } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { VisitScreen } from './VisitScreen';
import {
  LoadingSkeleton,
  SalonReadCache,
  useScreenLifetime,
  withNetworkTimeout,
} from './HistoryScreen';
import { themedStyles } from '../theme';

type Load = 'initial' | 'refresh' | 'older';
type LoadError = { action: Load; cause: unknown };

const AlertSettings = memo(StaffAlertSettingsSection);
const noticeCache = new SalonReadCache<InboxPage>();
/** They handle the system back themselves. */
const ownBack: readonly (string | undefined)[] = ['stock', 'dailyReport', 'dailyReportSettings'];
const rowKey = (row: NewsRow) => ('group' in row ? row.group : row.notice.id);

/**
 * The bell: on top the visits still to close, below them the news of this salon by day — new
 * online bookings, visits added, moved or cancelled, the salon's own alerts — newest first.
 * Opening one marks it read and shows the visit card. Never client contacts (the server leaves them out).
 */
type InboxProps = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  canChange: boolean;
  /** A specialist's own name (null until known), not repeated in their rows; see `shownStaff`. */
  ownName?: string | null;
  /** They sell products only at their own visits. */
  ownStaffId?: string | null;
  /** The person works in several salons: say which one the visits to close are in. */
  showSalon?: boolean;
  onBack: () => void;
};

export function NotificationsScreen(props: InboxProps) {
  const { orgId, locationId } = props.salon;
  return <Inbox key={JSON.stringify([orgId, locationId])} {...props} />;
}

function Inbox(props: InboxProps) {
  const { api, t, salon, onBack, locale, timeZone, ownName } = props;
  // With several choices, scope the server page before applying its limit.
  const filter = useMemo(
    () => (props.showSalon ? { locationId: salon.locationId } : undefined),
    [props.showSalon, salon.locationId],
  );
  const visits = useOpenVisits(api, salon);
  const { load: loadVisits } = visits;
  const [closing, setClosing] = useState(false);
  const listOffset = useRef(0);
  /** The day opened in «Закрыть визиты», with the specialist picked there. */
  const [closingDay, setClosingDay] = useState<{ date: string; staff: string | null } | null>(null);
  const dayOffset = useRef(0);
  /** Its visits being settled one after another. */
  const [queue, setQueue] = useState<{ visits: OpenVisit[]; index: number } | null>(null);
  const loadRest = visits.failure || visits.loading ? undefined : visits.more;
  useEffect(() => {
    // The days say who works on them, so the list has to be whole.
    if (closing) void loadRest?.();
  }, [closing, loadRest]);
  const { list: openList, loading: listLoading, failure: listFailure } = visits;
  const closedDay =
    !!closingDay &&
    !!openList &&
    !listLoading &&
    !listFailure &&
    !openList.days.some((day) => day?.date === closingDay.date) &&
    !openList.visits.some((visit) => visit?.date === closingDay.date);
  useEffect(() => {
    if (closedDay) setClosingDay(null);
  }, [closedDay]);
  const today = todayIn(timeZone);
  const [, refreshDay] = useState(0);
  useEffect(() => {
    // Regroup cached news and retire the morning summary even without a new request.
    const zone = salonFormatter(timeZone, {})?.resolvedOptions().timeZone ?? DEFAULT_TIME_ZONE;
    const midnight = Date.parse(localToIso(today, '24:00', zone));
    const timer = setTimeout(
      () => refreshDay((tick) => tick + 1),
      Math.max(0, midnight - serverNow()),
    );
    return () => clearTimeout(timer);
  }, [today, timeZone]);
  const [destination, setDestination] = useState<Exclude<
    InboxDestination,
    { screen: 'visit' }
  > | null>(null);
  const [access, setAccess] = useState(() => businessMenuAccess(salon.role));
  const [days] = useState(() => new SalonReadCache<DayVisit[]>());
  const accessRequest = useRef<AbortSignal | null>(null);
  const refreshAccess = useCallback(
    async (signal: AbortSignal) => {
      if (salon.role !== 'staff' || accessRequest.current === signal) return;
      accessRequest.current = signal;
      setAccess(businessMenuAccess('staff'));
      try {
        const { me } = await withNetworkTimeout(api.permissions(salon.orgId), signal);
        if (!signal.aborted && me.role === 'staff')
          setAccess(businessMenuAccess('staff', me.permissions));
      } catch {
        // Keep staff defaults until the next refresh confirms access.
      } finally {
        if (accessRequest.current === signal) accessRequest.current = null;
      }
    },
    [api, salon],
  );
  const canOpenShop = access.shop;
  const n = t.notifications;
  const [inbox, setInbox] = useState(() => noticeCache.peek(salon));
  const shown = useRef(inbox);
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  const [markErrors, setMarkErrors] = useState(new Map<string, unknown>());
  const [loading, setLoading] = useState<Load | null>(null);
  const [pendingReads, setPendingReads] = useState(0);
  const [markingAll, setMarkingAll] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // Unread news on pages not loaded yet: the bell counts them, so they can be read from here too.
  const [olderUnread, setOlderUnread] = useState(false);

  const lifetime = useScreenLifetime(salon);
  const marking = useRef(new Set<string>());
  const resumePending = useRef(false);
  const reading = useRef<AbortSignal | null>(null);
  const publish = useCallback(
    (next: InboxPage) => {
      shown.current = next;
      if (!next.before) setOlderUnread(false);
      noticeCache.set(salon, next);
      setInbox(next);
    },
    [salon],
  );

  const load = useCallback(
    async (action: Load) => {
      const signal = lifetime.current!.signal;
      if (reading.current === signal || marking.current.has('all')) return;
      const cached = noticeCache.peek(salon);
      const before = action === 'older' ? shown.current?.before : undefined;
      if (action === 'older' && !before) return;
      if (action === 'refresh') {
        days.clear(salon);
        void loadVisits();
      }
      if (action !== 'older') void refreshAccess(signal);
      if (action === 'initial' && cached?.notices.length && !filter) return;
      onReadRetry(signal, () => void load(action === 'older' ? 'older' : 'refresh'));
      reading.current = signal;
      setLoadError(null);
      setLoading(action);
      try {
        if (action === 'initial' && cached && !cached.notices.length) {
          const newest = await withNetworkTimeout(api.notifications(1, signal, filter), signal);
          if (signal.aborted) return;
          if (Array.isArray(newest) && newest.length === 0 && !cached.newestId) return;
          const id = Array.isArray(newest) ? newest[0]?.id : undefined;
          // An incomplete probe cannot confirm that the cached page is still empty.
          const validId = typeof id === 'string' && id.trim().length > 0;
          if (validId && id === cached.newestId) return;
          // After a completely empty page, reuse the probe as a one-row page.
          // Keep the cursor for other arrivals and fetch a full page for a different salon.
          if (!cached.newestId && validId) {
            const notices = noticesOfSalon(newest, salon.orgId, salon.locationId);
            if (notices.length) {
              publish({ notices, newestId: id, before: id });
              return;
            }
          }
        }
        const fetchPage = () => readInboxPage(api, salon, before, signal, { filter });
        const page =
          action === 'initial' && !cached
            ? await noticeCache.read(salon, fetchPage, undefined, signal)
            : await withNetworkTimeout(fetchPage(), signal);
        if (signal.aborted) return;
        const current = shown.current;
        publish(
          before && current
            ? appendInboxPage(current, page)
            : { ...page, notices: preserveReadReceipts(page.notices, current?.notices ?? []) },
        );
      } catch (cause) {
        if (!signal.aborted) setLoadError({ action, cause });
      } finally {
        if (reading.current === signal) reading.current = null;
        if (!signal.aborted) {
          setLoading(null);
          if (resumePending.current) {
            resumePending.current = false;
            void load('refresh');
          }
        }
      }
    },
    [api, salon, lifetime, publish, refreshAccess, days, loadVisits, filter],
  );

  useEffect(() => {
    void load('initial');
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      if (reading.current || marking.current.has('all')) resumePending.current = true;
      else void load('refresh');
    });
    return () => subscription.remove();
  }, [load]);

  const opening = useRef(false);
  const closeDestination = useCallback(() => {
    opening.current = false;
    setDestination(null);
    // The day and the shift screens can close visits too.
    void loadVisits();
  }, [loadVisits]);
  useEffect(() => {
    if (openId || queue || ownBack.includes(destination?.screen)) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (destination) closeDestination();
      else if (closingDay) setClosingDay(null);
      else if (closing) setClosing(false);
      else onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, openId, queue, destination, closing, closingDay, closeDestination]);

  const markRead = useCallback(
    async (id?: string) => {
      const key = id ?? 'all';
      if (
        marking.current.has(key) ||
        marking.current.has('all') ||
        (!id && (reading.current || marking.current.size))
      )
        return;
      marking.current.add(key);
      if (!id) setMarkingAll(true);
      else setPendingReads((count) => count + 1);
      const signal = lifetime.current!.signal;
      try {
        const current = shown.current;
        if (!current) return;
        const markBatch = async (ids: string[]) => {
          await withNetworkTimeout(api.markNotificationsRead({ ids }));
          if (signal.aborted) noticeCache.clear(salon);
        };
        // Keep sending explicit IDs even to older servers. Finish unseen pages first so a
        // failure leaves an unread row and the retry action on screen.
        let before = id ? undefined : current.before;
        while (before && !signal.aborted) {
          const page = await withNetworkTimeout(
            readInboxPage(api, salon, before, signal, { filter, unreadOnly: true }),
            signal,
          );
          const ids = page.notices
            .filter((item) => !item.read && item.id !== before)
            .map((item) => item.id);
          if (ids.length) await markBatch(ids);
          before = page.before;
        }
        const ids = id ? [id] : current.notices.filter((item) => !item.read).map((item) => item.id);
        for (let offset = 0; offset < ids.length; offset += 100) {
          if (signal.aborted) return;
          const batch = ids.slice(offset, offset + 100);
          await markBatch(batch);
          if (signal.aborted) return;
          const latest = shown.current!;
          const confirmed = new Set(batch);
          const notices = latest.notices.map((item) =>
            !item.read && confirmed.has(item.id) ? { ...item, read: true } : item,
          );
          publish({ ...latest, notices });
        }
        if (signal.aborted) return;
        if (!id) setOlderUnread(false);
        setMarkErrors((failed) => {
          if (!failed.size) return failed;
          if (!id) return new Map();
          const remaining = new Map(failed);
          remaining.delete(id);
          return remaining;
        });
      } catch (cause) {
        if (!signal.aborted) setMarkErrors((failed) => new Map(failed).set(key, cause));
      } finally {
        marking.current.delete(key);
        if (!signal.aborted) {
          if (!id) {
            setMarkingAll(false);
            if (resumePending.current) {
              resumePending.current = false;
              void load('refresh');
            }
          } else setPendingReads((count) => count - 1);
        }
      }
    },
    [api, lifetime, salon, publish, filter, load],
  );

  const open = useCallback(
    (notice: Notice, target: InboxDestination | null) => {
      if (opening.current) return;
      if (!notice.read) void markRead(notice.id);
      if (target?.screen === 'settlement' && !isScheduleDate(target.date)) return;
      if (target) {
        if (target.screen !== 'day') days.clear(salon);
        // The list kept from before may not have this order yet.
        if (target.screen === 'orders') shippingCache.clear(salon);
        if (target.screen === 'reviews') invalidateReviewPages(salon);
        opening.current = true;
        if (target.screen === 'visit') setOpenId(target.id);
        else setDestination(target);
      }
    },
    [markRead, days, salon],
  );

  const renderItem = useCallback(
    ({ item: row }: { item: NewsRow }) => {
      if ('group' in row)
        return (
          <Text role="heading" aria-level={2} style={styles.group}>
            {n.groups[row.group]}
          </Text>
        );
      const { notice } = row;
      return (
        <NoticeRow
          notice={notice}
          t={t}
          locale={locale}
          ownName={ownName}
          arrived={row.arrived}
          first={row.first}
          last={row.last}
          open={open}
          canOpenShop={
            canOpenShop && typeof notice.type === 'string' && notice.type.startsWith('shop.')
          }
          error={
            !notice.read && markErrors.has(notice.id)
              ? errorText(markErrors.get(notice.id), t) || t.error.network
              : null
          }
          retry={markRead}
          retryDisabled={markingAll && markErrors.has(notice.id)}
        />
      );
    },
    [t, n, locale, ownName, open, markErrors, markRead, markingAll, canOpenShop],
  );

  const list = inbox?.notices;
  const rows = useMemo(
    () => newsRows(list ?? [], today, timeZone, locale),
    [list, today, timeZone, locale],
  );
  const shownUnread = useMemo(() => rows.some((x) => 'notice' in x && !x.notice.read), [rows]);
  const unread = shownUnread || olderUnread;
  const checkOlder = !!inbox?.before && !shownUnread;
  useEffect(() => {
    if (!checkOlder) return;
    let current = true;
    api.unreadNotifications({ locationId: salon.locationId }).then(
      (count) => {
        if (current && Number.isSafeInteger(count?.unread) && count.unread >= 0)
          setOlderUnread(count.unread > 0);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [api, salon, checkOlder, inbox]);
  const openVisit = useCallback(
    (id: string) => {
      days.clear(salon);
      setOpenId(id);
    },
    [days, salon],
  );

  const leaveVisit = () => {
    opening.current = false;
    setQueue(null);
    setOpenId(null);
    void loadVisits();
  };
  const step = queue?.index ?? 0;
  const settleNext = useCallback(() => {
    days.clear(salon);
    void loadVisits();
    setQueue((current) =>
      !current || current.index !== step
        ? current
        : step + 1 < current.visits.length
          ? { ...current, index: step + 1 }
          : null,
    );
  }, [days, salon, loadVisits, step]);

  const current = queue?.visits[step];
  if (queue && current) {
    return (
      <View style={styles.queue}>
        <OpenVisitsStep
          visit={current}
          step={step + 1}
          total={queue.visits.length}
          t={t}
          locale={locale}
          onBack={leaveVisit}
        />
        <VisitScreen
          key={current.appointmentId}
          api={api}
          t={t}
          locale={locale}
          salon={salon}
          id={current.appointmentId}
          timeZone={timeZone}
          canChange={props.canChange}
          ownStaffId={props.ownStaffId}
          onBack={leaveVisit}
          onChanged={() => undefined}
          onSettled={settleNext}
        />
      </View>
    );
  }

  if (openId) {
    return (
      <VisitScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        id={openId}
        timeZone={props.timeZone}
        canChange={props.canChange}
        ownStaffId={props.ownStaffId}
        onBack={leaveVisit}
        onChanged={() => undefined}
      />
    );
  }

  if (destination?.screen === 'settlement')
    return <SettlementScreen {...props} date={destination.date} onBack={closeDestination} />;
  if (destination?.screen === 'day') {
    const date = isScheduleDate(destination.date) ? destination.date : todayIn(props.timeZone);
    return (
      <NoticeDayScreen
        {...props}
        date={date}
        onBack={closeDestination}
        days={days}
        onVisit={openVisit}
      />
    );
  }
  if (destination?.screen === 'dailyReport')
    return (
      <DailyReportScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        date={destination.date}
        timeZone={timeZone}
        onBack={closeDestination}
        onVisit={openVisit}
      />
    );
  if (destination?.screen === 'dailyReportSettings')
    return (
      <DailyReportSettingsScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        backLabel={n.title}
        onBack={closeDestination}
      />
    );
  if (destination?.screen === 'stock')
    return (
      <MyShopScreen
        {...props}
        canEdit={access.settings}
        mayFindClients={access.clients}
        onBack={closeDestination}
      />
    );
  if (destination?.screen === 'reviews')
    return <ReviewsScreen {...props} onBack={closeDestination} />;
  if (destination?.screen === 'vouchers')
    return <VouchersScreen {...props} canSell={access.sellVouchers} onBack={closeDestination} />;
  if (destination?.screen === 'orders')
    return <ShopOrdersScreen {...props} onBack={closeDestination} />;
  if (destination?.screen === 'shopSettings')
    return (
      <ShopSettingsScreen
        {...props}
        openImport
        canEdit={access.settings}
        onBack={closeDestination}
      />
    );

  const salonName = props.showSalon ? salon.locationName : undefined;
  if (closing && closingDay)
    return (
      <OpenVisitsDay
        key={closingDay.date}
        state={visits}
        date={closingDay.date}
        staff={closingDay.staff}
        t={t}
        locale={locale}
        salonName={salonName}
        showStaff={salon.role !== 'staff'}
        offset={dayOffset}
        onStaff={(staff) => setClosingDay({ ...closingDay, staff })}
        onVisit={openVisit}
        onQueue={props.canChange ? (chosen) => setQueue({ visits: chosen, index: 0 }) : undefined}
        onBack={() => setClosingDay(null)}
      />
    );
  if (closing)
    return (
      <OpenVisitsScreen
        state={visits}
        t={t}
        locale={locale}
        salonName={salonName}
        showStaff={salon.role !== 'staff'}
        offset={listOffset}
        onDay={(date) => {
          dayOffset.current = 0;
          setClosingDay({ date, staff: null });
        }}
        onBack={() => setClosing(false)}
      />
    );

  const message = loadError && errorText(loadError.cause, t);
  const loadMessage = message === t.error.generic ? n.loadError : message;
  const retryLoad =
    loadError && loadError.action !== 'older' && !(loadError.cause instanceof OfflineError);

  return (
    <FlatList
      role="list"
      accessibilityLabel={n.title}
      data={rows}
      keyExtractor={rowKey}
      renderItem={renderItem}
      contentContainerStyle={styles.screen}
      refreshing={loading === 'refresh'}
      onRefresh={() => void load('refresh')}
      ListHeaderComponent={
        <View style={styles.header}>
          <View style={styles.row}>
            <Button kind="link" label={n.back} onPress={onBack} />
          </View>
          <View style={styles.top}>
            <View style={styles.title}>
              <Heading>{n.title}</Heading>
            </View>
            {unread ? (
              <Button
                kind="link"
                compact
                label={n.readAll}
                busy={markingAll}
                disabled={!!loading || pendingReads > 0}
                onPress={() => void markRead()}
              />
            ) : null}
          </View>
          {unread && markErrors.has('all') && (
            <>
              <ErrorText>{errorText(markErrors.get('all'), t) || t.error.network}</ErrorText>
              <Button
                kind="secondary"
                label={t.retry}
                disabled={!!loading || markingAll || pendingReads > 0}
                onPress={() => markRead()}
              />
            </>
          )}
          {loadError && loadError.action !== 'older' && <ErrorText>{loadMessage}</ErrorText>}
          {retryLoad ? (
            <Button
              kind="secondary"
              label={t.retry}
              disabled={!!loading || markingAll}
              onPress={() => load('refresh')}
            />
          ) : (
            <OpenVisitsFailure state={visits} t={t} />
          )}
          {!!visits.list?.total && (
            <OpenVisitsCard
              list={visits.list}
              t={t}
              locale={locale}
              salonName={salonName}
              onOpen={() => {
                listOffset.current = 0;
                setClosing(true);
              }}
            />
          )}
        </View>
      }
      ListEmptyComponent={
        !inbox || loading || (visits.loading && !visits.list) ? (
          loadError ? undefined : (
            <LoadingSkeleton label={t.loading} />
          )
        ) : !loadError && !inbox.before && !visits.list?.total ? (
          <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
            {n.empty}
          </Text>
        ) : undefined
      }
      ListFooterComponent={
        <View style={styles.footer}>
          {inbox?.before ? (
            <View style={styles.header}>
              {loadError?.action === 'older' && <ErrorText>{loadMessage}</ErrorText>}
              <Button
                kind="secondary"
                label={t.history.more}
                busy={loading === 'older'}
                disabled={!!loading || markingAll}
                onPress={() => load('older')}
              />
            </View>
          ) : null}
          {/* A browser has no pull to refresh. */}
          {Platform.OS === 'web' && !!list?.length && !loadError ? (
            <Button
              kind="secondary"
              label={t.day.refresh}
              disabled={!!loading || markingAll}
              onPress={() => load('refresh')}
            />
          ) : null}
          {access.dailyReport ? (
            <Button
              kind="secondary"
              label={dailyReportWords[locale].title}
              onPress={() => {
                opening.current = true;
                setDestination({ screen: 'dailyReportSettings' });
              }}
            />
          ) : null}
          {(salon.role === 'owner' || salon.role === 'manager') && (
            <AlertSettings
              key={JSON.stringify([salon.orgId, salon.locationId])}
              api={api}
              salon={salon}
              t={t}
              locale={locale}
            />
          )}
        </View>
      }
    />
  );
}

const styles = themedStyles(() => ({
  header: { gap: 12 },
  screen: { padding: 20 },
  queue: { flex: 1 },
  footer: { gap: 12, marginTop: 16 },
  top: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
  },
  // At double text size the word is wider than a small phone: it breaks instead of running out.
  title: { flexShrink: 1 },
  group: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '600',
    marginTop: 20,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  muted: { fontSize: 14, color: colors.muted, marginTop: 12 },
}));
