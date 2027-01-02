import { visitStaffName } from './visitCardWords';
import { wrapText } from './profile/text';
import { useLargeText } from './useLargeText';
import { visitRows } from './visitRows';
import { visitCopy } from '../locales/visitCopy';
import { canBuyAgain, type BoughtAgain } from '../buyAgain';
import { BuyAgain } from './BuyAgain';
import { CurrentOrder, orderGroups, PastOrder } from './OrderCards';
import { OrderTicket } from './MarketOrders';
import { orderWords } from './orderWords';
import { invalidateOrders } from './pickupOrder';
import {
  Activity,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  AccessibilityInfo,
  AppState,
  BackHandler,
  FlatList,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import {
  type ClientApi,
  type ClientAppointment,
  type ClientLoyaltyCard,
  type ClientPerson,
  type ClientVisitSummary,
  type ClientVoucher,
  type ClientVoucherOrder,
  type ClientWaitlistEntry,
  type FavoriteSalon,
  type Locale,
  type Scope,
  type ShippingOrder,
} from '../api';
import type { BookingPreset } from '../booking';
import { errorText } from '../errors';
import { formatDay, salonsOf, shortMonth, visitSummaryLines } from '../format';
import { recentSpecialists } from '../favorite';
import { fill, type Dictionary } from '../i18n';
import { ProfileIcon } from './profile/ProfileIcon';
import { ProfileSettings } from './ProfileSettings';
import { visitProductLists } from '../shop';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { Button, Card, colors, ErrorText, Heading, LoadingCards, Pressable } from '../ui';
import { BonusesView } from './BonusesView';
import { walletSalons, type WalletPage } from '../bonus';
import { VouchersView } from './VouchersView';
import { WalletTabs, type WalletTab } from './WalletTabs';
import { walletWords } from './walletWords';
import { profileWords } from './profile/words';
import { FavoritePeople, FavoriteTabs, type FavoriteKind } from './FavoritePeople';
import { searchWords } from '../locales/searchWords';
import { FavoritesView, registerFavoriteSession, removeEntry } from './FavoritesView';
import { VisitScreen, visitLabels } from './VisitScreen';
import { WaitlistOfferCard, type OfferResult } from './WaitlistOfferCard';
import { waitlistOfferWords } from './waitlistOfferWords';
import { windowLabel } from '../waitlistOffer';
import { clockText } from '../us';
import { themedStyles, useTheme } from '../theme';
import { useVisitMemory } from '../useVisitMemory';
import { pastVisits } from '../visitHistory';
import { listedVisit, visitMemory } from '../visitMemory';
import { OfflineBanner } from './OfflineBanner';

type Tab = Scope | 'orders' | 'bonuses' | 'vouchers' | 'favorites';

const visitTabs: readonly Tab[] = ['upcoming', 'past', 'orders'];
const profileTabs: readonly Tab[] = ['bonuses', 'favorites'];

type TabData =
  | {
      tab: 'upcoming';
      items: ClientAppointment[];
      waitlist: ClientWaitlistEntry[];
      mine: ReturnType<typeof recentSpecialists>;
    }
  | { tab: 'past'; items: ClientAppointment[]; summary: ClientVisitSummary }
  | { tab: 'orders'; items: ShippingOrder[] }
  | { tab: 'bonuses'; items: ClientLoyaltyCard[] }
  | { tab: 'vouchers'; items: ClientVoucher[]; orders?: ClientVoucherOrder[] }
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

// A refresh returns new JSON objects even for unchanged visits. Compare the full
// snapshot so opening a reused row never passes stale details to VisitScreen.
function reuseVisits(current: TabData | null, next: TabData): TabData {
  if ((next.tab !== 'upcoming' && next.tab !== 'past') || current?.tab !== next.tab) return next;
  if (current.items === next.items) return next;
  const previous = new Map(current.items.map((visit) => [visit.id, visit]));
  const items = next.items.map((visit) => {
    const old = previous.get(visit.id);
    return old && JSON.stringify(old) === JSON.stringify(visit) ? old : visit;
  });
  return { ...next, items };
}

// Reuse recent reads on quick tab switches. Pull-to-refresh always asks the server.
const freshForMs = 30_000;
const visitsPerPage = 20;

export function readTab(
  api: ClientApi,
  tab: Tab,
  past: () => ReturnType<ClientApi['appointments']>,
  fresh = true,
): Promise<TabData> {
  return withNetworkTimeout(loadTab(api, tab, past, fresh));
}

async function readVouchers(api: ClientApi) {
  const { items, orders } = await api.vouchers();
  if (
    !Array.isArray(items) ||
    items.some((voucher) => !Array.isArray(voucher?.uses)) ||
    (orders !== undefined && !Array.isArray(orders))
  ) {
    throw new TypeError('Incomplete vouchers');
  }
  return { tab: 'vouchers' as const, items, orders };
}

async function loadTab(
  api: ClientApi,
  tab: Tab,
  past: () => ReturnType<ClientApi['appointments']>,
  fresh: boolean,
): Promise<TabData> {
  if (tab === 'orders') {
    const { orders } = await api.shippingOrders();
    if (!Array.isArray(orders) || orders.some((order) => !Array.isArray(order?.items))) {
      throw new TypeError('Incomplete shipping orders');
    }
    return { tab, items: orders };
  }
  if (tab === 'bonuses') {
    const { items } = await api.loyalty();
    if (
      !Array.isArray(items) ||
      items.some(
        (card) =>
          !Array.isArray(card?.coupons) ||
          !Array.isArray(card.history) ||
          !Array.isArray(card.bonuses),
      )
    )
      throw new TypeError('Incomplete bonuses');
    return { tab, items };
  }
  if (tab === 'vouchers') return readVouchers(api);
  if (tab === 'favorites') {
    const { items } = await api.favorites();
    if (!Array.isArray(items)) throw new TypeError('Incomplete favorites');
    return { tab, items };
  }
  if (tab === 'past') {
    const [visits, summary] = await Promise.all([past(), api.visitSummary()]);
    if (!Array.isArray(visits.items) || (summary.completed > 0 && !Array.isArray(summary.spent))) {
      throw new TypeError('Incomplete visit history');
    }
    return { tab, items: visits.items, summary };
  }
  const memory = visitMemory(api);
  const [visits, waiting, history] = await Promise.all([
    // The start screen may have asked a moment ago.
    memory ? (fresh ? memory.read() : memory.latest()) : api.appointments(tab),
    api.waitlist(),
    past(),
  ]).catch((cause: unknown) => {
    memory?.failed(cause);
    throw cause;
  });
  if (!Array.isArray(visits.items) || !Array.isArray(waiting.items)) {
    throw new TypeError('Incomplete upcoming visits');
  }
  return {
    tab,
    items: visits.items,
    waitlist: waiting.items,
    mine: recentSpecialists(history.items),
  };
}

/** Without internet "Upcoming" shows the phone's copy; null when there is none to show. */
function savedUpcoming(api: ClientApi, current: TabData | null): TabData | null {
  const memory = visitMemory(api)?.snapshot();
  if (!memory?.offline || !memory.visits?.length) return null;
  const items = memory.visits.map(listedVisit);
  return current?.tab === 'upcoming'
    ? { ...current, items }
    : { tab: 'upcoming', items, waitlist: [], mine: [] };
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
  const large = useLargeText();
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
        <Text style={[styles.service, large && wrapText]}>{t.waitlist.leaveAsk}</Text>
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
 * "Wallet" — the bonuses of those salons and the gift vouchers — and the favourite salons.
 */
export const VisitsScreen = memo(function VisitsScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  person: ClientPerson;
  onLocale: (locale: Locale) => void;
  /** The booking in the app: "Book again" on a visit, "Book" on a loyalty card. */
  onBook: (slug: string, name: string, preset?: BookingPreset) => void;
  /** A salon's page (from "Favourites"). */
  onOpenSalon: (slug: string, name: string) => void;
  /** Grows when a salon is saved or removed elsewhere (its page): "Favourites" reloads. */
  favoritesVersion: number;
  section: 'visits' | 'profile';
  /** Opens the wallet at this tab instead of the profile. */
  initialWallet?: WalletTab;
  /** A visit of the bonuses' history, or the one that keeps some of them. */
  onOpenVisit?: (id: string) => void;
  onVoucherOrder: (order: ClientVoucherOrder) => void;
  onBuyVoucher: () => void;
  /** "Buy again": what is still sold, for the basket of the Market. */
  onBuyAgain?: (again: BoughtAgain) => void;
  visible?: boolean;
  offerEntryId?: string;
  onDetailChange?: (open: boolean) => void;
  onSignOut: () => Promise<void>;
  onAppearance: () => void;
  onInvibConsents?: () => void;
  onDeleteAccount: () => void;
  /** The server no longer accepts the session (signed out elsewhere, or it ended). */
  onSessionEnded: () => void;
}) {
  useTheme();
  const { api, t, locale, onSessionEnded, visible = true } = props;
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const target = useRef(props.offerEntryId);
  const [outcomes, setOutcomes] = useState<
    Record<string, { expiresAt: string; result: OfferResult }>
  >({});
  const large = useLargeText();
  const section = props.section;
  const profile = section === 'profile';
  useLayoutEffect(() => {
    if (!profile) return registerFavoriteSession(api, onSessionEnded);
  }, [api, profile, onSessionEnded]);
  const [previousSection, setPreviousSection] = useState(section);
  const [favoriteKind, setFavoriteKind] = useState<FavoriteKind>('salons');
  const [tab, setTab] = useState<Tab>(profile ? (props.initialWallet ?? 'bonuses') : 'upcoming');
  const [profileOverview, setProfileOverview] = useState(profile && !props.initialWallet);
  const [data, setData] = useState<TabData | null>(null);
  const panel = !profileOverview && data?.tab === tab ? data : null;
  // Task 298: the history of one salon only (its slug); null = every salon.
  const [salon, setSalon] = useState<string | null>(null);
  const [visitLimit, setVisitLimit] = useState(visitsPerPage);
  const [error, setError] = useState<{
    cause: unknown;
    removal?: Removal;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<ClientAppointment | null>(null);
  const [openOrder, setOpenOrder] = useState<string | null>(null);
  const changed = useRef<{ visit?: ClientAppointment } | null>(null);
  const { offline, readAt, visits: kept } = useVisitMemory(api);
  const cache = useRef(new Map<Tab, { data: TabData; until: number; version: number }>());
  const reading = useRef(
    new Map<
      Tab,
      {
        version: number;
        promise: Promise<TabData>;
        removals: Removal[];
      }
    >(),
  );
  const [offerVersion, setOfferVersion] = useState(0);
  const version =
    tab === 'favorites' ? props.favoritesVersion : tab === 'upcoming' ? offerVersion : 0;
  const latestLoad = useRef(0);
  const pending = useRef(new Set<string>());
  const [leaveId, setLeaveId] = useState<string | null>(null);
  const upcomingTab = useRef<ComponentRef<typeof View>>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  if (previousSection !== section) {
    setPreviousSection(section);
    setProfileOverview(profile);
    setTab(profile ? 'bonuses' : 'upcoming');
    setError(null);
    setOpen(null);
    setOpenOrder(null);
    setLeaveId(null);
    setSalon(null);
    setVisitLimit(visitsPerPage);
  }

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
      if (fresh && (tab === 'upcoming' || tab === 'past')) {
        // A cancellation can move a visit between tabs. An older in-flight
        // response must not restore the other tab's snapshot either.
        const other = tab === 'upcoming' ? 'past' : 'upcoming';
        cache.current.delete(other);
        reading.current.delete(other);
      }
      const saved = cache.current.get(tab);
      let read = reading.current.get(tab);
      if (!read && !fresh && saved && saved.until > Date.now() && saved.version === version) {
        setData((current) => reuseVisits(current, saved.data));
        setLoading(false);
        return;
      }
      if (!read || read.version !== version) {
        read = {
          version,
          removals: [],
          promise: readTab(api, tab, () => pastVisits(api, fresh), fresh),
        };
        reading.current.set(tab, read);
      }
      setLoading(true);
      // Known to be without internet: the copy does not wait for another attempt to fail.
      if (tab === 'upcoming') setData((current) => savedUpcoming(api, current) ?? current);
      try {
        const response = await read.promise;
        const result = read.removals.reduce(withoutEntry, response);
        // Keep upcoming visits on a quick return. A late summary belongs to the
        // abandoned history view. pastVisits still shares the appointments.
        if (
          request === latestLoad.current ||
          (tab === 'upcoming' && reading.current.get(tab) === read)
        ) {
          cache.current.set(tab, { data: result, until: Date.now() + freshForMs, version });
        }
        if (request !== latestLoad.current) return;
        setData((current) => reuseVisits(current, result));
        setError(null);
      } catch (cause) {
        if (!api.signedIn) return onSessionEnded();
        if (request !== latestLoad.current) return;
        cache.current.delete(tab);
        if (tab === 'upcoming' && savedUpcoming(api, null)) {
          setData((current) => savedUpcoming(api, current));
          setError(null);
        } else setError({ cause });
      } finally {
        if (reading.current.get(tab) === read) reading.current.delete(tab);
        if (request === latestLoad.current) setLoading(false);
      }
    },
    [api, tab, version, onSessionEnded],
  );

  useEffect(() => {
    if (!visible || profileOverview) return;
    void load(false);
    return () => {
      latestLoad.current++;
    };
  }, [load, visible, profileOverview]);

  // The connection is back: whatever is on the screen is read again without a tap.
  const wasOffline = useRef(offline);
  useEffect(() => {
    const back = wasOffline.current && !offline;
    wasOffline.current = offline;
    if (back && visible && !profileOverview) void load(true);
  }, [offline, visible, profileOverview, load]);

  const lastEnd = useRef(0);
  useEffect(() => {
    if (!visible || open || loading || panel?.tab !== 'upcoming') return;
    // The server keeps an ongoing visit in upcoming until its end. Handle
    // delayed responses too, without looping if the device clock is ahead.
    let next = Infinity;
    for (const visit of panel.items) {
      const end = Date.parse(visit.end);
      if (end > lastEnd.current && end < next) next = end;
    }
    if (!Number.isFinite(next)) return;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      const delay = next - Date.now();
      if (delay > 0) {
        timer = setTimeout(schedule, Math.min(delay, 2_147_483_647));
        return;
      }
      lastEnd.current = Date.now();
      void load(true);
    }
    schedule();
    return () => clearTimeout(timer);
  }, [visible, open, loading, panel, load]);

  // The wallet is a page of its own inside the profile, with a way back.
  const wallet = profile && !profileOverview && (tab === 'bonuses' || tab === 'vouchers') && tab;
  /** A salon's page in the wallet, or the history of its bonuses. */
  const [walletPage, setWalletPage] = useState<WalletPage | null>(null);
  const openWalletPage = useCallback((page: WalletPage | null) => {
    setWalletPage(page);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, []);
  const walletCards = panel?.tab === 'bonuses' ? walletSalons(panel.items) : [];
  const walletSalon = walletCards.find((c) => c.organization.id === walletPage?.organizationId);
  /** The history or the tier, over the page of the salon. */
  const inner = !!walletSalon && !!(walletPage?.history || walletPage?.level);
  const inWallet = !!walletSalon;
  /** From there back to the salon, from the salon to the wallet; with one salon they are one. */
  const stepBack = useCallback(
    () =>
      openWalletPage(
        inner && walletCards.length > 1 ? { organizationId: walletPage.organizationId } : null,
      ),
    [openWalletPage, walletPage, inner, walletCards.length],
  );
  const closeWallet = useCallback(() => {
    setWalletPage(null);
    setProfileOverview(true);
    setTab('bonuses');
    setError(null);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, []);
  useEffect(() => {
    if (!wallet || !visible || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (inWallet) stepBack();
      else closeWallet();
      return true;
    });
    return () => sub.remove();
  }, [wallet, visible, closeWallet, inWallet, stepBack]);
  // The salon may take the money while the client looks at the wallet.
  const waitingOrders = visible && panel?.tab === 'vouchers' ? (panel.orders?.length ?? 0) : 0;
  useEffect(() => {
    if (!waitingOrders) return;
    let active = true;
    let checking = false;
    const timer = setInterval(async () => {
      if (checking || reading.current.has('vouchers') || AppState.currentState === 'background')
        return;
      const request = latestLoad.current;
      checking = true;
      try {
        const result = await withNetworkTimeout(readVouchers(api));
        // A tab switch, manual refresh or newly added voucher takes precedence.
        if (!active || request !== latestLoad.current) return;
        cache.current.set('vouchers', { data: result, until: Date.now() + freshForMs, version: 0 });
        setData(result);
        setError(null);
      } catch {
        if (!api.signedIn) onSessionEnded();
      } finally {
        checking = false;
      }
    }, 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api, waitingOrders, onSessionEnded]);
  const voucherAdded = useCallback((voucher: ClientVoucher) => {
    // An answer still on its way was read before the voucher was added.
    latestLoad.current++;
    setLoading(false);
    reading.current.delete('vouchers');
    cache.current.delete('vouchers');
    setData((current) =>
      current?.tab === 'vouchers'
        ? { ...current, items: [voucher, ...current.items.filter((v) => v.id !== voucher.id)] }
        : current,
    );
  }, []);

  function selectTab(next: Tab) {
    if (tab === next && !profileOverview) return;
    setProfileOverview(false);
    setWalletPage(null);
    setOpenOrder(null);
    setLeaveId(null);
    setSalon(null);
    setVisitLimit(visitsPerPage);
    setError(null);
    setTab(next);
    if (profileOverview && next === 'bonuses') scroll.current?.scrollTo({ y: 0, animated: false });
  }

  const tabs = profile ? profileTabs : visitTabs;
  const { onDetailChange } = props;
  useLayoutEffect(() => {
    onDetailChange?.(Boolean(open || openOrder));
    return () => onDetailChange?.(false);
  }, [onDetailChange, open, openOrder]);
  const showOrder = useCallback((order: ShippingOrder) => setOpenOrder(order.id), []);
  const closeOrder = useCallback(() => setOpenOrder(null), []);
  useEffect(() => {
    if (!openOrder || !visible || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeOrder();
      return true;
    });
    return () => sub.remove();
  }, [openOrder, visible, closeOrder]);
  const orderChanged = useCallback((order: ShippingOrder) => {
    // An answer still on its way was read before the change.
    latestLoad.current++;
    setLoading(false);
    reading.current.delete('orders');
    cache.current.delete('orders');
    invalidateOrders();
    setData((current) =>
      current?.tab === 'orders'
        ? { ...current, items: current.items.map((o) => (o.id === order.id ? order : o)) }
        : current,
    );
  }, []);

  const remove = useCallback(
    (removal: Removal) => {
      const { tab: target, id } = removal;
      return runAction(`${target}:${id}`, async () => {
        const request = latestLoad.current;
        try {
          await removeEntry(api, target, id);
          const saved = cache.current.get(target);
          if (saved) saved.data = withoutEntry(saved.data, removal);
          // A concurrent refresh may still include the entry that was just removed.
          reading.current.get(target)?.removals.push(removal);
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

  const closeVisit = useCallback(() => {
    setOpen(null);
    if (changed.current) {
      const { visit } = changed.current;
      changed.current = null;
      if (visit) setData((current) => current && updateListedVisit(current, visit));
      cache.current.clear();
      reading.current.clear();
      void load(true);
    }
  }, [load]);
  const visitChanged = useCallback(
    (visit?: ClientAppointment) => {
      if (visit || !changed.current) changed.current = { visit };
      visitMemory(api)?.changed(visit);
    },
    [api],
  );

  const items = panel?.tab === 'upcoming' || panel?.tab === 'past' ? panel.items : null;
  const history = panel?.tab === 'past' ? panel.items : null;
  const salons = useMemo(() => (history ? salonsOf(history) : []), [history]);
  const selectedSalon = salons.some((s) => s.slug === salon) ? salon : null;
  const filteredVisits = useMemo(
    () =>
      (selectedSalon ? items?.filter((visit) => visit.salon.slug === selectedSalon) : items) ?? [],
    [items, selectedSalon],
  );
  const rows = useMemo(() => visitRows(filteredVisits, visitLimit), [filteredVisits, visitLimit]);
  const retryRemoval = error?.removal;

  const detail = open && (
    <VisitScreen
      api={api}
      t={t}
      locale={locale}
      visit={open}
      onBack={closeVisit}
      onBook={props.onBook}
      onChanged={visitChanged}
      onSessionEnded={onSessionEnded}
      onBuyAgain={props.onBuyAgain}
    />
  );

  const refreshControl = profileOverview ? undefined : (
    <RefreshControl
      refreshing={loading}
      onRefresh={() => {
        if (tab === 'past' || tab === 'upcoming') visitProductLists.clear(api);
        void load(true);
      }}
    />
  );
  const heading = walletSalon ? (
    <>
      <View style={{ alignItems: 'flex-start', marginLeft: -8, marginBottom: -12 }}>
        <Button
          kind="link"
          label={`‹ ${inner && walletCards.length > 1 ? walletSalon.organization.name : t.bonuses.tab}`}
          a11yLabel={
            inner && walletCards.length > 1 ? walletSalon.organization.name : t.bonuses.tab
          }
          onPress={stepBack}
        />
      </View>
      <Heading>
        {walletPage!.history
          ? t.bonuses.history
          : walletPage!.level
            ? walletWords[locale].level
            : walletSalon.organization.name}
      </Heading>
    </>
  ) : wallet ? (
    <>
      <View style={{ alignItems: 'flex-start', marginLeft: -8, marginBottom: -12 }}>
        <Button
          kind="link"
          label={`‹ ${t.visits.profile}`}
          a11yLabel={t.visits.profile}
          onPress={closeWallet}
        />
      </View>
      <Heading>{t.bonuses.tab}</Heading>
      <WalletTabs locale={locale} label={t.bonuses.tab} selected={wallet} onSelect={selectTab} />
    </>
  ) : (
    <>
      {tab === 'upcoming' && offline && kept?.length ? (
        <OfflineBanner readAt={readAt} locale={locale} />
      ) : null}
      <View style={profile ? styles.profileHeader : styles.header}>
        <Heading>
          {profileOverview
            ? t.visits.profile
            : tab === 'favorites'
              ? t.favorites.tab
              : t.visits.title}
        </Heading>
        {profile ? (
          <ProfileCard
            key={props.person.email}
            api={api}
            email={props.person.email}
            onSessionEnded={onSessionEnded}
          />
        ) : null}
      </View>
      <View
        style={
          profile
            ? large
              ? styles.stack
              : styles.tiles
            : [styles.tabs, large && { flexDirection: 'column' }]
        }
        accessibilityRole="tablist"
      >
        {tabs.map((s) => {
          const selected = !profileOverview && s === tab;
          const label = {
            upcoming: t.visits.upcoming,
            past: visitCopy[locale].pastTab,
            orders: visitCopy[locale].ordersTab,
            bonuses: t.bonuses.tab,
            vouchers: t.bonuses.tab,
            favorites: t.favorites.tab,
          }[s];
          const tile = s === 'bonuses' || s === 'favorites';
          return (
            <Pressable
              key={s}
              ref={s === 'upcoming' ? upcomingTab : undefined}
              accessibilityLabel={label}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              aria-selected={selected}
              onPress={() => selectTab(s)}
              style={
                tile
                  ? [styles.tile, !large && { flex: 1 }, selected && styles.selectedTile]
                  : [styles.tab, selected && styles.tabActive]
              }
            >
              {tile ? (
                <>
                  <ProfileIcon name={s} />
                  <Text style={styles.tileTitle}>{label}</Text>
                  <Text style={styles.subtitle}>
                    {s === 'bonuses'
                      ? walletWords[locale].subtitle
                      : profileWords[locale].favorites}
                  </Text>
                </>
              ) : (
                <Text style={[styles.tabText, large && wrapText, selected && styles.tabTextActive]}>
                  {label}
                </Text>
              )}
            </Pressable>
          );
        })}
      </View>
    </>
  );
  const people = !profileOverview && tab === 'favorites' && favoriteKind === 'specialists';
  const content = (
    <>
      {!profileOverview && tab === 'favorites' ? (
        <FavoriteTabs
          words={searchWords[locale]}
          label={t.favorites.tab}
          selected={favoriteKind}
          onSelect={setFavoriteKind}
        />
      ) : null}
      {people ? (
        <FavoritePeople api={api} t={t} locale={locale} visible={visible} onBook={props.onBook} />
      ) : null}
      {error && !people ? (
        <View style={{ gap: 12 }}>
          <ErrorText>{errorText(error.cause, t)}</ErrorText>
          <Button
            kind="secondary"
            label={
              retryRemoval || (!data && !profile) || tab === 'orders' ? t.retry : t.visits.refresh
            }
            busy={retryRemoval ? busy.has(`${retryRemoval.tab}:${retryRemoval.id}`) : loading}
            onPress={() => (retryRemoval ? remove(retryRemoval) : load(true))}
          />
        </View>
      ) : null}
      {!profileOverview && !error && !panel && !people ? <LoadingCards label={t.loading} /> : null}
      {panel?.tab === 'bonuses' ? (
        <BonusesView
          t={t}
          locale={locale}
          items={panel.items}
          onBook={props.onBook}
          page={walletPage}
          onPage={openWalletPage}
          onOpenVisit={props.onOpenVisit}
          birthday={{ api, person: props.person }}
        />
      ) : null}
      {panel?.tab === 'vouchers' ? (
        <VouchersView
          api={api}
          t={t}
          locale={locale}
          items={panel.items}
          orders={panel.orders}
          onOrder={props.onVoucherOrder}
          onBuy={props.onBuyVoucher}
          onAdded={voucherAdded}
          onSessionEnded={onSessionEnded}
        />
      ) : null}
      {panel?.tab === 'favorites' && !people ? (
        <FavoritesView
          t={t}
          locale={locale}
          items={panel.items}
          onOpen={props.onOpenSalon}
          onBook={props.onBook}
          onRemove={removeFavorite}
        />
      ) : null}
    </>
  );
  const controls = (
    <>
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
              style={[
                styles.salonChip,
                large && { minHeight: 44, borderRadius: 16 },
                selectedSalon === s.slug && { borderColor: colors.ink },
              ]}
            >
              <Text
                style={[
                  styles.tabText,
                  large && wrapText,
                  selectedSalon === s.slug && styles.tabTextActive,
                ]}
              >
                {s.name}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {panel?.tab === 'upcoming' && panel.waitlist.length > 0 ? (
        <>
          <Text role="heading" aria-level={2} style={[styles.day, large && wrapText]}>
            {t.waitlist.title}
          </Text>
          {panel.waitlist.map((entry) => {
            const day = formatDay(entry.date, locale, entry.salon.timezone);
            const previous = outcomes[entry.id];
            const outcome =
              !entry.offer || previous?.expiresAt === entry.offer.expiresAt
                ? previous?.result
                : undefined;
            return (
              <View
                key={entry.id}
                onLayout={
                  target.current === entry.id
                    ? (event) => {
                        if (target.current !== entry.id) return;
                        scroll.current?.scrollTo({
                          y: event.nativeEvent.layout.y,
                          animated: false,
                        });
                        target.current = undefined;
                      }
                    : undefined
                }
              >
                <Card>
                  <Text style={[styles.service, large && wrapText]}>{entry.serviceName}</Text>
                  <Text style={[styles.muted, large && styles.largeDetail]}>
                    {day} · {windowLabel(entry, locale)} · {entry.staffName ?? t.waitlist.any}
                  </Text>
                  <Text style={[styles.salon, large && wrapText]}>{entry.salon.name}</Text>
                  {entry.status !== 'offered' && (
                    <Text
                      style={[
                        entry.status === 'notified' ? styles.notified : styles.muted,
                        large && styles.largeDetail,
                      ]}
                    >
                      {entry.status === 'notified' ? t.waitlist.notified : t.waitlist.waiting}
                    </Text>
                  )}
                  {outcome && outcome !== 'confirm' && (
                    <Text
                      style={{ color: colors.plain }}
                      role="status"
                      accessibilityLiveRegion="polite"
                    >
                      {
                        waitlistOfferWords[locale][
                          outcome === 'decline' ? 'declinedStay' : 'offerGone'
                        ]
                      }
                    </Text>
                  )}
                  {entry.status === 'offered' && entry.offer && !outcome && (
                    <WaitlistOfferCard
                      key={entry.offer.expiresAt}
                      entry={entry}
                      api={api}
                      t={t}
                      locale={locale}
                      onResult={(result) => {
                        // The booking already succeeded even if refreshing visits fails.
                        if (result === 'confirm') {
                          setData(
                            (current) =>
                              current && withoutEntry(current, { tab: 'upcoming', id: entry.id }),
                          );
                        }
                        setOutcomes((old) => ({
                          ...old,
                          [entry.id]: { expiresAt: entry.offer!.expiresAt, result },
                        }));
                        // The visits read a moment ago do not have this one yet.
                        visitMemory(api)?.changed();
                        cache.current.delete('upcoming');
                        setOfferVersion((v) => v + 1);
                      }}
                      onSessionEnded={onSessionEnded}
                    />
                  )}
                  {entry.autoBook ? (
                    <Text style={[styles.muted, large && styles.largeDetail]}>
                      {t.waitlist.autoStatus}
                    </Text>
                  ) : null}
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
              </View>
            );
          })}
        </>
      ) : null}
    </>
  );
  const footer = (
    <>
      {filteredVisits.length > visitLimit ? (
        <Button
          kind="secondary"
          label={t.catalog.more}
          onPress={() => setVisitLimit(visitLimit + visitsPerPage)}
        />
      ) : null}
      {panel?.tab === 'upcoming' && panel.mine.length > 0 ? (
        <View role="region" aria-label={visitLabels[locale].again} style={{ gap: 8 }}>
          <Text role="heading" aria-level={2} style={[styles.service, large && wrapText]}>
            {visitLabels[locale].again}
          </Text>
          <ScrollView horizontal contentContainerStyle={{ gap: 10 }}>
            {panel.mine.map((f) => (
              <Pressable
                key={JSON.stringify([f.slug, f.preset.staffId])}
                accessibilityRole="button"
                accessibilityLabel={fill(t.visits.bookWith, {
                  staff: f.showSalon ? f.staffName + ', ' + f.salonName : f.staffName,
                })}
                accessibilityHint={[
                  f.serviceName,
                  f.salonName,
                  fill(t.visits.visitsCount, { n: String(f.visits) }),
                ].join(', ')}
                style={[styles.specialist, large && { width: 144 }]}
                onPress={() => props.onBook(f.slug, f.salonName, f.preset)}
              >
                <View style={styles.circle}>
                  <Text style={styles.time}>{Array.from(f.staffName.trim())[0]}</Text>
                </View>
                <Text style={[styles.name, large && wrapText]}>{f.staffName}</Text>
                {f.showSalon && <Text style={[styles.name, large && wrapText]}>{f.salonName}</Text>}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}
      {panel?.tab === 'past' && panel.summary.completed > 0 ? (
        <SummaryCard summary={panel.summary} t={t} locale={locale} />
      ) : null}
      {(tab === 'upcoming' || tab === 'past') &&
      items &&
      items.length === 0 &&
      (!error || retryRemoval) ? (
        <View style={{ gap: 8 }}>
          <Text role="status" style={styles.empty}>
            {tab === 'upcoming' ? t.visits.emptyUpcoming : t.visits.emptyPast}
          </Text>
          {!error &&
            (panel?.tab !== 'upcoming' || (!panel.waitlist.length && !panel.mine.length)) && (
              <Button
                kind="link"
                label={t.visits.refresh}
                busy={loading}
                onPress={() => void load(true)}
              />
            )}
        </View>
      ) : null}
      {profile && (
        // Kept while the wallet is open: coming back must not read the account again.
        <View style={wallet ? { display: 'none' } : undefined}>
          <ProfileSettings
            api={api}
            t={t}
            locale={locale}
            onLocale={props.onLocale}
            onSignOut={props.onSignOut}
            onAppearance={props.onAppearance}
            onInvibConsents={props.onInvibConsents}
            onDeleteAccount={props.onDeleteAccount}
            onSessionEnded={onSessionEnded}
            busy={busy}
            runAction={runAction}
          />
        </View>
      )}
    </>
  );

  // Keep the touch target mounted if orders arrive during a horizontal swipe.
  if (tab === 'orders') {
    const orders = panel?.tab === 'orders' ? orderGroups(panel.items) : undefined;
    const shown = orders?.rows.find((order) => order.id === openOrder);
    return (
      <>
        {shown && (
          <ScrollView
            automaticallyAdjustKeyboardInsets
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.screen}
          >
            <OrderTicket
              header={
                <>
                  <View style={{ alignItems: 'flex-start', marginLeft: -8 }}>
                    <Button
                      kind="link"
                      label={`‹ ${visitCopy[locale].ordersTab}`}
                      a11yLabel={visitCopy[locale].ordersTab}
                      onPress={closeOrder}
                    />
                  </View>
                  {error && <ErrorText>{errorText(error.cause, t)}</ErrorText>}
                </>
              }
              signedIn
              order={shown}
              t={t}
              locale={locale}
              onChange={orderChanged}
              onRefresh={() => void load(true)}
            />
          </ScrollView>
        )}
        <Activity mode={shown ? 'hidden' : 'visible'}>
          <FlatList
            refreshControl={refreshControl}
            contentContainerStyle={{ padding: 20 }}
            ListHeaderComponent={<View style={styles.stack}>{heading}</View>}
            data={orders?.rows}
            keyExtractor={(order) => order.id}
            windowSize={7}
            ListEmptyComponent={
              orders && !error ? (
                <Text role="status" style={[styles.empty, { marginTop: 16 }]}>
                  {t.shipping.empty}
                </Text>
              ) : undefined
            }
            renderItem={({ item, index }) => {
              const current = index < orders!.current;
              const first = index === 0 || index === orders!.current;
              return (
                <View style={{ marginTop: first ? 18 : 10, gap: 8 }}>
                  {first && (
                    <Text role="heading" style={styles.orderGroup}>
                      {orderWords[locale][current ? 'now' : 'history']}
                    </Text>
                  )}
                  {current ? (
                    <CurrentOrder order={item} t={t} locale={locale} onOpen={showOrder} />
                  ) : (
                    <PastOrder
                      order={item}
                      t={t}
                      locale={locale}
                      onOpen={showOrder}
                      action={
                        props.onBuyAgain && canBuyAgain(item) ? (
                          <BuyAgain
                            api={api}
                            t={t}
                            locale={locale}
                            order={item}
                            onBought={props.onBuyAgain}
                            onSessionEnded={onSessionEnded}
                          />
                        ) : undefined
                      }
                    />
                  )}
                </View>
              );
            }}
            ListFooterComponent={
              error || !orders ? (
                <View style={{ marginTop: 16 }}>{content}</View>
              ) : (
                <View style={{ marginTop: 8 }}>
                  <Button kind="link" label={t.visits.refresh} onPress={() => void load(true)} />
                </View>
              )
            }
          />
        </Activity>
      </>
    );
  }

  // Keep siblings mounted, but let the detail own the selected visit's controls
  // and product state until the user returns. Activity pauses hidden effects.
  return (
    <>
      {detail}
      <Activity mode={open ? 'hidden' : 'visible'}>
        <ScrollView
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          ref={scroll}
          contentContainerStyle={styles.screen}
          refreshControl={refreshControl}
        >
          {!open && heading}
          {!open && content}
          {!open && controls}
          {rows.length > 0 && (
            <View style={{ gap: 10 }}>
              {rows.map(({ visit }) =>
                visit.id === open?.id ? null : (
                  <VisitCard
                    key={visit.id}
                    visit={visit}
                    past={tab === 'past'}
                    t={t}
                    locale={locale}
                    onOpen={setOpen}
                    onBook={props.onBook}
                  />
                ),
              )}
            </View>
          )}
          {!open && footer}
        </ScrollView>
      </Activity>
    </>
  );
});

function ProfileCard({
  api,
  email,
  onSessionEnded,
}: {
  api: ClientApi;
  email: string;
  onSessionEnded: () => void;
}) {
  const [name, setName] = useState('');
  useEffect(() => {
    let active = true;
    api
      .clientContact()
      .then((contact) => {
        if (active) setName(contact.name?.trim() || '');
      })
      .catch(() => {
        if (active && !api.signedIn) onSessionEnded();
      });
    return () => {
      active = false;
    };
  }, [api, email, onSessionEnded]);
  // Opened without internet: whose profile it is will be known with the connection.
  if (!name && !email) return null;
  const initials = (name || email)
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toLocaleUpperCase();
  return (
    <View style={styles.identity}>
      <View style={styles.avatar}>
        <Text adjustsFontSizeToFit numberOfLines={1} style={styles.initials}>
          {initials}
        </Text>
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        {name ? <Text style={styles.profileName}>{name}</Text> : null}
        <Text style={styles.subtitle}>{email}</Text>
      </View>
    </View>
  );
}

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
  const large = useLargeText();
  const lines = visitSummaryLines(summary, t.visits, locale);
  return (
    <View role="region" aria-label={t.visits.summaryTitle}>
      <Card>
        <Text role="heading" aria-level={2} style={[styles.service, large && wrapText]}>
          {t.visits.summaryTitle}
        </Text>
        <Text style={[styles.muted, large && styles.largeDetail]}>{lines.visits}</Text>
        {lines.spent ? (
          <Text style={[styles.muted, large && styles.largeDetail]}>{lines.spent}</Text>
        ) : null}
      </Card>
    </View>
  );
}

export const VisitCard = memo(function VisitCard({
  visit,
  past,
  t,
  locale,
  onOpen,
  onBook,
}: {
  visit: ClientAppointment;
  past: boolean;
  t: Dictionary;
  locale: Locale;
  onOpen: (visit: ClientAppointment) => void;
  onBook: (slug: string, name: string, preset: BookingPreset) => void;
}) {
  useTheme();
  const large = useLargeText();
  const statusId = useId();
  const status = visit.awaitingApproval
    ? t.visits.waiting
    : visit.status === 'confirmed'
      ? null
      : t.visits.status[visit.status];
  const again = past && visit.bookAgain;
  const staffName = visitStaffName(visit.staff.displayName, locale);
  const time = clockText(visit.time, locale, visit.timezone);
  const title = `${time} ${visit.service.name}, ${visit.salon.name}`;
  // Native screen readers can skip hints. Keep the date and staff in both button names.
  const day = formatDay(visit.date, locale, visit.timezone);
  const description = [day, staffName, status].filter(Boolean).join('. ');
  const nativeLabel = `${title}. ${description}`;
  const date = new Date(visit.date);
  const month = Number.isFinite(date.getTime()) ? shortMonth(date, locale, visit.timezone) : '';
  return (
    <View style={[styles.visit, large && { flexDirection: 'column', alignItems: 'stretch' }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={Platform.OS === 'web' ? title : nativeLabel}
        aria-describedby={status ? statusId : undefined}
        accessibilityHint={Platform.OS === 'web' ? `${description}. ${t.visit.open}` : t.visit.open}
        onPress={() => onOpen(visit)}
        style={({ pressed }) => [
          large ? styles.largeRow : [styles.row, { flex: 1 }],
          pressed && { opacity: 0.7 },
        ]}
      >
        <View style={large ? styles.largeDate : { alignItems: 'center', maxWidth: '30%' }}>
          <Text style={styles.time}>{month ? date.getUTCDate() : '—'}</Text>
          <Text style={[styles.name, large && wrapText]}>{month}</Text>
        </View>
        <View style={[{ gap: 3, alignItems: 'flex-start' }, !large && { flex: 1 }]}>
          <Text style={[styles.lineTitle, large && wrapText]}>
            {!past && time + ' · '}
            {visit.service.name}
          </Text>
          <Text style={[styles.lineDetail, large && wrapText]}>
            {staffName} · {visit.salon.name}
          </Text>
          {status && (
            <Text
              nativeID={statusId}
              style={[
                styles.badge,
                large && { borderRadius: 12, overflow: 'visible', ...wrapText },
                (visit.status === 'cancelled' || visit.status === 'no_show') && styles.badgeOff,
              ]}
            >
              {status}
            </Text>
          )}
        </View>
        {!again && (
          <Text aria-hidden style={large ? styles.largeArrow : styles.muted}>
            ›
          </Text>
        )}
      </Pressable>
      {again && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            Platform.OS === 'web' ? t.visits.repeat : `${t.visits.repeat}. ${nativeLabel}`
          }
          accessibilityHint={
            Platform.OS === 'web' ? visit.service.name + ', ' + staffName : undefined
          }
          style={[styles.repeat, !large && { maxWidth: '40%' }]}
          onPress={() =>
            onBook(again.slug, visit.salon.name, {
              serviceId: again.serviceId,
              staffId: again.staffId,
            })
          }
        >
          <Text style={[styles.repeatLabel, large && wrapText]}>{t.visits.repeat}</Text>
        </Pressable>
      )}
    </View>
  );
});

const styles = themedStyles(() => ({
  orderGroup: { ...wrapText, fontSize: 15, fontWeight: '600', color: colors.muted, paddingLeft: 2 },
  profileHeader: { gap: 16 },
  identity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: 18,
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
  },
  avatar: {
    minWidth: 56,
    minHeight: 56,
    maxWidth: '100%',
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  initials: { color: colors.onAccent, fontSize: 19, fontWeight: '800' },
  profileName: { fontSize: 18, fontWeight: '700', color: colors.ink },
  tiles: { flexDirection: 'row', gap: 10 },
  tile: {
    minWidth: 0,
    alignItems: 'flex-start',
    padding: 13,
    gap: 5,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  selectedTile: { borderColor: colors.ink },
  tileTitle: { fontSize: 15, fontWeight: '700', color: colors.ink, marginTop: 4, maxWidth: '100%' },
  subtitle: { fontSize: 13, color: colors.muted, maxWidth: '100%' },
  screen: { padding: 20, gap: 16 },
  stack: { gap: 16 },
  header: { gap: 4 },
  largeDetail: { ...wrapText, lineHeight: 26 },
  largeArrow: { position: 'absolute', right: 0, top: 4, color: colors.muted },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  tabs: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    backgroundColor: colors.soft,
    padding: 4,
    borderRadius: 14,
  },
  tab: {
    flexGrow: 1,
    maxWidth: '100%',
    paddingHorizontal: 4,
    minHeight: 44,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  tabActive: { backgroundColor: colors.segment },
  tabText: {
    maxWidth: '100%',
    color: colors.muted,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  tabTextActive: { color: colors.onSegment, fontWeight: '700' },
  salonChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  salonChip: {
    maxWidth: '100%',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  notified: { color: colors.success, fontSize: 14, lineHeight: 20, fontWeight: '600' },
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
  specialist: { alignItems: 'center', gap: 5, width: 82 },
  circle: {
    minWidth: 52,
    minHeight: 52,
    borderRadius: 40,
    backgroundColor: colors.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontSize: 13, color: colors.ink, textAlign: 'center', maxWidth: '100%' },
  visit: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    gap: 8,
  },
  largeRow: { gap: 6, minHeight: 44 },
  largeDate: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 44 },
  lineTitle: { fontSize: 15, fontWeight: '700', color: colors.ink, maxWidth: '100%' },
  lineDetail: { fontSize: 13, color: colors.muted, maxWidth: '100%' },
  repeat: {
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: colors.accent,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  repeatLabel: { textAlign: 'center', fontSize: 13, fontWeight: '700', color: colors.onAccent },
  time: { fontSize: 22, fontWeight: '700', color: colors.ink },
  service: { fontSize: 17, fontWeight: '600', color: colors.ink },
  salon: { fontSize: 15, fontWeight: '600', color: colors.ink, marginTop: 6 },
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
  badgeOff: { color: colors.danger, borderColor: colors.dangerBorder },
}));
