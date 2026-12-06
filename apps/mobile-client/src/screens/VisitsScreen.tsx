import { VisitProductsCard } from './VisitProductsCard';
import { TrackingAction } from './ShippingOrders';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  myDataFileName,
  type ClientApi,
  type ClientAppointment,
  type ClientLoyaltyCard,
  type ClientPerson,
  type ClientVisitSummary,
  type ClientWaitlistEntry,
  type FavoriteSalon,
  type Locale,
  type Scope,
  type ShippingOrder,
} from '../api';
import type { BookingPreset } from '../booking';
import { errorText } from '../errors';
import {
  formatDay,
  formatPrice,
  groupByDay,
  salonAddress,
  salonsOf,
  visitSummaryLines,
} from '../format';
import { favoriteSpecialists, type FavoriteSpecialist } from '../favorite';
import { fill, type Dictionary } from '../i18n';
import { LanguageRow } from '../LanguageRow';
import { trackingLink, visitProductLists } from '../shop';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { saveMyData } from '../myData';
import {
  Button,
  Card,
  colors,
  Disclosure,
  ErrorText,
  Heading,
  LoadingCards,
  Pressable,
} from '../ui';
import { BonusesView } from './BonusesView';
import { FavoritesView } from './FavoritesView';
import { VisitScreen, VisitQr, visitLabels, visitDrink } from './VisitScreen';
import { RecentSalons } from './RecentSalons';
import type { RecentSalon } from '../recent';

/** The tabs of the screen: upcoming visits, history, bonuses, favourite salons. */
const visitTabs = {
  pl: { past: 'Minione', orders: 'Zamówienia' },
  en: { past: 'Past', orders: 'Orders' },
  uk: { past: 'Минулі', orders: 'Замовлення' },
  ru: { past: 'Прошедшие', orders: 'Заказы' },
  tr: { past: 'Geçmiş', orders: 'Siparişler' },
  sq: { past: 'Të kaluara', orders: 'Porositë' },
} satisfies Record<Locale, { past: string; orders: string }>;

type Tab = Scope | 'orders' | 'bonuses' | 'favorites';

type TabData =
  | {
      tab: 'upcoming';
      items: ClientAppointment[];
      waitlist: ClientWaitlistEntry[];
      mine: FavoriteSpecialist[];
    }
  | { tab: 'past'; items: ClientAppointment[]; summary: ClientVisitSummary }
  | { tab: 'orders'; items: ShippingOrder[] }
  | { tab: 'bonuses'; items: ClientLoyaltyCard[] }
  | { tab: 'favorites'; items: FavoriteSalon[] };

type Removal = { tab: 'upcoming' | 'favorites'; id: string };

function withoutEntry(data: TabData, removal: Removal): TabData {
  if (data.tab === 'upcoming' && removal.tab === 'upcoming') {
    return { ...data, waitlist: data.waitlist.filter((entry) => entry.id !== removal.id) };
  }
  if (data.tab === 'favorites' && removal.tab === 'favorites') {
    return { ...data, items: data.items.filter((salon) => salon.slug !== removal.id) };
  }
  return data;
}

/** Keep a confirmed change visible even if the list refresh fails on the way back. */
export function updateListedVisit(data: TabData, visit: ClientAppointment): TabData {
  if (data.tab !== 'upcoming' && data.tab !== 'past') return data;
  if (!data.items.some((item) => item.id === visit.id)) return data;
  const upcoming = visit.status === 'confirmed' && Date.parse(visit.end) > Date.now();
  const items = data.items.filter((item) => item.id !== visit.id);
  if (upcoming === (data.tab === 'upcoming')) {
    items.push(visit);
    const order = upcoming ? 1 : -1;
    items.sort((a, b) => order * (Date.parse(a.start) - Date.parse(b.start)));
  }
  return { ...data, items };
}

// Reuse recent reads on quick tab switches. Pull-to-refresh always asks the server.
const freshForMs = 30_000;
const visitsPerPage = 20;

function historyReader(api: ClientApi) {
  let recent: { result: ReturnType<ClientApi['appointments']>; until: number } | undefined;
  return (fresh: boolean) => {
    if (!fresh && recent && recent.until > Date.now()) return recent.result;
    const result = api.appointments('past');
    recent = { result, until: Date.now() + freshForMs };
    void result.catch(() => {
      if (recent?.result === result) recent = undefined;
    });
    return result;
  };
}

export function readTab(
  api: ClientApi,
  tab: Tab,
  past: () => ReturnType<ClientApi['appointments']>,
): Promise<TabData> {
  return withNetworkTimeout(loadTab(api, tab, past));
}

async function loadTab(
  api: ClientApi,
  tab: Tab,
  past: () => ReturnType<ClientApi['appointments']>,
): Promise<TabData> {
  if (tab === 'orders') return { tab, items: (await api.shippingOrders()).orders };
  if (tab === 'bonuses') return { tab, items: (await api.loyalty()).items };
  if (tab === 'favorites') return { tab, items: (await api.favorites()).items };
  if (tab === 'past') {
    const [visits, summary] = await Promise.all([past(), api.visitSummary()]);
    return { tab, items: visits.items, summary };
  }
  const [visits, waiting, history] = await Promise.all([
    api.appointments(tab),
    api.waitlist(),
    past(),
  ]);
  return {
    tab,
    items: visits.items,
    waitlist: waiting.items,
    mine: favoriteSpecialists(history.items),
  };
}

// The visit list does not include purchases. Read visible history groups newest first,
// sharing the product detail cache and keeping the history usable during slow reads.
function usePurchasedProducts(
  api: ClientApi,
  visits: ClientAppointment[],
  limit: number,
  visible: boolean,
) {
  const [byVisit, setByVisit] = useState<Record<string, string>>({});
  // Expanding the same list continues with the next row. Refreshing or reopening
  // history revalidates the visible rows, including any products changed on a visit.
  const nextRow = useRef(0);
  useEffect(() => {
    nextRow.current = 0;
  }, [api, visits, visible]);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    async function read() {
      while (active && nextRow.current < Math.min(limit, visits.length)) {
        const visit = visits[nextRow.current]!;
        if (visit.status === 'completed') {
          try {
            const products = await visitProductLists.read(api, visit.id, () =>
              withNetworkTimeout(api.visitProducts(visit.id)),
            );
            if (!active) return;
            const names = products.reservations
              .filter((row) => row.status === 'handed')
              .map((row) => row.name);
            const summary = [...new Set(names)].join(', ');
            setByVisit((previous) =>
              (previous[visit.id] ?? '') === summary
                ? previous
                : { ...previous, [visit.id]: summary },
            );
          } catch {
            if (!active) return;
            // The visit still opens if its optional purchase summary is unavailable.
          }
        }
        nextRow.current++;
      }
    }
    void read();
    return () => {
      active = false;
    };
  }, [api, visits, limit, visible]);
  return byVisit;
}

function focusControl(control: ComponentRef<typeof View> | null) {
  if (!control) return;
  control.focus();
  if (Platform.OS !== 'web') AccessibilityInfo.sendAccessibilityEvent(control, 'focus');
}

export function WaitlistLeaveAction({
  t,
  label,
  busy,
  asking,
  onAsk,
  onDismiss,
  onConfirm,
}: {
  t: Dictionary;
  label: string;
  busy: boolean;
  asking: boolean;
  onAsk: () => void;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  const returning = useRef(false);
  const restoreTrigger = useCallback((control: ComponentRef<typeof View> | null) => {
    if (control && returning.current) {
      returning.current = false;
      focusControl(control);
    }
  }, []);
  const question = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (asking) focusControl(question.current);
  }, [asking]);

  return asking ? (
    <View role="alertdialog" aria-label={t.waitlist.leaveAsk} style={{ gap: 8 }}>
      <View
        ref={question}
        accessible
        accessibilityRole="header"
        accessibilityLabel={t.waitlist.leaveAsk}
        tabIndex={-1}
      >
        <Text style={styles.service}>{t.waitlist.leaveAsk}</Text>
      </View>
      <View style={styles.waitActions}>
        <Button
          kind="secondary"
          label={t.visit.cancelNo}
          onPress={() => {
            returning.current = true;
            onDismiss();
          }}
        />
        <Button label={t.waitlist.leaveYes} onPress={onConfirm} />
      </View>
    </View>
  ) : (
    <Button
      ref={restoreTrigger}
      kind="link"
      label={t.waitlist.leave}
      a11yLabel={label}
      busy={busy}
      onPress={onAsk}
    />
  );
}

/**
 * "My visits": upcoming and past visits in every salon, found by the client's email, and
 * "My bonuses" — the loyalty cards of those salons — and the client's favourite salons.
 */
export const VisitsScreen = memo(function VisitsScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  person: ClientPerson;
  onLocale: (locale: Locale) => void;
  /** Opens the catalogue of salons (no sign-in needed). */
  onFindSalon: () => void;
  /** Task Q3: "Sklep" — a quiet link under "Znajdź salon". */
  onShop: () => void;
  /** The booking in the app: "Book again" on a visit, "Book" on a loyalty card. */
  onBook: (slug: string, name: string, preset?: BookingPreset) => void;
  /** A salon's page (from "Favourites"). */
  onOpenSalon: (slug: string, name: string) => void;
  /** Grows when a salon is saved or removed elsewhere (its page): "Favourites" reloads. */
  favoritesVersion: number;
  visible?: boolean;
  /** Task 415: "Ostatnio oglądane" under "Znajdź salon", as on the start screen. */
  recent?: RecentSalon[];
  onClearRecent?: () => void;
  onSignOut: () => Promise<void>;
  /** The server no longer accepts the session (signed out elsewhere, or it ended). */
  onSessionEnded: () => void;
}) {
  const { api, t, locale, onSessionEnded, visible = true } = props;
  const [tab, setTab] = useState<Tab>('upcoming');
  const [data, setData] = useState<TabData | null>(null);
  const panel = data?.tab === tab ? data : null;
  // Task 298: the history of one salon only (its slug); null = every salon.
  const [salon, setSalon] = useState<string | null>(null);
  const [visitLimit, setVisitLimit] = useState(visitsPerPage);
  const [error, setError] = useState<{
    cause: unknown;
    removal?: Removal;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<ClientAppointment | null>(null);
  const [openAction, setOpenAction] = useState<'move' | 'review' | undefined>();
  const openVisit = useCallback((visit: ClientAppointment, action?: 'move' | 'review') => {
    setOpenAction(action);
    setOpen(visit);
  }, []);
  const changed = useRef<{ visit?: ClientAppointment } | null>(null);
  const readHistory = useMemo(() => historyReader(api), [api]);
  const cache = useRef(new Map<Tab, { data: TabData; until: number; version: number }>());
  const reading = useRef<{
    tab: Tab;
    version: number;
    promise: Promise<TabData>;
    removals: Removal[];
  } | null>(null);
  const version = tab === 'favorites' ? props.favoritesVersion : 0;
  const latestLoad = useRef(0);
  const pending = useRef(new Set<string>());
  const [leaveId, setLeaveId] = useState<string | null>(null);
  const upcomingTab = useRef<ComponentRef<typeof View>>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  const runAction = useCallback(async (key: string, action: () => Promise<void>) => {
    if (pending.current.has(key)) return;
    pending.current.add(key);
    setBusy(new Set(pending.current));
    try {
      await action();
    } finally {
      pending.current.delete(key);
      setBusy(new Set(pending.current));
    }
  }, []);

  const load = useCallback(
    async (fresh: boolean) => {
      if (!api.signedIn) return onSessionEnded();
      const request = ++latestLoad.current;
      const saved = cache.current.get(tab);
      if (!fresh && saved && saved.until > Date.now() && saved.version === version) {
        reading.current = null;
        setData(saved.data);
        setLoading(false);
        return;
      }
      if (!reading.current || reading.current.tab !== tab || reading.current.version !== version) {
        reading.current = {
          tab,
          version,
          removals: [],
          promise: readTab(api, tab, () => readHistory(fresh)),
        };
      }
      const read = reading.current;
      setLoading(true);
      try {
        const response = await read.promise;
        if (request !== latestLoad.current) return;
        const result = read.removals.reduce(withoutEntry, response);
        cache.current.set(tab, { data: result, until: Date.now() + freshForMs, version });
        setData(result);
        setError(null);
      } catch (cause) {
        if (!api.signedIn) return onSessionEnded();
        if (request !== latestLoad.current) return;
        cache.current.delete(tab);
        setError({ cause });
      } finally {
        if (read === reading.current) reading.current = null;
        if (request === latestLoad.current) setLoading(false);
      }
    },
    [api, tab, version, readHistory, onSessionEnded],
  );

  useEffect(() => {
    if (!visible) return;
    void load(false);
    return () => {
      latestLoad.current++;
    };
  }, [load, visible]);

  function selectTab(next: Tab) {
    if (tab === next) return;
    setLeaveId(null);
    setSalon(null);
    setVisitLimit(visitsPerPage);
    setError(null);
    setTab(next);
  }

  const remove = useCallback(
    (removal: Removal) => {
      const { tab: target, id } = removal;
      return runAction(`${target}:${id}`, async () => {
        const request = latestLoad.current;
        try {
          if (target === 'upcoming') await api.leaveWaitlist(id);
          else await api.removeFavorite(id);
          const saved = cache.current.get(target);
          if (saved) saved.data = withoutEntry(saved.data, removal);
          // A concurrent refresh may still include the entry that was just removed.
          if (reading.current?.tab === target) reading.current.removals.push(removal);
          setData((current) => current && withoutEntry(current, removal));
          setError((current) =>
            current?.removal?.tab === target && current.removal.id === id ? null : current,
          );
        } catch (cause) {
          if (!api.signedIn) return onSessionEnded();
          if (request === latestLoad.current) setError({ cause, removal });
        }
      });
    },
    [api, onSessionEnded, runAction],
  );
  const removeFavorite = useCallback((id: string) => remove({ tab: 'favorites', id }), [remove]);

  // Task 97: "Download my data" (GDPR), as on the site.
  const [downloadError, setDownloadError] = useState<{ cause: unknown } | null>(null);
  const downloadData = useCallback(async () => {
    try {
      const data = await api.exportData();
      await saveMyData(
        JSON.stringify(data, null, 2),
        myDataFileName(data),
        t.visits.downloadDataTitle,
      );
      setDownloadError(null);
    } catch (e) {
      if (!api.signedIn) return onSessionEnded();
      setDownloadError({ cause: e });
    }
  }, [api, t, onSessionEnded]);

  const [signOutError, setSignOutError] = useState<{ cause: unknown } | null>(null);
  async function signOut() {
    try {
      await props.onSignOut();
    } catch (cause) {
      setSignOutError({ cause });
    }
  }

  const closeVisit = useCallback(() => {
    setOpen(null);
    if (changed.current) {
      const { visit } = changed.current;
      changed.current = null;
      if (visit) setData((current) => current && updateListedVisit(current, visit));
      cache.current.clear();
      reading.current = null;
      void load(true);
    }
  }, [load]);
  const visitChanged = useCallback((visit?: ClientAppointment) => {
    if (visit || !changed.current) changed.current = { visit };
  }, []);

  const items = panel?.tab === 'upcoming' || panel?.tab === 'past' ? panel.items : null;
  const history = panel?.tab === 'past' ? panel.items : null;
  const salons = useMemo(() => (history ? salonsOf(history) : []), [history]);
  const selectedSalon = salons.some((s) => s.slug === salon) ? salon : null;
  const filteredVisits = useMemo(
    () =>
      (selectedSalon ? items?.filter((visit) => visit.salon.slug === selectedSalon) : items) ?? [],
    [items, selectedSalon],
  );
  const groups = useMemo(
    () => groupByDay(filteredVisits.slice(0, visitLimit)),
    [filteredVisits, visitLimit],
  );
  const purchases = usePurchasedProducts(
    api,
    filteredVisits,
    visitLimit,
    visible && tab === 'past' && !open,
  );
  const retryRemoval = error?.removal;

  if (open) {
    return (
      <VisitScreen
        api={api}
        t={t}
        locale={locale}
        visit={open}
        initialAction={openAction}
        onBack={closeVisit}
        onBook={props.onBook}
        onChanged={visitChanged}
        onSessionEnded={onSessionEnded}
      />
    );
  }

  return (
    <ScrollView
      contentContainerStyle={styles.screen}
      refreshControl={
        <RefreshControl
          refreshing={loading}
          onRefresh={() => {
            if (tab === 'past' || tab === 'upcoming') visitProductLists.clear(api);
            void load(true);
          }}
        />
      }
    >
      <View style={styles.header}>
        <Heading>
          {tab === 'bonuses'
            ? t.bonuses.tab
            : tab === 'favorites'
              ? t.favorites.tab
              : t.visits.title}
        </Heading>
        <Text style={styles.muted}>{fill(t.visits.signedInAs, { email: props.person.email })}</Text>
      </View>

      <View style={styles.tabs} accessibilityRole="tablist">
        {(['upcoming', 'past', 'orders', 'bonuses', 'favorites'] as const).map((s) => {
          const label = {
            upcoming: t.visits.upcoming,
            past: visitTabs[locale].past,
            orders: visitTabs[locale].orders,
            bonuses: t.bonuses.tab,
            favorites: t.favorites.tab,
          }[s];
          return (
            <Pressable
              key={s}
              ref={s === 'upcoming' ? upcomingTab : undefined}
              accessibilityLabel={
                s === 'past' ? t.visits.past : s === 'orders' ? t.shipping.orders : label
              }
              accessibilityRole={s === 'orders' ? 'button' : 'tab'}
              accessibilityState={{ selected: s === tab }}
              aria-selected={s === tab}
              onPress={() => selectTab(s)}
              style={[styles.tab, s === tab && styles.tabActive]}
            >
              <Text style={[styles.tabText, s === tab && styles.tabTextActive]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {panel?.tab === 'orders' && (
        <View style={{ gap: 8 }}>
          {panel.items.length === 0 && (
            <Text role="status" style={styles.empty}>
              {t.shipping.empty}
            </Text>
          )}
          {panel.items.map((order) => {
            const tracking = trackingLink(order.carrier, order.trackingNumber);
            const carrier =
              order.carrier === 'other'
                ? t.shipping.other
                : order.carrier === 'poczta_polska'
                  ? 'Poczta Polska'
                  : order.carrier === 'inpost'
                    ? 'InPost'
                    : order.carrier?.toUpperCase();
            return (
              <Card key={order.id}>
                <Text style={styles.service}>
                  {order.items.map((item) => item.name + ' × ' + item.quantity).join(', ')}
                </Text>
                <Text>
                  {t.shipping[order.status]} ·{' '}
                  {formatPrice(order.totalGrosze, order.currency, locale)}
                </Text>
                {order.status === 'shipped' && (
                  <>
                    <Text>
                      {carrier} {order.trackingNumber}
                    </Text>
                    {tracking && order.trackingNumber && (
                      <TrackingAction url={tracking} number={order.trackingNumber} t={t} />
                    )}
                  </>
                )}
              </Card>
            );
          })}
          {!error && (
            <Button kind="link" label={t.visits.refresh} onPress={() => void load(true)} />
          )}
        </View>
      )}

      {error ? (
        <View style={{ gap: 12 }}>
          <ErrorText>{errorText(error.cause, t)}</ErrorText>
          <Button
            kind="secondary"
            label={retryRemoval || !panel || tab === 'orders' ? t.retry : t.visits.refresh}
            busy={retryRemoval ? busy.has(`${retryRemoval.tab}:${retryRemoval.id}`) : loading}
            onPress={() => (retryRemoval ? remove(retryRemoval) : load(true))}
          />
        </View>
      ) : null}

      {!error && !panel ? <LoadingCards label={t.loading} /> : null}

      {panel?.tab === 'bonuses' ? (
        <BonusesView t={t} locale={locale} items={panel.items} onBook={props.onBook} />
      ) : null}

      {panel?.tab === 'favorites' ? (
        <FavoritesView
          t={t}
          locale={locale}
          items={panel.items}
          onOpen={props.onOpenSalon}
          onBook={props.onBook}
          onRemove={removeFavorite}
        />
      ) : null}

      {panel?.tab === 'upcoming' && panel.mine.length > 0 ? (
        <View role="region" aria-label={t.visits.mySpecialists} style={{ gap: 8 }}>
          <Text role="heading" aria-level={2} style={styles.day}>
            {t.visits.mySpecialists}
          </Text>
          {panel.mine.map((f) => (
            <Card key={f.slug}>
              <Text style={styles.service}>{f.staffName}</Text>
              <Text style={styles.muted}>
                {f.serviceName} · {fill(t.visits.visitsCount, { n: String(f.visits) })}
              </Text>
              <Text style={styles.salon}>{f.salonName}</Text>
              <Button
                label={fill(t.visits.bookWith, { staff: f.staffName })}
                onPress={() => props.onBook(f.slug, f.salonName, f.preset)}
              />
            </Card>
          ))}
        </View>
      ) : null}

      {panel?.tab === 'upcoming' && panel.waitlist.length > 0 ? (
        <View style={{ gap: 8 }}>
          <Text role="heading" aria-level={2} style={styles.day}>
            {t.waitlist.title}
          </Text>
          {panel.waitlist.map((entry) => {
            const day = formatDay(entry.date, locale);
            return (
              <Card key={entry.id}>
                <Text style={styles.service}>{entry.serviceName}</Text>
                <Text style={styles.muted}>
                  {day} · {entry.staffName ?? t.waitlist.any}
                </Text>
                <Text style={styles.salon}>{entry.salon.name}</Text>
                <Text style={entry.status === 'notified' ? styles.notified : styles.muted}>
                  {entry.status === 'notified' ? t.waitlist.notified : t.waitlist.waiting}
                </Text>
                {entry.autoBook ? <Text style={styles.muted}>{t.waitlist.autoStatus}</Text> : null}
                <View style={styles.waitActions}>
                  {entry.status === 'notified' ? (
                    <Button
                      kind="link"
                      label={t.salon.book}
                      a11yLabel={`${t.salon.book}: ${entry.salon.name}`}
                      onPress={() =>
                        props.onBook(entry.salon.slug, entry.salon.name, {
                          serviceId: entry.serviceId,
                          ...(entry.staffId ? { staffId: entry.staffId } : {}),
                        })
                      }
                    />
                  ) : null}
                  <WaitlistLeaveAction
                    t={t}
                    label={`${t.waitlist.leave}: ${entry.serviceName}, ${day}`}
                    asking={leaveId === entry.id}
                    busy={busy.has(`upcoming:${entry.id}`)}
                    onAsk={() => setLeaveId(entry.id)}
                    onDismiss={() => setLeaveId(null)}
                    onConfirm={() => {
                      setLeaveId(null);
                      focusControl(upcomingTab.current);
                      void remove({ tab: 'upcoming', id: entry.id });
                    }}
                  />
                </View>
              </Card>
            );
          })}
        </View>
      ) : null}

      {panel?.tab === 'past' && panel.summary.completed > 0 ? (
        <SummaryCard summary={panel.summary} t={t} locale={locale} />
      ) : null}

      {(tab === 'upcoming' || tab === 'past') && items && items.length === 0 ? (
        <Text style={styles.empty}>
          {tab === 'upcoming' ? t.visits.emptyUpcoming : t.visits.emptyPast}
        </Text>
      ) : null}

      {salons.length > 1 ? (
        <View style={styles.salonChips} role="group" aria-label={t.visits.salonFilter}>
          {[{ slug: null, name: t.visits.allSalons }, ...salons].map((s) => (
            <Pressable
              accessibilityLabel={s.name}
              key={s.slug ?? ''}
              accessibilityRole="button"
              accessibilityState={{ selected: selectedSalon === s.slug }}
              aria-pressed={selectedSalon === s.slug}
              onPress={() => {
                if (selectedSalon !== s.slug) {
                  setSalon(s.slug);
                  setVisitLimit(visitsPerPage);
                }
              }}
              style={[styles.salonChip, selectedSalon === s.slug && styles.tabActive]}
            >
              <Text style={[styles.tabText, selectedSalon === s.slug && styles.tabTextActive]}>
                {s.name}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {groups.map((group) => (
        <View key={group.items[0]!.id} style={{ gap: 8 }}>
          <Text role="heading" aria-level={2} style={styles.day}>
            {formatDay(group.date, locale)}
          </Text>
          {group.items.map((visit) => (
            <VisitCard
              key={visit.id}
              visit={visit}
              api={api}
              purchased={purchases[visit.id]}
              t={t}
              locale={locale}
              onOpen={openVisit}
            />
          ))}
        </View>
      ))}

      {filteredVisits.length > visitLimit ? (
        <Button
          kind="secondary"
          label={t.catalog.more}
          onPress={() => setVisitLimit(visitLimit + visitsPerPage)}
        />
      ) : null}

      <Button label={t.catalog.title} onPress={() => props.onFindSalon()} />
      <Button kind="link" label={t.shop.entry} onPress={props.onShop} />
      <RecentSalons
        t={t}
        recent={props.recent ?? []}
        onOpen={(salon) => props.onOpenSalon(salon.slug, salon.name)}
        onClear={() => props.onClearRecent?.()}
      />
      <Disclosure label={t.visits.profile}>
        <Text style={styles.muted}>{t.visits.downloadDataHint}</Text>
        {downloadError ? <ErrorText>{errorText(downloadError.cause, t)}</ErrorText> : null}
        <Button
          kind="link"
          label={downloadError ? t.retry : t.visits.downloadData}
          busy={busy.has('export')}
          onPress={() => runAction('export', downloadData)}
        />
        {signOutError ? <ErrorText>{errorText(signOutError.cause, t)}</ErrorText> : null}
        <Button
          kind="link"
          label={signOutError ? t.retry : t.visits.signOut}
          a11yLabel={signOutError ? `${t.retry}: ${t.visits.signOut}` : t.visits.signOut}
          busy={busy.has('signOut')}
          onPress={() => runAction('signOut', signOut)}
        />
        <LanguageRow label={t.language} locale={locale} onLocale={props.onLocale} />
      </Disclosure>
    </ScrollView>
  );
});

/** Task 293: how many visits took place, in how many salons, since when, and what they cost. */
function SummaryCard({
  summary,
  t,
  locale,
}: {
  summary: ClientVisitSummary;
  t: Dictionary;
  locale: Locale;
}) {
  const lines = visitSummaryLines(summary, t.visits, locale);
  return (
    <View role="region" aria-label={t.visits.summaryTitle}>
      <Card>
        <Text role="heading" aria-level={2} style={styles.service}>
          {t.visits.summaryTitle}
        </Text>
        <Text style={styles.muted}>{lines.visits}</Text>
        {lines.spent ? <Text style={styles.muted}>{lines.spent}</Text> : null}
      </Card>
    </View>
  );
}

const VisitCard = memo(function VisitCard({
  api,
  visit,
  purchased,
  t,
  locale,
  onOpen,
}: {
  visit: ClientAppointment;
  api: ClientApi;
  purchased?: string;
  t: Dictionary;
  locale: Locale;
  onOpen: (visit: ClientAppointment, action?: 'move' | 'review') => void;
}) {
  const [productsOpen, setProductsOpen] = useState(false);
  const faded = visit.status === 'cancelled' || visit.status === 'expired';
  const address = salonAddress(visit.salon);
  const drink = visitDrink(visit, t);
  const purchaseLine = purchased ? `${t.visitProducts.statusHanded}: ${purchased}` : '';
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${visit.time} ${visit.service.name}, ${visit.salon.name}`}
        accessibilityHint={[purchaseLine, t.visit.open].filter(Boolean).join('. ')}
        onPress={() => onOpen(visit)}
        style={({ pressed }) => pressed && { opacity: 0.7 }}
      >
        <View style={{ gap: 6 }}>
          <View style={styles.cardTop}>
            <Text style={[styles.time, faded && styles.faded]}>{visit.time}</Text>
            <Text
              style={[
                styles.badge,
                visit.status === 'confirmed' && styles.badgeOk,
                (visit.status === 'cancelled' || visit.status === 'no_show') && styles.badgeOff,
              ]}
            >
              {visit.awaitingApproval ? `⏳ ${t.visits.waiting}` : t.visits.status[visit.status]}
            </Text>
          </View>
          <Text style={[styles.service, faded && styles.faded]}>{visit.service.name}</Text>
          <Text style={styles.muted}>
            {fill(t.visits.with, { staff: visit.staff.displayName })} ·{' '}
            {visit.service.durationMinutes} {t.visits.minutes} ·{' '}
            {formatPrice(visit.service.priceGrosze, visit.currency, locale)}
          </Text>
          <Text style={styles.salon}>{visit.salon.name}</Text>
          {address ? <Text style={styles.muted}>{address}</Text> : null}
          {drink ? <Text style={styles.salon}>{drink}</Text> : null}
          {purchaseLine ? <Text style={styles.muted}>{purchaseLine}</Text> : null}
          <Text style={styles.more}>{t.visit.open} ›</Text>
        </View>
      </Pressable>
      {visit.status === 'confirmed' && Date.parse(visit.end) > Date.now() ? (
        <>
          <Button
            kind="link"
            label={t.visitProducts.title}
            expanded={productsOpen}
            onPress={() => setProductsOpen(!productsOpen)}
          />
          {productsOpen && (
            <VisitProductsCard
              api={api}
              t={t}
              locale={locale}
              visitId={visit.id}
              completed={false}
              showEmpty
            />
          )}
          {visit.canChange && <Button label={t.visit.move} onPress={() => onOpen(visit, 'move')} />}
          <VisitQr visit={visit} locale={locale} />
        </>
      ) : null}
      {visit.canRate && (
        <Button
          kind="secondary"
          label={visitLabels[locale].rate}
          onPress={() => onOpen(visit, 'review')}
        />
      )}
    </Card>
  );
});

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 16 },
  header: { gap: 4 },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  tabs: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    gap: 6,
  },
  tab: {
    maxWidth: '100%',
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 13,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabActive: { backgroundColor: colors.ink },
  tabText: {
    maxWidth: '100%',
    color: colors.ink,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  tabTextActive: { color: '#fff' },
  salonChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  salonChip: {
    maxWidth: '100%',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  notified: { color: '#1e6b3a', fontSize: 14, lineHeight: 20, fontWeight: '600' },
  waitActions: { flexWrap: 'wrap', flexDirection: 'row', justifyContent: 'flex-end', gap: 12 },
  empty: { color: colors.muted, fontSize: 16, textAlign: 'center', paddingVertical: 12 },
  day: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginTop: 4,
  },
  cardTop: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  time: { fontSize: 22, fontWeight: '700', color: colors.ink },
  service: { fontSize: 17, fontWeight: '600', color: colors.ink },
  more: { color: colors.ink, fontSize: 14, fontWeight: '600', marginTop: 6 },
  salon: { fontSize: 15, fontWeight: '600', color: colors.ink, marginTop: 6 },
  faded: { color: colors.muted, textDecorationLine: 'line-through' },
  badge: {
    maxWidth: '100%',
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  badgeOk: { color: '#1e6b3a', borderColor: '#b9dcc4', backgroundColor: '#eef7f0' },
  badgeOff: { color: colors.danger, borderColor: '#efc6c2' },
});
