import { OfflineError, onReadRetry } from '../network';
import { memo, useMemo, useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, FlatList, Platform, StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import { businessMenuAccess } from '../businessMenu';
import { type DayVisit, isScheduleDate, todayIn } from '../day';
import { SettlementScreen } from './SettlementScreen';
import { NoticeDayScreen } from './NoticeDayScreen';
import { MyShopScreen } from './MyShopScreen';
import { shippingCache, ShopOrdersScreen } from './ShopOrdersScreen';
import { VouchersScreen } from './VouchersScreen';
import { ShopSettingsScreen } from './ShopSettingsScreen';
import { StaffAlertSettingsSection } from './StaffAlertSettingsSection';
import { NoticeRow } from './NoticeRow';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import {
  type InboxDestination,
  appendInboxPage,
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

type Load = 'initial' | 'refresh' | 'older';
type LoadError = { action: Load; cause: unknown };

const AlertSettings = memo(StaffAlertSettingsSection);
const noticeCache = new SalonReadCache<InboxPage>();

/**
 * The bell: new online bookings, visits added, moved or cancelled — in this salon, newest first.
 * Opening one marks it read and shows the visit card. Never client contacts (the server leaves them out).
 */
export function NotificationsScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  canChange: boolean;
  onBack: () => void;
}) {
  const { api, t, salon, onBack } = props;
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

  const lifetime = useScreenLifetime(salon);
  const marking = useRef(new Set<string>());
  const reading = useRef<AbortSignal | null>(null);
  const publish = useCallback(
    (next: InboxPage) => {
      shown.current = next;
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
      if (action === 'refresh') days.clear(salon);
      if (action !== 'older') void refreshAccess(signal);
      if (action === 'initial' && cached?.notices.length) return;
      onReadRetry(signal, () => void load(action === 'older' ? 'older' : 'refresh'));
      reading.current = signal;
      setLoadError(null);
      setLoading(action);
      try {
        if (action === 'initial' && cached) {
          const newest = await withNetworkTimeout(api.notifications(1, signal), signal);
          const id = newest[0]?.id;
          if (signal.aborted || id === cached.newestId) return;
          // After a completely empty page, reuse the probe as a one-row page.
          // Keep the cursor for other arrivals and fetch a full page for a different salon.
          if (!cached.newestId && id) {
            const notices = noticesOfSalon(newest, salon.orgId, salon.locationId);
            if (notices.length) {
              publish({ notices, newestId: id, before: id });
              return;
            }
          }
        }
        const fetchPage = () => readInboxPage(api, salon, before, signal);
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
        if (!signal.aborted) setLoading(null);
      }
    },
    [api, salon, lifetime, publish, refreshAccess, days],
  );

  useEffect(() => {
    void load('initial');
  }, [load]);

  const opening = useRef(false);
  const closeDestination = useCallback(() => {
    opening.current = false;
    setDestination(null);
  }, []);
  useEffect(() => {
    if (openId || destination?.screen === 'stock') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (destination) closeDestination();
      else onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, openId, destination, closeDestination]);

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
        // The server's "all" spans every salon. Finish unseen pages first so a
        // failure leaves an unread row and the retry action on screen.
        let before = id ? undefined : current.before;
        while (before && !signal.aborted) {
          const page = await withNetworkTimeout(
            readInboxPage(api, salon, before, signal, true),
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
          if (!id) setMarkingAll(false);
          else setPendingReads((count) => count - 1);
        }
      }
    },
    [api, lifetime, salon, publish],
  );

  const open = useCallback(
    (notice: Notice, target: InboxDestination | null) => {
      if (opening.current) return;
      if (!notice.read) void markRead(notice.id);
      if (target) {
        if (target.screen !== 'day') days.clear(salon);
        // The list kept from before may not have this order yet.
        if (target.screen === 'orders') shippingCache.clear(salon);
        opening.current = true;
        if (target.screen === 'visit') setOpenId(target.id);
        else setDestination(target);
      }
    },
    [markRead, days, salon],
  );

  const { locale } = props;
  const renderItem = useCallback(
    ({ item }: { item: Notice }) => (
      <NoticeRow
        notice={item}
        t={t}
        locale={locale}
        open={open}
        canOpenShop={canOpenShop && item.type.startsWith('shop.')}
        error={
          !item.read && markErrors.has(item.id)
            ? errorText(markErrors.get(item.id), t) || t.error.network
            : null
        }
        retry={markRead}
        retryDisabled={markingAll && markErrors.has(item.id)}
      />
    ),
    [t, locale, open, markErrors, markRead, markingAll, canOpenShop],
  );

  const list = inbox?.notices;
  const unread = useMemo(() => list?.some((x) => !x.read) ?? false, [list]);
  const openVisit = useCallback(
    (id: string) => {
      days.clear(salon);
      setOpenId(id);
    },
    [days, salon],
  );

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
        onBack={() => {
          opening.current = false;
          setOpenId(null);
        }}
        onChanged={() => undefined}
      />
    );
  }

  if (destination?.screen === 'settlement' && isScheduleDate(destination.date))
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
  if (destination?.screen === 'stock')
    return <MyShopScreen {...props} canEdit={access.settings} onBack={closeDestination} />;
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

  const message = loadError && errorText(loadError.cause, t);
  const loadMessage = message === t.error.generic ? n.loadError : message;
  const retryLoad =
    loadError && loadError.action !== 'older' && !(loadError.cause instanceof OfflineError);

  return (
    <FlatList
      role="list"
      accessibilityLabel={n.title}
      data={list ?? []}
      renderItem={renderItem}
      contentContainerStyle={styles.screen}
      refreshing={loading === 'refresh'}
      onRefresh={() => void load('refresh')}
      ListHeaderComponent={
        <View style={styles.header}>
          <View style={styles.row}>
            <Button kind="link" label={n.back} onPress={onBack} />
          </View>
          <Heading>{n.title}</Heading>
          {unread ? (
            <View style={styles.row}>
              <Button
                kind="secondary"
                label={n.readAll}
                busy={markingAll}
                disabled={!!loading || pendingReads > 0}
                onPress={() => void markRead()}
              />
            </View>
          ) : null}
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
          {retryLoad ||
          (Platform.OS === 'web' &&
            !!list?.length &&
            !(loadError?.cause instanceof OfflineError)) ? (
            <Button
              kind="secondary"
              label={retryLoad ? t.retry : t.day.refresh}
              disabled={!!loading || markingAll}
              onPress={() => load('refresh')}
            />
          ) : null}
        </View>
      }
      ListEmptyComponent={
        !inbox || loading ? (
          loadError ? undefined : (
            <LoadingSkeleton label={t.loading} />
          )
        ) : !loadError && !inbox.before ? (
          <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
            {n.empty}
          </Text>
        ) : undefined
      }
      ListFooterComponent={
        <>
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
          {(salon.role === 'owner' || salon.role === 'manager') && (
            <AlertSettings
              key={JSON.stringify([salon.orgId, salon.locationId])}
              api={api}
              salon={salon}
              t={t}
              locale={locale}
            />
          )}
        </>
      }
    />
  );
}

const styles = StyleSheet.create({
  header: { gap: 12 },
  screen: { padding: 20, gap: 12 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  muted: { fontSize: 14, color: colors.muted },
});
