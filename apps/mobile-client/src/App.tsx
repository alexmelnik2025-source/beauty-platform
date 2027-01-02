import { withNetworkTimeout } from './withNetworkTimeout';
import { StatusBar } from 'expo-status-bar';
import { Activity, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Linking, Platform, ScrollView, Text, View } from 'react-native';
import {
  SafeAreaInsetsContext,
  SafeAreaProvider,
  SafeAreaView,
} from 'react-native-safe-area-context';
import {
  ApiError,
  ClientApi,
  setRequestLocale,
  type ClientAppointment,
  type ClientPerson,
  type ClientVoucherOrder,
  type Locale,
  type Specialty,
  type PublicLocation,
} from './api';
import type { BookingPreset } from './booking';
import { API_URL } from './config';
import { marketCardLink, parseDeepLink } from './deepLink';
import { errorText, isNetworkError } from './errors';
import { appLocale, DICTIONARIES, pickLocale } from './i18n';
import { useClientPush } from './push';
import { PushVisit } from './screens/PushVisit';
import { TabIcon } from './TabBarLens';
import { ClientTabPager } from './ClientTabPager';
import { TabBar, type ClientTab } from './TabBar';
import { BookingScreen } from './screens/BookingScreen';
import { CatalogScreen } from './screens/CatalogScreen';
import { DeleteAccountScreen } from './screens/DeleteAccountScreen';
import { OpenBooking } from './screens/OpenBooking';
import { SalonScreen } from './screens/SalonScreen';
import { SpecialistScreen } from './screens/SpecialistScreen';
import { ClientMarketContext, useClientMarket } from './clientMarket';
import type { BoughtAgain } from './buyAgain';
import { useAccountProducts } from './screens/market/useAccountProducts';
import { ShopScreen } from './screens/ShopScreen';
import { HomeScreen } from './screens/HomeScreen';
import { LanguageRow } from './LanguageRow';
import { SignInForm } from './screens/SignInScreen';
import { VisitsScreen } from './screens/VisitsScreen';
import { BuyVoucher } from './screens/voucher/BuyVoucher';
import { VoucherOrderScreen } from './screens/voucher/VoucherOrderScreen';
import type { WalletTab } from './screens/WalletTabs';
import type { VoucherSalon } from './voucherBuy';
import { ProfileCatalogContext } from './screens/ProfileEmpty';
import { rememberViewed, type RecentSalon } from './recent';
import { recentOwner } from './recentOwner';
import { HomeVisit } from './screens/home/HomeVisit';
import { useVisitMemory } from './useVisitMemory';
import { visitCopyStore } from './visitCopyStore';
import { attachVisitMemory, noConnection } from './visitMemory';
import { forgetFavoriteSpecialists } from './favoriteSpecialists';
import { offerSlot, type Offer, type OfferTime, type SearchSubject } from './offers';
import { rememberSearch } from './searchHistory';
import { recentSalonsStore, searchHistoryStore, tokenStore } from './storage';
import { Button, colors, ErrorText, LoadingCards, MarketRootContext } from './ui';
import type { ThemeName } from './palette';
import type { Place } from './location';
import { InvibConsents } from './screens/invib/InvibConsents';
import { WorkScreen } from './screens/invib/WorkScreen';
import { AppearanceScreen } from './screens/AppearanceScreen';
import { BrandContext, ThemeContext, themedStyles } from './theme';
import { chooseTheme, startTheme } from './themeChoice';

type Stage =
  | { kind: 'loading' }
  | { kind: 'failed'; error: unknown }
  | { kind: 'signIn' }
  /** `unchecked`: opened without internet from the phone's copy; the session is checked later. */
  | { kind: 'visits'; person: ClientPerson; unchecked?: true };

/** Screens opened over sign-in or "My visits". Back reveals the preceding screen. */
type Finder =
  | {
      kind: 'catalog';
      query?: string;
      specialty?: Specialty;
      openNow?: boolean;
      bestRated?: boolean;
      /** Opened from the notification of a search alert. */
      alertId?: string;
    }
  | { kind: 'pushVisit'; id: string }
  | { kind: 'deleteAccount' }
  | { kind: 'appearance' }
  | { kind: 'buyVoucher'; salon?: VoucherSalon }
  | { kind: 'voucherOrder'; order: ClientVoucherOrder }
  | { kind: 'shop'; cardId?: string }
  | { kind: 'salon'; slug: string; name: string; promoCode?: string }
  | { kind: 'work'; id: string; place: Place | null }
  /** N25: what specialists asked to show; `workId` — opened from that request's notification. */
  | { kind: 'invibConsents'; workId?: string }
  | { kind: 'specialist'; slug: string; who: string; name: string }
  | { kind: 'open'; slug: string; name: string; preset?: BookingPreset }
  | { kind: 'book'; salon: PublicLocation; preset?: BookingPreset };

/** A friend's code from the link that opened the specialist's page over the salon's. */
function friendsCode(path: Finder[]): { promoCode?: string } {
  const salon = path.at(-2);
  return salon?.kind === 'salon' && salon.promoCode ? { promoCode: salon.promoCode } : {};
}

/** Screens that show the signed-in client's own things. */
const isPrivate = (screen: Finder) =>
  screen.kind === 'pushVisit' ||
  screen.kind === 'invibConsents' ||
  screen.kind === 'voucherOrder' ||
  (screen.kind === 'buyVoucher' && !screen.salon);

const deviceLocale = pickLocale(Intl.DateTimeFormat().resolvedOptions().locale);

// Pre-render data-backed tabs without starting their effects until first opened.
// Subsequent swipes reuse the live list, its scroll position and any form draft.
function DataTab({
  active,
  label,
  children,
}: {
  active: boolean;
  label: string;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState(active);
  if (active && !opened) setOpened(true);
  return (
    <>
      {!opened && (
        <View style={{ padding: 20 }}>
          <LoadingCards label={label} />
        </View>
      )}
      <Activity mode={opened ? 'visible' : 'hidden'}>{children}</Activity>
    </>
  );
}

/** Every 5 seconds while the app is in use, when it is opened again and on the browser's event. */
function whileOffline(ask: () => void) {
  const retry = () => {
    if (AppState.currentState !== 'background') ask();
  };
  const timer = setInterval(retry, 5000);
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') ask();
  });
  if (Platform.OS === 'web') window.addEventListener('online', retry);
  return () => {
    clearInterval(timer);
    subscription.remove();
    if (Platform.OS === 'web') window.removeEventListener('online', retry);
  };
}

/**
 * Client app: sign-in with an emailed code → my visits in every salon; the catalogue of
 * salons and a salon's page, with or without signing in.
 */
export default function App() {
  // Bound session requests before ClientApi can store a late token, clear a newer
  // session on a stale 401, or wait indefinitely before clearing it on logout.
  const api = useMemo(
    () =>
      new ClientApi(API_URL, tokenStore, (url, init) => {
        const request = fetch(url, init);
        return /\/v1\/client\/(me|auth\/(verify|logout))$/.test(url)
          ? withNetworkTimeout(request)
          : request;
      }),
    [],
  );
  // The upcoming visits, kept on the phone for the times without internet.
  const memory = useMemo(() => attachVisitMemory(api, visitCopyStore), [api]);
  const { offline } = useVisitMemory(api);
  const [locale, setLocale] = useState<Locale>(deviceLocale);
  // The whole app is drawn again from here, and every open screen stays where it is.
  const [theme, setTheme] = useState(startTheme);
  const changeTheme = useCallback((next: ThemeName) => setTheme(chooseTheme(next)), []);
  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [finderPath, setFinderPath] = useState<Finder[]>([]);
  const finder = finderPath.at(-1);
  const catalog = finderPath.find((screen) => screen.kind === 'catalog');
  const [baseTab, setBaseTab] = useState<'home' | 'visits' | 'profile'>('home');
  // Each request opens the wallet afresh at that tab.
  const [wallet, setWallet] = useState<{ request: number; tab?: WalletTab }>({ request: 0 });
  const openWallet = useCallback((tab: WalletTab) => {
    setWallet(({ request }) => ({ request: request + 1, tab }));
    setBaseTab('profile');
    setFinderPath([]);
  }, []);
  const [visitsPage, setVisitsPage] = useState<{ key: number; offerEntryId?: string }>({ key: 0 });
  useClientPush(
    api,
    stage.kind === 'visits' ? stage.person.id : null,
    locale,
    (id) => {
      setBaseTab('visits');
      setFinderPath([{ kind: 'pushVisit', id }]);
    },
    (id) => {
      setVisitsPage(({ key }) => ({ key: key + 1, offerEntryId: id }));
      setBaseTab('visits');
      setFinderPath([]);
    },
    // The birthday gift: "Moje bonusy", where the salon's coupon is.
    () => openWallet('bonuses'),
    () => openWallet('vouchers'),
    (alertId) => setFinderPath([{ kind: 'catalog', alertId }]),
    (workId) => setFinderPath([{ kind: 'invibConsents', workId }]),
  );
  const resumeVisit = useRef<{ personId: string; id: string } | null>(null);
  const [visitsLogin, setVisitsLogin] = useState(false);
  const [marketRoot, setMarketRoot] = useState(false);
  const reopenMarket = useRef(false);
  const [marketKey, setMarketKey] = useState(0);
  const [boughtAgain, setBoughtAgain] = useState<BoughtAgain>();
  const [visitDetail, setVisitDetail] = useState(false);
  const selectedTab = finderPath[0]?.kind === 'shop' ? 'market' : baseTab;
  const back = useCallback(() => setFinderPath((path) => path.slice(0, -1)), []);
  const closeMarket = useCallback(() => {
    reopenMarket.current = true;
    back();
  }, [back]);
  const marketRoute = useMemo(
    () => ({ back: closeMarket, setMounted: setMarketRoot }),
    [closeMarket],
  );
  const selectTab = (next: ClientTab) => {
    if (next === selectedTab && !catalog && !visitsLogin) return;
    if (next !== 'profile') resumeVisit.current = null;
    setVisitsLogin(false);
    if (selectedTab === 'market' && !marketRoot) reopenMarket.current = true;
    if (next === 'market') {
      if (reopenMarket.current) {
        setMarketKey((k) => k + 1);
        reopenMarket.current = false;
      }
      setFinderPath([{ kind: 'shop' }]);
    } else {
      setBaseTab(next);
      setFinderPath([]);
    }
  };
  useEffect(() => {
    if (Platform.OS !== 'android' || finder?.kind === 'book' || finder?.kind === 'buyVoucher')
      return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (finder?.kind === 'shop') closeMarket();
      else if (finder?.kind === 'voucherOrder') openWallet('vouchers');
      else if (finder) back();
      else if (visitsLogin) {
        resumeVisit.current = null;
        setVisitsLogin(false);
      } else if (baseTab !== 'home') setBaseTab('home');
      else return false;
      return true;
    });
    return () => sub.remove();
  }, [back, baseTab, closeMarket, finder, openWallet, visitsLogin]);
  const openSalon = ({ slug, name }: { slug: string; name: string }) =>
    setFinderPath([...finderPath, { kind: 'salon', slug, name }]);
  const reloadVisits = (visit?: ClientAppointment) => {
    memory.changed(visit);
    setVisitsPage(({ key }) => ({ key: key + 1 }));
  };
  /** A time of the search: the booking opens at its summary, and "Wróć" brings the results. */
  const openOffer = (offer: Offer, time: OfferTime) =>
    setFinderPath([
      ...finderPath,
      {
        kind: 'open',
        slug: offer.salon.slug,
        name: offer.salon.name,
        preset: {
          serviceId: offer.service.id,
          staffId: offer.staffId,
          at: offerSlot(offer, time),
          holdForGuest: true,
        },
      },
    ]);
  const openWork = (id: string, place: Place | null) =>
    setFinderPath([...finderPath, { kind: 'work', id, place }]);
  const bookSpecialist = (offer: Offer) =>
    setFinderPath([
      ...finderPath,
      {
        kind: 'open',
        slug: offer.salon.slug,
        name: offer.salon.name,
        preset: { staffId: offer.staffId },
      },
    ]);

  // Grows when a salon is saved to or removed from "Favourites" on its page.
  const [favoritesVersion, setFavoritesVersion] = useState(0);
  const favoriteChanged = useCallback(() => setFavoritesVersion((v) => v + 1), []);
  const openSalonFromHome = useCallback(
    (slug: string, name: string) => setFinderPath([{ kind: 'salon', slug, name }]),
    [],
  );
  // Task 180b: "Czego szukasz?" on the start screen opens the catalogue with that search.
  const openCatalog = useCallback(
    (query?: string) => setFinderPath([{ kind: 'catalog', query }]),
    [],
  );
  // Task 370: "Otwarte teraz (n)" on the start screen — the catalogue with the filter on.
  const openCatalogOpenNow = useCallback(
    (query?: string) => setFinderPath([{ kind: 'catalog', openNow: true, query }]),
    [],
  );
  // Task 379: "★ Najlepiej oceniane" on the start screen — the best rated salons first.
  const openCatalogBestRated = useCallback(
    (query?: string) => setFinderPath([{ kind: 'catalog', bestRated: true, query }]),
    [],
  );
  const openVoucherOrder = useCallback(
    (order: ClientVoucherOrder) => setFinderPath([{ kind: 'voucherOrder', order }]),
    [],
  );
  /** The way back leads to the wallet, which stays mounted. */
  const openVisit = useCallback((id: string) => setFinderPath([{ kind: 'pushVisit', id }]), []);
  // "Buy again" in the history of orders: the Market opens on the basket.
  const repeatOrder = useCallback((again: BoughtAgain) => {
    setBoughtAgain(again);
    setFinderPath([{ kind: 'shop' }]);
  }, []);
  const buyVoucher = useCallback(() => setFinderPath([{ kind: 'buyVoucher' }]), []);
  const openBooking = useCallback(
    (slug: string, name: string, preset?: BookingPreset) =>
      setFinderPath([{ kind: 'open', slug, name, preset }]),
    [],
  );
  // Task 402: "Ostatnio oglądane" on the start screen — kept on this device only.
  const [recent, setRecent] = useState<RecentSalon[]>([]);
  useEffect(() => {
    void recentSalonsStore.get().then(setRecent);
  }, []);
  const [clearFailed, setClearFailed] = useState(false);
  const clearingRecent = useRef<Promise<void> | null>(null);
  const salonViewed = useCallback(async (salon: RecentSalon) => {
    // Apply later views to the list that survived the clear, even if it failed.
    if (clearingRecent.current) await clearingRecent.current;
    setRecent((list) => {
      const next = rememberViewed(list, salon);
      void recentSalonsStore.set(next);
      return next;
    });
  }, []);
  const clearRecent = useCallback(() => {
    if (clearingRecent.current) return;
    setClearFailed(false);
    clearingRecent.current = recentSalonsStore
      .clear()
      .then(() => setRecent([]))
      .catch(() => setClearFailed(true))
      .finally(() => {
        clearingRecent.current = null;
      });
  }, []);
  /** The salons a client looked at are not for the next person on this phone. */
  const forgetRecent = useCallback(() => {
    setClearFailed(false);
    setRecent((list) => {
      if (list.length) void recentSalonsStore.set([]);
      return [];
    });
  }, []);
  /** "Ostatnie wyszukiwania": kept on this phone only. */
  const [searches, setSearches] = useState<SearchSubject[]>([]);
  useEffect(() => {
    void searchHistoryStore.get().then((saved) => setSearches((now) => (now.length ? now : saved)));
  }, []);
  const searched = useCallback((subject: SearchSubject) => {
    setSearches((old) => {
      const next = rememberSearch(old, subject);
      void searchHistoryStore.set(next);
      return next;
    });
  }, []);
  const forgetSearches = useCallback(() => {
    setSearches([]);
    void searchHistoryStore.clear().catch(() => undefined);
  }, []);
  /** The searches, like the salons looked at, are not for the next person on this phone. */
  const forgetPerson = useCallback(() => {
    forgetRecent();
    forgetSearches();
    forgetFavoriteSpecialists(api);
  }, [forgetRecent, forgetSearches]);
  const openRecent = useCallback(
    (salon: RecentSalon) => openSalonFromHome(salon.slug, salon.name),
    [openSalonFromHome],
  );
  const t = DICTIONARIES[locale];

  useEffect(() => {
    if (typeof document !== 'undefined') document.documentElement.lang = locale;
  }, [locale]);
  // Task Q2: a link opens the app at a salon — "Install the app" on the salon's booking page,
  // the Android intent link, a QR code or a shared link — with the booking started at the
  // same service and specialist when the link names them.
  const openLink = useCallback((url: string | null | undefined) => {
    const cardId = marketCardLink(url);
    if (cardId) {
      resumeVisit.current = null;
      setMarketKey((k) => k + 1);
      setFinderPath([{ kind: 'shop', cardId }]);
      return true;
    }
    const link = parseDeepLink(url);
    if (!link) return false;
    resumeVisit.current = null;
    setFinderPath(
      link.preset
        ? [{ kind: 'open', slug: link.slug, name: '', preset: link.preset }]
        : [
            { kind: 'catalog' },
            { kind: 'salon', slug: link.slug, name: '', promoCode: link.promoCode },
            ...(link.specialist
              ? [{ kind: 'specialist' as const, slug: link.slug, who: link.specialist, name: '' }]
              : []),
          ],
    );
    return true;
  }, []);
  useEffect(() => {
    let acceptInitial = true;
    void Linking.getInitialURL()
      .then((url) => {
        if (acceptInitial) openLink(url);
      })
      .catch(() => undefined);
    const subscription = Linking.addEventListener('url', ({ url }) => {
      if (openLink(url)) acceptInitial = false;
    });
    return () => {
      acceptInitial = false;
      subscription.remove();
    };
  }, [openLink]);

  const lastPersonId = useRef<string | undefined>(undefined);
  // The app was opened without internet: whose copy it shows is known, the session is not checked.
  const unchecked = useRef(false);
  const signedIn = useCallback(
    (person: ClientPerson) => {
      unchecked.current = false;
      void memory.own(person);
      // The previous session ended on its own, and somebody else signed in.
      if (lastPersonId.current && lastPersonId.current !== person.id) forgetPerson();
      lastPersonId.current = person.id;
      // Or that happened while the app was closed.
      void recentOwner.claim(person.id).then((foreign) => {
        if (foreign) forgetPerson();
      });
      // The language the client chose last time (it is also the language of the salons' emails).
      setLocale(appLocale(person.locale));
      setWallet({ request: 0 });
      setVisitsLogin(false);
      const pending = resumeVisit.current;
      resumeVisit.current = null;
      if (pending && pending.personId === person.id) {
        setBaseTab('visits');
        setFinderPath([{ kind: 'pushVisit', id: pending.id }]);
      }
      setStage({ kind: 'visits', person });
    },
    [forgetPerson, memory],
  );

  const restoring = useRef(false);
  const storageFailed = useRef(false);
  const sessionVersion = useRef(0);
  const start = useCallback(
    async (automatic = false) => {
      if (restoring.current) return;
      restoring.current = true;
      const version = sessionVersion.current;
      if (!automatic)
        setStage((current) => (current.kind === 'loading' ? current : { kind: 'loading' }));
      try {
        void memory.load();
        const person = await withNetworkTimeout(api.restore());
        if (version !== sessionVersion.current) return;
        if (
          person &&
          typeof person === 'object' &&
          !Array.isArray(person) &&
          Object.keys(person).length
        ) {
          const wasOffline = unchecked.current;
          signedIn(person);
          if (wasOffline) void memory.read().catch(() => undefined);
        } else if (person != null || api.signedIn) {
          // A saved token survived, but the profile response body could not be read.
          setStage({ kind: 'failed', error: new TypeError('Incomplete profile response') });
        } else {
          unchecked.current = false;
          void memory.forget();
          setStage({ kind: 'signIn' });
        }
      } catch (error) {
        if (version !== sessionVersion.current) return;
        // Already showing the copy: keep it until the server says something about the session.
        if (unchecked.current && isNetworkError(error)) return;
        if (api.signedIn && noConnection(error)) {
          const owner = await memory.openOffline();
          if (version !== sessionVersion.current) return;
          if (owner) {
            unchecked.current = true;
            setLocale(appLocale(owner.locale));
            setRequestLocale(appLocale(owner.locale));
            setStage({
              kind: 'visits',
              unchecked: true,
              person: { ...owner, email: '', receiveVisitSummary: false, birthday: null },
            });
            return;
          }
        }
        unchecked.current = false;
        memory.failed(error);
        // The phone's storage may be locked for a moment. If it stays unreadable, sign in again.
        const unreadable = !(error instanceof ApiError || isNetworkError(error));
        setStage(
          unreadable && storageFailed.current ? { kind: 'signIn' } : { kind: 'failed', error },
        );
        storageFailed.current = unreadable;
      } finally {
        restoring.current = false;
      }
    },
    [api, memory, signedIn],
  );

  useEffect(() => {
    void start();
  }, [start]);

  // Native platforms have no browser online event. Retry while the app is in use.
  useEffect(() => {
    if (stage.kind !== 'failed' || !isNetworkError(stage.error)) return;
    return whileOffline(() => void start(true));
  }, [stage, start]);

  const signedOut = useCallback(() => {
    resumeVisit.current = null;
    lastPersonId.current = undefined;
    void recentOwner.release();
    void memory.forget();
    forgetPerson();
    setVisitsPage({ key: 0 });
    setFinderPath((path) => path.filter((screen) => !isPrivate(screen)));
    setStage({ kind: 'signIn' });
  }, [forgetPerson, memory]);
  const accountDeleted = useCallback(() => {
    sessionVersion.current++;
    signedOut();
  }, [signedOut]);
  const openAppearance = useCallback(() => setFinderPath([{ kind: 'appearance' }]), []);
  const openInvibConsents = useCallback(() => setFinderPath([{ kind: 'invibConsents' }]), []);
  const openDeleteAccount = useCallback(() => setFinderPath([{ kind: 'deleteAccount' }]), []);

  const signingOut = useRef<Promise<void> | null>(null);
  const signOut = useCallback(() => {
    if (signingOut.current) return signingOut.current;
    sessionVersion.current++;
    signingOut.current = api
      .signOut()
      .then(signedOut)
      .finally(() => {
        signingOut.current = null;
      });
    return signingOut.current;
  }, [api, signedOut]);

  const personId = stage.kind === 'visits' ? stage.person.id : undefined;
  const pushId = finder?.kind === 'pushVisit' ? finder.id : undefined;
  const sessionEnded = useCallback(() => {
    if (api.signedIn) return;
    if (personId && pushId) {
      resumeVisit.current = { personId, id: pushId };
      setVisitsLogin(true);
    }
    void memory.forget();
    setVisitsPage({ key: 0 });
    setFinderPath((path) => path.filter((screen) => !isPrivate(screen)));
    setStage({ kind: 'signIn' });
  }, [api, memory, personId, pushId]);

  // The tabs stay mounted in the background, including any private visit details.
  useEffect(() => {
    if (stage.kind !== 'visits') return;
    let background = AppState.currentState === 'background';
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') background = true;
      if (state !== 'active' || !background) return;
      background = false;
      void api.me().catch(() => {
        // ClientApi clears only the rejected session. Keep it on network failures.
        if (!api.signedIn) sessionEnded();
      });
      if (memory.isStale()) void memory.read().catch(() => undefined);
    });
    return () => subscription.remove();
  }, [api, memory, stage.kind, sessionEnded]);

  // Without internet the saved visits are shown. Ask again until the server answers.
  useEffect(() => {
    if (stage.kind !== 'visits' || !(offline || stage.unchecked)) return;
    // A read got through first: the session can be checked at once.
    if (!offline) void start(true);
    return whileOffline(() => {
      if (unchecked.current) void start(true);
      else void memory.read().catch(() => !api.signedIn && sessionEnded());
    });
  }, [api, memory, offline, stage, start, sessionEnded]);

  const accountProducts = useAccountProducts(api, personId, sessionEnded);
  const market = useClientMarket(
    api,
    selectedTab === 'market' || (selectedTab === 'profile' && stage.kind === 'visits'),
    sessionEnded,
  );

  const changeLocale = useCallback(
    (next: Locale) => {
      setLocale(next);
      if (api.signedIn) return api.setLocale(next).then(() => undefined);
    },
    [api],
  );

  function accountScreen(section: 'visits' | 'profile') {
    if (stage.kind !== 'visits') return null;
    return (
      <VisitsScreen
        key={section === 'profile' ? `${visitsPage.key}-${wallet.request}` : visitsPage.key}
        initialWallet={section === 'profile' ? wallet.tab : undefined}
        onVoucherOrder={openVoucherOrder}
        onOpenVisit={openVisit}
        onBuyVoucher={buyVoucher}
        onBuyAgain={repeatOrder}
        offerEntryId={section === 'visits' ? visitsPage.offerEntryId : undefined}
        section={section}
        onDetailChange={section === 'visits' ? setVisitDetail : undefined}
        api={api}
        t={t}
        locale={locale}
        person={stage.person}
        onLocale={changeLocale}
        onSignOut={signOut}
        onAppearance={openAppearance}
        onInvibConsents={openInvibConsents}
        onDeleteAccount={openDeleteAccount}
        onSessionEnded={sessionEnded}
        onBook={openBooking}
        onOpenSalon={openSalonFromHome}
        favoritesVersion={favoritesVersion}
        visible={!finder && selectedTab === section}
      />
    );
  }

  const content = (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root}>
        <StatusBar style={colors.dark ? 'light' : 'dark'} />
        <View style={styles.content}>
          <View
            style={
              !finder ||
              finder.kind === 'shop' ||
              (finder.kind === 'book' && (stage.kind === 'loading' || stage.kind === 'failed'))
                ? styles.fill
                : styles.hidden
            }
          >
            {stage.kind === 'loading' ? (
              <View style={{ padding: 20 }}>
                <LoadingCards label={t.loading} />
              </View>
            ) : stage.kind === 'failed' ? (
              <View style={{ padding: 24, gap: 16 }}>
                <ErrorText>{errorText(stage.error, t)}</ErrorText>
                <Button label={t.retry} onPress={() => void start()} />
              </View>
            ) : (
              <ClientTabPager
                selected={visitsLogin && selectedTab === 'visits' ? 'profile' : selectedTab}
                onSelect={selectTab}
                labels={{
                  ...t.navigation,
                  visits: t.appTitle,
                  profile: visitsLogin ? t.appTitle : t.visits.profile,
                }}
                swipeEnabled={
                  !visitsLogin &&
                  !(selectedTab === 'visits' && visitDetail) &&
                  (!finder || (finder.kind === 'shop' && marketRoot))
                }
              >
                {{
                  home: (
                    <HomeScreen
                      active
                      visible={!finder && baseTab === 'home'}
                      api={api}
                      locale={locale}
                      t={t}
                      recent={recent}
                      onOpen={openRecent}
                      onSearch={(specialty, query) =>
                        setFinderPath([{ kind: 'catalog', specialty, query }])
                      }
                      onOpenNow={openCatalogOpenNow}
                      onBestRated={openCatalogBestRated}
                      onClear={clearRecent}
                      clearFailed={clearFailed}
                      visit={
                        stage.kind === 'visits' ? (
                          <HomeVisit
                            api={api}
                            t={t}
                            locale={locale}
                            visible={!finder && baseTab === 'home'}
                            onOpen={(id) => setFinderPath([{ kind: 'pushVisit', id }])}
                            onBook={openBooking}
                            onSessionEnded={sessionEnded}
                          />
                        ) : undefined
                      }
                    />
                  ),
                  market: (
                    <DataTab active={selectedTab === 'market'} label={t.navigation.market}>
                      <MarketRootContext.Provider value={marketRoute}>
                        <ShopScreen
                          api={api}
                          t={t}
                          locale={locale}
                          routeKey={marketKey}
                          again={boughtAgain}
                          onAgainTaken={() => setBoughtAgain(undefined)}
                          accountProducts={accountProducts}
                          active={selectedTab === 'market'}
                          initialCardId={finder?.kind === 'shop' ? finder.cardId : undefined}
                          onBack={closeMarket}
                          signedIn={stage.kind === 'visits'}
                          personId={stage.kind === 'visits' ? stage.person.id : undefined}
                          onSignedIn={signedIn}
                          onSessionEnded={sessionEnded}
                          onOpenSalon={openSalon}
                          onBookWith={(s, productId) =>
                            setFinderPath([
                              ...finderPath,
                              {
                                kind: 'open',
                                slug: s.slug,
                                name: s.name,
                                preset: { productIds: [productId] },
                              },
                            ])
                          }
                        />
                      </MarketRootContext.Provider>
                    </DataTab>
                  ),
                  visits:
                    stage.kind === 'visits' ? (
                      accountScreen('visits')
                    ) : (
                      <View style={styles.guest}>
                        <TabIcon id="visits" color={colors.ink} />
                        <Text role="heading" style={styles.title}>
                          {t.discovery.emptyVisits}
                        </Text>
                        <Button
                          label={t.signIn.confirm}
                          onPress={() => {
                            setVisitsLogin(true);
                          }}
                        />
                        <Button
                          kind="secondary"
                          label={t.catalog.title}
                          onPress={() => openCatalog()}
                        />
                      </View>
                    ),
                  profile:
                    stage.kind === 'visits' ? (
                      <DataTab active={selectedTab === 'profile'} label={t.visits.profile}>
                        <ProfileCatalogContext.Provider value={openCatalog}>
                          {accountScreen('profile')}
                        </ProfileCatalogContext.Provider>
                      </DataTab>
                    ) : (
                      <ScrollView
                        contentContainerStyle={styles.guest}
                        keyboardShouldPersistTaps="handled"
                      >
                        <SignInForm
                          api={api}
                          t={{ ...t, signIn: { ...t.signIn, title: t.discovery.emailCode } }}
                          locale={locale}
                          onSignedIn={signedIn}
                        />
                        <LanguageRow label={t.language} locale={locale} onLocale={changeLocale} />
                      </ScrollView>
                    ),
                }}
              </ClientTabPager>
            )}
          </View>
          {catalog ? (
            <View style={finder === catalog ? styles.fill : styles.hidden}>
              <CatalogScreen
                key={catalog.alertId}
                alertId={catalog.alertId}
                signedIn={stage.kind === 'visits'}
                history={searches}
                onSearched={searched}
                onClearHistory={forgetSearches}
                onFavoriteChanged={favoriteChanged}
                onTime={openOffer}
                onBook={bookSpecialist}
                onWork={openWork}
                api={api}
                t={t}
                locale={locale}
                onLocale={changeLocale}
                initialQuery={catalog.query}
                initialSpecialty={catalog.specialty}
                initialOpenNow={catalog.openNow}
                initialBestRated={catalog.bestRated}
                onOpen={openSalon}
                onBack={back}
              />
            </View>
          ) : null}
          {finder?.kind === 'pushVisit' && stage.kind === 'visits' && (
            <PushVisit
              key={finder.id}
              id={finder.id}
              api={api}
              t={t}
              locale={locale}
              onBack={back}
              onBook={openBooking}
              onSessionEnded={sessionEnded}
              onChanged={reloadVisits}
              onBuyAgain={repeatOrder}
            />
          )}
          {finder?.kind === 'invibConsents' && stage.kind === 'visits' ? (
            <InvibConsents
              key={finder.workId ?? ''}
              api={api}
              t={t}
              locale={locale}
              workId={finder.workId}
              onBack={back}
              onSessionEnded={sessionEnded}
            />
          ) : null}
          {finder?.kind === 'appearance' ? (
            <AppearanceScreen t={t} locale={locale} onTheme={changeTheme} onBack={back} />
          ) : null}
          {/* Stays after the account is gone: it says what was cancelled. */}
          {finder?.kind === 'deleteAccount' ? (
            <DeleteAccountScreen
              api={api}
              t={t}
              locale={locale}
              onBack={back}
              onDeleted={accountDeleted}
              onSessionEnded={sessionEnded}
            />
          ) : null}
          {finder?.kind === 'buyVoucher' ? (
            <BuyVoucher
              api={api}
              t={t}
              locale={locale}
              salon={finder.salon}
              signedIn={stage.kind === 'visits'}
              onSignedIn={signedIn}
              onSessionEnded={sessionEnded}
              onBack={back}
              onOrdered={openVoucherOrder}
            />
          ) : null}
          {finder?.kind === 'voucherOrder' && stage.kind === 'visits' ? (
            <VoucherOrderScreen
              key={finder.order.id}
              api={api}
              t={t}
              locale={locale}
              order={finder.order}
              onBack={() => openWallet('vouchers')}
              onSessionEnded={sessionEnded}
            />
          ) : null}
          {finder?.kind === 'open' ? (
            <OpenBooking
              key={finder.slug}
              api={api}
              t={t}
              slug={finder.slug}
              name={finder.name}
              onBack={back}
              onLoaded={(salon) =>
                setFinderPath((path) =>
                  path.at(-1) === finder
                    ? [...path.slice(0, -1), { kind: 'book', salon, preset: finder.preset }]
                    : path,
                )
              }
            />
          ) : null}
          {finder?.kind === 'book' && (stage.kind === 'signIn' || stage.kind === 'visits') ? (
            <BrandContext.Provider value={finder.salon.brandColor ?? null}>
              <BookingScreen
                key={finder.salon.slug}
                api={api}
                t={t}
                locale={locale}
                salon={finder.salon}
                person={stage.kind === 'visits' ? stage.person : undefined}
                onSignedIn={signedIn}
                onSessionEnded={sessionEnded}
                preset={finder.preset}
                onBack={back}
                onChanged={() => reloadVisits()}
                onFinished={() => {
                  setFinderPath([]);
                  setBaseTab('visits');
                  reloadVisits();
                }}
              />
            </BrandContext.Provider>
          ) : null}
          {finder?.kind === 'work' ? (
            <WorkScreen
              key={finder.id}
              api={api}
              t={t}
              locale={locale}
              id={finder.id}
              place={finder.place}
              onBack={back}
              onWork={(id) => openWork(id, finder.place)}
              onSalon={openSalon}
              onBook={({ slug, name }, preset) =>
                setFinderPath([...finderPath, { kind: 'open', slug, name, preset }])
              }
            />
          ) : null}
          {finder?.kind === 'specialist' ? (
            <SpecialistScreen
              key={`${finder.slug}/${finder.who}`}
              api={api}
              t={t}
              locale={locale}
              slug={finder.slug}
              who={finder.who}
              name={finder.name}
              signedIn={stage.kind === 'visits'}
              onBack={back}
              onBook={(slug, name, preset) =>
                setFinderPath([
                  ...finderPath,
                  { kind: 'open', slug, name, preset: { ...preset, ...friendsCode(finderPath) } },
                ])
              }
              onOpenSalon={(slug, name) =>
                setFinderPath([
                  ...finderPath.slice(0, -2),
                  { kind: 'salon', slug, name, ...friendsCode(finderPath) },
                ])
              }
            />
          ) : null}
          {finder?.kind === 'salon' ? (
            <SalonScreen
              key={finder.slug}
              api={api}
              t={t}
              locale={locale}
              slug={finder.slug}
              name={finder.name}
              onBack={back}
              onBook={(salon, preset) =>
                setFinderPath([
                  ...finderPath,
                  {
                    kind: 'book',
                    salon,
                    preset: finder.promoCode ? { ...preset, promoCode: finder.promoCode } : preset,
                  },
                ])
              }
              signedIn={stage.kind === 'visits'}
              onFavoriteChanged={favoriteChanged}
              onBonuses={() => openWallet('bonuses')}
              onBuyVoucher={(salon) =>
                setFinderPath([...finderPath, { kind: 'buyVoucher', salon }])
              }
              onViewed={salonViewed}
              onOpenSpecialist={(who, name) =>
                setFinderPath([...finderPath, { kind: 'specialist', slug: finder.slug, who, name }])
              }
              onOpenSalon={(s) =>
                setFinderPath([
                  ...finderPath.slice(0, -1),
                  {
                    kind: 'salon',
                    slug: s.slug,
                    name: s.name,
                  },
                ])
              }
            />
          ) : null}
          {(!finder || finder.kind === 'catalog' || finder.kind === 'shop') &&
            (stage.kind === 'signIn' || stage.kind === 'visits') && (
              <SafeAreaInsetsContext.Consumer>
                {(insets) => (
                  <TabBar
                    t={t}
                    selected={selectedTab}
                    onSelect={selectTab}
                    bottomInset={insets?.bottom ?? 0}
                  />
                )}
              </SafeAreaInsetsContext.Consumer>
            )}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
  return (
    <ThemeContext.Provider value={theme}>
      <ClientMarketContext.Provider value={market}>{content}</ClientMarketContext.Provider>
    </ThemeContext.Provider>
  );
}

const styles = themedStyles(() => ({
  root: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center' },
  fill: { flex: 1 },
  guest: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 16 },
  title: { fontSize: 22, fontWeight: '700', color: colors.ink },
  hidden: { display: 'none' },
}));
