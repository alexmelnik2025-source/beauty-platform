import { useLargeText } from './useLargeText';
import { withNetworkTimeout } from '../withNetworkTimeout';
import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  BackHandler,
  Platform,
  FlatList,
  ScrollView,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { languageChip, SPOKEN_ORDER } from '../staffLanguageCodes';
import type {
  ClientApi,
  DirectorySalon,
  PublicSalonDirectory,
  Locale,
  Specialty,
  SpokenLanguage,
} from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { catalogFilters } from '../locales/catalogFilters';
import { filterLabel as catalogCount } from './clientAccessibility';
import { LanguageRow } from '../LanguageRow';
import { SalonMap } from '../SalonMap';
import { catalogLanguagesStore } from '../storage';
import { distanceText } from '../format';
import { clientLocation } from '../clientLocation';
import type { Place } from '../location';
import { addressText, catalogSearch, salonPriceText } from '../salon';
import { OpenNow, SalonRating } from '../OpenNow';
import { Button, Card, Chip, colors, ErrorText, Heading, LoadingCards, Pressable } from '../ui';
import { themedStyles, useTheme } from '../theme';
import { useFavoriteSpecialists } from '../favoriteSpecialists';
import { searchWords } from '../locales/searchWords';
import {
  applyAlternative,
  countConditions,
  foundText,
  hasPlace,
  hasTime,
  NO_CONDITIONS,
  offerKey,
  offerQuery,
  searchOfAlert,
  type Alternative,
  type Conditions,
  type Offer,
  type OfferQuery,
  type OfferSort,
  type OfferTime,
  type Reading,
  type SearchAlert,
  type SearchSubject,
  type SearchView,
  type Suggestions,
} from '../offers';
import { todayIn } from '../api';
import { deviceTimeZone, isUsTimeZone } from '../us';
import { favoriteFailure } from './FavoritesView';
import { ConditionChips, ConditionSheet, type Section } from './search/Conditions';
import { NobodyFits, SearchAlertCard } from './search/NobodyFits';
import { OfferCard, SpecialistCard } from './search/OfferCard';
import { OfferMap, type PinValue } from './search/OfferMap';
import { SalonResult } from './search/SalonResult';
import { SearchPanel } from './search/SearchPanel';
import { useOffers } from './search/useOffers';

const EMPTY_LANGUAGES: SpokenLanguage[] = [];
/** One list shows whatever was looked for: salons, or specialists with a service. */
type Row = { salon: DirectorySalon } | { offer: Offer };
const rowKey = (row: Row) => ('salon' in row ? row.salon.slug : offerKey(row.offer));
/** The ways to look at the results; another one is added here and drawn below. */
const VIEWS: readonly SearchView[] = ['list', 'map'];
const OFFERS_PAGE = 20;
const SPOKEN: readonly SpokenLanguage[] = SPOKEN_ORDER;
const KINDS: Specialty[] = [
  'barber',
  'hairdresser',
  'nails',
  'cosmetologist',
  'brows_lashes',
  'makeup',
  'massage',
];
/** Task 160: the map shows up to this many salons at once (the list still pages). */
const MAP_PAGE = 50;
/** The hints ask the server once the client stops typing for this long. */
const TYPING_MS = 350;

/** Obsolete hints are hidden at once and the latest edits are sent together. */
export function createSearchDelay(commit: (value: string) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => clearTimeout(timer);
  return {
    cancel,
    schedule(value: string) {
      cancel();
      timer = setTimeout(() => commit(value), TYPING_MS);
    },
  };
}

export function useCatalogQuery(initial: string) {
  const draft = useRef(initial);
  const [search, setSearch] = useState(initial.trim());
  const [typing, setTyping] = useState(false);
  const commit = useCallback((value: string) => {
    setSearch(value);
    setTyping(false);
  }, []);
  const [delay] = useState(() => createSearchDelay(commit));
  useEffect(() => delay.cancel, [delay]);
  const submit = () => {
    delay.cancel();
    commit(draft.current.trim());
  };
  const edit = (value: string) => {
    draft.current = value;
    const next = value.trim();
    if (!next || next === search) submit();
    else {
      setTyping(true);
      delay.schedule(next);
    }
  };
  return { draft, search, typing, edit, submit };
}

export function availableOptions<T extends string>(
  options: T[],
  counts: Partial<Record<T, number>>,
) {
  return options.filter((option) => (counts[option] ?? 0) > 0);
}

export { catalogCount };

export function catalogEmptyMessage(search: string, openNow: boolean, languages: SpokenLanguage[]) {
  if (search) return 'noMatch';
  if (openNow) return 'openNowEmpty';
  return languages.length ? 'empty' : 'noMatch';
}

// A filter can lose its last page between reads (for example, when salons close).
export function catalogPageAction(page: number, pageCount: number) {
  if (page === 1 || pageCount === 0) return 'replace';
  return page > pageCount ? 'restart' : 'append';
}

// A salon may move across a page boundary between reads. Keep its original position.
export function mergeSalons(previous: DirectorySalon[], incoming: DirectorySalon[]) {
  const salons = new Map(previous.map((salon) => [salon.slug, salon]));
  for (const salon of incoming) salons.set(salon.slug, salon);
  return Array.from(salons.values());
}

type CatalogResult = { data: PublicSalonDirectory } | { error: unknown };

type CatalogRequest = { current: AbortController | null; page?: number };

export function validateCatalogPage(data: PublicSalonDirectory) {
  // Reject incomplete pages before merging rows or replacing the current filters.
  if (
    !Array.isArray(data?.items) ||
    data.items.some(
      (salon) =>
        !salon?.slug || !Array.isArray(salon.languages) || !Array.isArray(salon.todayHours),
    ) ||
    !data.languageCounts ||
    !data.specialtyCounts ||
    !Number.isInteger(data.total) ||
    !Number.isInteger(data.page) ||
    !Number.isInteger(data.pageCount)
  ) {
    throw new TypeError('Incomplete salon directory page');
  }
  return data;
}

export async function readCatalogPage(
  request: CatalogRequest,
  read: (signal: AbortSignal) => Promise<PublicSalonDirectory>,
  commit: (result: CatalogResult) => void,
  page?: number,
) {
  // A changed query aborts the controller in effect cleanup. Ignore double taps within it.
  if (
    page !== undefined &&
    request.page === page &&
    request.current &&
    !request.current.signal.aborted
  )
    return;
  request.page = page;
  request.current?.abort();
  const controller = new AbortController();
  request.current = controller;
  let data: PublicSalonDirectory;
  try {
    data = await withNetworkTimeout(read(controller.signal));
  } catch (error) {
    if (controller.signal.aborted) return;
    controller.abort();
    commit({ error });
    return;
  }
  if (!controller.signal.aborted) {
    request.page = undefined;
    commit({ data });
  }
}

/**
 * The catalogue: salons open for online booking, filtered by the language the client wants to
 * be served in (salon or one of its specialists speaks it), and above it the search. Words or a
 * hint turn the list into specialists who do that service, with their own price and free times
 * (owner 02.01.2027); a salon, a street or a city still gives salons. An emptied field brings
 * the whole catalogue back.
 */
export function CatalogScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onLocale: (locale: Locale) => void;
  onOpen: (salon: { slug: string; name: string }) => void;
  /** Back to sign-in or "My visits", where the catalogue was opened from. */
  onBack: () => void;
  signedIn: boolean;
  /** A time of a result: only the summary of the booking is left. */
  onTime: (offer: Offer, time: OfferTime) => void;
  /** "Umów się" with a specialist who was looked for by name. */
  onBook: (offer: Offer) => void;
  /** "Ostatnie wyszukiwania": on this phone only. */
  history: SearchSubject[];
  onSearched: (subject: SearchSubject) => void;
  onClearHistory: () => void;
  onFavoriteChanged?: () => void;
  /** Task 180b: what the client typed on the start screen. */
  initialQuery?: string;
  initialSpecialty?: Specialty;
  /** Task 370: opened from "Otwarte teraz (n)" on the start screen — the filter is on. */
  initialOpenNow?: boolean;
  /** Task 379: opened from "★ Najlepiej oceniane" on the start screen. */
  initialBestRated?: boolean;
  /** Opened from "somebody is free": the search that had found nobody. */
  alertId?: string;
}) {
  const { api, t, locale } = props;
  const words = searchWords[locale];
  const large = useLargeText();
  // Task 192: several languages at once (any of them), remembered on the device; null until read.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [languages, setLanguages] = useState<SpokenLanguage[] | null>(null);
  const [view, setView] = useState<SearchView>('list');
  const [specialty, setSpecialty] = useState<Specialty | null>(props.initialSpecialty ?? null);
  const [languageCounts, setLanguageCounts] = useState<Partial<Record<SpokenLanguage, number>>>({});
  const [specialtyCounts, setSpecialtyCounts] = useState<Partial<Record<Specialty, number>>>({});
  // Task 365: "Otwarte teraz" - only salons open right now, with their number on the chip.
  const [openNow, setOpenNow] = useState(props.initialOpenNow === true);
  const [openNowCount, setOpenNowCount] = useState(0);
  // Task 378: "Najlepiej oceniane" - the salons with the best stars first.
  const [bestRated, setBestRated] = useState(props.initialBestRated === true);
  const [items, setItems] = useState<DirectorySalon[]>([]);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [total, setTotal] = useState(0);
  // The words in the field, and after a short pause the words the hints are for.
  const { search: hintsFor, typing, edit, submit } = useCatalogQuery(props.initialQuery ?? '');
  const [text, setText] = useState(props.initialQuery ?? '');
  const [city, setCity] = useState((props.initialQuery ?? '').trim());
  const [subject, setSubject] = useState<SearchSubject | null>(null);
  const [conditions, setConditions] = useState<Conditions>(NO_CONDITIONS);
  const [pinValue, setPinValue] = useState<PinValue>('soonest');
  const [focused, setFocused] = useState(false);
  const [section, setSection] = useState<Section | null>(null);
  const [hints, setHints] = useState<{ for: string; found: Suggestions } | null>(null);
  const [near, setNear] = useState<Place | null>(null);
  /** Known without asking when the client has already allowed it; never leaves this screen. */
  const [place, setPlace] = useState<Place | null>(null);
  const locationAttempt = useRef(0);
  const searchField = useRef<ComponentRef<typeof TextInput>>(null);
  const list = useRef<ComponentRef<typeof FlatList<Row>>>(null);
  const locationMessageId = useId();
  const [locationState, setLocationState] = useState<'idle' | 'locating' | 'failed'>('idle');
  const locating = locationState === 'locating';
  const locationFailed = locationState === 'failed';
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [heartError, setHeartError] = useState('');
  const failedPage = useRef(1);
  const [request] = useState<CatalogRequest>(() => ({ current: null }));
  const covered = useRef(false);
  const [mapVisible, setMapVisible] = useState(true);
  const [mapHeld, setMapHeld] = useState(false);
  const pending = useRef<{ nextPage: number; refresh: boolean } | null>(null);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    let active = true;
    void catalogLanguagesStore.get().then((saved) => {
      if (active) setLanguages(SPOKEN.filter((l) => saved.includes(l)));
    });
    void clientLocation(false).then((found) => {
      if (active && found) setPlace((known) => known ?? found);
    });
    return () => {
      active = false;
    };
  }, []);
  const chosen = languages ?? EMPTY_LANGUAGES;
  const choose = (next: SpokenLanguage[]) => {
    leaveLocationLookup();
    if (!next.length && languages?.length === 0) return;
    setLanguages(next);
    void catalogLanguagesStore.set(next);
  };
  const toggle = (l: SpokenLanguage) =>
    choose(chosen.includes(l) ? chosen.filter((x) => x !== l) : [...chosen, l]);

  // Money and distances follow the salons that are seen; before any, the phone.
  const [local, setLocal] = useState(() => {
    const timeZone = deviceTimeZone();
    return { timeZone, currency: isUsTimeZone(timeZone) ? 'USD' : 'PLN' };
  });
  const today = todayIn(local.timeZone);
  const reading = useMemo<Reading>(
    () => ({ words, locale, timeZone: local.timeZone, today }),
    [words, locale, local.timeZone, today],
  );
  // A day that has passed while the app stayed open means today.
  const current = useMemo(
    () =>
      conditions.date && conditions.date < today ? { ...conditions, date: today } : conditions,
    [conditions, today],
  );
  const query = useMemo(
    () =>
      subject && languages
        ? offerQuery(
            subject,
            current,
            { languages, specialty, place, currency: local.currency },
            { perSalon: 2, pageSize: OFFERS_PAGE },
          )
        : null,
    [subject, current, languages, specialty, place, local.currency],
  );
  const listOffers = useOffers(api, locale, query, view === 'map');
  // The map shows one specialist of a salon and more salons at once.
  const mapQuery = useMemo<OfferQuery | null>(() => {
    if (!query) return null;
    const { currency = local.currency, ...rest } = query;
    return {
      ...rest,
      sort: pinValue,
      perSalon: 1,
      pageSize: MAP_PAGE,
      ...((pinValue === 'price' || rest.maxPriceGrosze !== undefined) && { currency }),
    };
  }, [query, pinValue, local.currency]);
  const mapOffers = useOffers(api, locale, mapQuery, view !== 'map');
  const offers = view === 'map' ? mapOffers : listOffers;
  const answer = offers.answer ?? (view === 'map' ? listOffers.answer : null);
  const conditionCount = countConditions(current, { languages: chosen, specialty });
  // A salon was looked for and nothing was asked about the visit itself: salons are shown.
  const salonsFound =
    answer?.searchedFor === 'salon' &&
    !current.salon &&
    !current.maxPrice &&
    !hasTime(current) &&
    !hasPlace(current);
  const personFound = Boolean(subject?.staffId) || answer?.searchedFor === 'specialist';
  const directoryOn = !subject || salonsFound;
  const search = subject ? (subject.q ?? subject.text) : city;
  const directoryNear = subject ? place : near;
  const onlyOpen = !subject && openNow;
  const bestFirst = !subject && bestRated;
  const seen = offers.items[0]?.salon ?? items[0];
  const seenZone = seen?.timezone;
  const seenCurrency = seen?.currency;
  useEffect(() => {
    if (!seenZone || !seenCurrency) return;
    setLocal((old) =>
      old.timeZone === seenZone && old.currency === seenCurrency
        ? old
        : { timeZone: seenZone, currency: seenCurrency },
    );
  }, [seenZone, seenCurrency]);

  const load = useCallback(
    async (nextPage: number, refresh = false): Promise<void> => {
      if (languages === null || !directoryOn) return;
      pending.current = { nextPage, refresh };
      if (covered.current) return;
      setBusy(true);
      setError('');
      if (nextPage === 1) setItems((old) => (old.length ? [] : old));
      await readCatalogPage(
        request,
        (signal) =>
          api
            .directory(
              {
                page: nextPage,
                pageSize: MAP_PAGE,
                language: languages,
                specialty: specialty ?? undefined,
                ...catalogSearch(search, onlyOpen, directoryNear),
                bestRated: bestFirst,
              },
              { locale, signal, refresh },
            )
            .then(validateCatalogPage),
        (result) => {
          pending.current = null;
          setBusy(false);
          if ('error' in result) {
            failedPage.current = nextPage;
            setError(errorText(result.error, tRef.current));
            return;
          }
          const res = result.data;
          const action = catalogPageAction(nextPage, res.pageCount);
          if (action === 'restart') {
            void load(1, true);
            return;
          }
          setLanguageCounts(res.languageCounts);
          setSpecialtyCounts(res.specialtyCounts);
          setOpenNowCount(res.openNowCount);
          setItems((old) => mergeSalons(action === 'append' ? old : [], res.items));
          setPage(res.page);
          setPageCount(res.pageCount);
          setTotal(res.total);
        },
        nextPage,
      );
    },
    [
      api,
      locale,
      languages,
      specialty,
      search,
      directoryNear,
      onlyOpen,
      bestFirst,
      directoryOn,
      request,
    ],
  );

  useEffect(() => {
    void load(1);
    return () => request.current?.abort();
  }, [load, request]);

  // The filters of specialists name only languages and kinds of work that some salon has.
  const optionsUnknown =
    section === 'all' &&
    !Object.keys(languageCounts).length &&
    !Object.keys(specialtyCounts).length;
  useEffect(() => {
    if (!optionsUnknown) return;
    const controller = new AbortController();
    void api
      .directory({ page: 1, pageSize: 1 }, { locale, signal: controller.signal })
      .then(validateCatalogPage)
      .then((res) => {
        if (controller.signal.aborted) return;
        setLanguageCounts(res.languageCounts);
        setSpecialtyCounts(res.specialtyCounts);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, locale, optionsUnknown]);

  // What the results are for. Other words in the field open the hints over them.
  const settled = subject ? subject.text : city;
  const written = text.trim();
  const changed = written !== settled;
  const panelOpen =
    view === 'list' && (changed || (focused && !written && props.history.length > 0));
  const hintsWanted = panelOpen && !typing && hintsFor.length >= 2 ? hintsFor : '';
  useEffect(() => {
    if (!hintsWanted) return;
    const controller = new AbortController();
    void withNetworkTimeout(api.suggestions(hintsWanted, locale, controller.signal))
      .then((found) => {
        if (
          !controller.signal.aborted &&
          Array.isArray(found?.services) &&
          Array.isArray(found.specialists) &&
          Array.isArray(found.salons)
        )
          setHints({ for: hintsWanted, found });
      })
      // Without hints the words themselves can still be searched for.
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, locale, hintsWanted]);
  const shownHints = hints && written.length >= 2 && hints.for === written ? hints.found : null;

  // A permission prompt can finish after the client has already chosen manual search.
  const leaveLocationLookup = () => {
    locationAttempt.current++;
    setLocationState('idle');
  };
  const findPlace = async () => {
    const attempt = ++locationAttempt.current;
    setLocationState('locating');
    const found = await clientLocation(true);
    if (locationAttempt.current !== attempt) return null;
    setLocationState(found ? 'idle' : 'failed');
    if (found) setPlace(found);
    return found;
  };
  const toggleNear = async () => {
    if (near) {
      locationAttempt.current++;
      setNear(null);
      return;
    }
    const attempt = locationAttempt.current + 1;
    const found = await findPlace();
    if (locationAttempt.current !== attempt) return;
    if (found) setNear(found);
    else setSheetOpen(false);
  };
  const chooseRadius = async (km: number | undefined) => {
    if (km !== undefined && !place && !(await findPlace())) return;
    if (km === undefined) leaveLocationLookup();
    setConditions(({ bounds: _b, radiusKm: _r, ...rest }) =>
      km === undefined ? { ...rest, sort: rest.sort } : { ...rest, radiusKm: km },
    );
  };
  const chooseSort = async (sort: OfferSort) => {
    if (sort === 'distance' && !place && !(await findPlace())) return;
    setConditions((old) => ({ ...old, sort }));
  };

  const applyText = (next: string) => {
    setText(next);
    edit(next);
  };
  const toTop = () => list.current?.scrollToOffset({ offset: 0, animated: false });
  const run = (next: SearchSubject) => {
    leaveLocationLookup();
    applyText(next.text);
    submit();
    searchField.current?.blur();
    setFocused(false);
    setSubject(next);
    setHeartError('');
    // Another search is not about the salon or the part of the map of the last one.
    setConditions(({ salon: _s, bounds: _b, ...rest }) => rest);
    props.onSearched(next);
    toTop();
  };
  const emptyField = () => {
    applyText('');
    setSubject(null);
    setCity('');
    setView('list');
  };
  const cancelTyping = () => {
    applyText(settled);
    submit();
    searchField.current?.blur();
    setFocused(false);
  };
  const back = panelOpen ? cancelTyping : props.onBack;
  // Android's own button goes through the same steps, and from the map to the list.
  const stepBack = panelOpen
    ? cancelTyping
    : subject && view === 'map'
      ? () => setView('list')
      : null;
  const step = useRef(stepBack);
  step.current = stepBack;
  const hasStep = stepBack !== null;
  useEffect(() => {
    if (Platform.OS !== 'android' || !hasStep || !mapVisible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      step.current?.();
      return true;
    });
    return () => sub.remove();
  }, [hasStep, mapVisible]);

  const { alertId } = props;
  const openAlert = useEffectEvent((alert: SearchAlert) => {
    const found = searchOfAlert(alert, words);
    setConditions(found.conditions);
    setSpecialty(found.specialty);
    setLanguages(found.languages);
    applyText(found.subject.text);
    submit();
    setSubject(found.subject);
  });
  useEffect(() => {
    if (!alertId) return;
    let active = true;
    // An alert that is gone leaves the catalogue, where the client can search again.
    void withNetworkTimeout(api.searchAlerts())
      .then(({ items: alerts }) => {
        const alert = alerts.find(({ id }) => id === alertId);
        if (active && alert) openAlert(alert);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api, alertId]);

  // Opening a salon hides the catalogue without unmounting it. Resume interrupted work
  // when its layout becomes visible again, preserving the loaded pages and map selection.
  const { onOpen, onTime, onBook, onSearched } = props;
  const cover = useCallback(() => {
    covered.current = true;
    setMapVisible(false);
    request.current?.abort();
  }, [request]);
  const openSalon = useCallback(
    (salon: DirectorySalon) => {
      cover();
      onOpen(salon);
    },
    [cover, onOpen],
  );
  const openOfferSalon = useCallback(
    (offer: Offer) => {
      cover();
      onOpen(offer.salon);
    },
    [cover, onOpen],
  );
  const chooseTime = useCallback(
    (offer: Offer, time: OfferTime) => {
      cover();
      onTime(offer, time);
    },
    [cover, onTime],
  );
  const book = useCallback(
    (offer: Offer) => {
      cover();
      onBook(offer);
    },
    [cover, onBook],
  );
  const uncovered = (width: number, height: number) => {
    if (!covered.current || width <= 0 || height <= 0) return;
    covered.current = false;
    setMapVisible(true);
    const interrupted = pending.current;
    if (interrupted) void load(interrupted.nextPage, interrupted.refresh);
    if (subject) offers.refresh();
  };
  const moreInSalon = useCallback(({ salon }: Offer) => {
    setConditions((old) => ({ ...old, salon: { slug: salon.slug, name: salon.name } }));
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);
  const hearts = useFavoriteSpecialists(api, props.signedIn, (failure) =>
    setHeartError(favoriteFailure(api, failure, tRef.current)),
  );
  const { toggle: toggleHeart } = hearts;
  const { onFavoriteChanged } = props;
  const heart = useCallback(
    (staffId: string) => {
      setHeartError('');
      void toggleHeart(staffId).then(onFavoriteChanged);
    },
    [toggleHeart, onFavoriteChanged],
  );
  const selectView = (next: SearchView) => {
    if (locationFailed) leaveLocationLookup();
    setView(next);
  };
  const changeOne = (change: Alternative['change']) => {
    if (!subject) return;
    const next = applyAlternative(subject, current, change, words);
    if (next.subject !== subject) {
      setSubject(next.subject);
      applyText(next.subject.text);
      submit();
    }
    setConditions(next.conditions);
    if (next.languages) choose(next.languages);
    if (next.specialty === null) setSpecialty(null);
    toTop();
  };

  const showSalons = directoryOn && !panelOpen && locationState === 'idle';
  const showOffers = Boolean(subject) && !salonsFound && !panelOpen;
  const shown = useMemo<Row[]>(() => {
    if (showSalons) return items.map((salon) => ({ salon }));
    return showOffers ? offers.items.map((offer) => ({ offer })) : [];
  }, [showSalons, showOffers, items, offers.items]);
  const asked = answer?.understoodSkills ?? subject?.skills;
  const searching = subject !== null;
  const { saved: savedPeople, changing } = hearts;
  const inSalon = Boolean(current.salon);
  const askedDate = current.date;
  const renderRow = useCallback(
    ({ item: row }: { item: Row }) => (
      <View style={styles.row}>
        {'salon' in row ? (
          searching ? (
            <SalonResult salon={row.salon} t={t} locale={locale} onOpen={openSalon} />
          ) : (
            <SalonRow s={row.salon} chosen={chosen} t={t} locale={locale} openSalon={openSalon} />
          )
        ) : personFound ? (
          <SpecialistCard
            offer={row.offer}
            t={t}
            reading={reading}
            today={today}
            saved={savedPeople && savedPeople.has(row.offer.staffId)}
            saving={changing === row.offer.staffId}
            onHeart={heart}
            onBook={book}
            onSalon={openOfferSalon}
          />
        ) : (
          <OfferCard
            offer={row.offer}
            t={t}
            reading={reading}
            today={today}
            skills={asked}
            date={askedDate}
            onTime={chooseTime}
            onSalon={openOfferSalon}
            onMore={inSalon ? undefined : moreInSalon}
          />
        )}
      </View>
    ),
    [
      chosen,
      openSalon,
      t,
      locale,
      searching,
      personFound,
      reading,
      today,
      savedPeople,
      changing,
      heart,
      book,
      openOfferSalon,
      asked,
      askedDate,
      chooseTime,
      inSalon,
      moreInSalon,
    ],
  );
  const selected = chosen.map((language) => ({
    label: t.spoken[language],
    remove: () => toggle(language),
  }));
  if (specialty) selected.push({ label: t.specialty[specialty], remove: () => setSpecialty(null) });
  if (openNow) selected.push({ label: t.catalog.openNow, remove: () => setOpenNow(false) });
  if (near) selected.push({ label: t.catalog.near, remove: () => setNear(null) });
  if (bestRated) selected.push({ label: t.catalog.bestRated, remove: () => setBestRated(false) });
  const hasCriteria = Boolean(search || selected.length);
  const focusSearch = () => {
    const field = searchField.current;
    field?.focus();
    if (field && Platform.OS !== 'web') AccessibilityInfo.sendAccessibilityEvent(field, 'focus');
  };
  const clear = () => {
    choose([]);
    setSpecialty(null);
    setOpenNow(false);
    setNear(null);
    setBestRated(false);
  };
  const filterCount = subject ? conditionCount : selected.length;
  const filterButton = (
    <Pressable
      testID="catalog-filters"
      accessibilityRole="button"
      accessibilityLabel={catalogCount(catalogFilters[locale].filters, filterCount)}
      aria-expanded={subject ? section === 'all' : sheetOpen}
      accessibilityState={{ expanded: subject ? section === 'all' : sheetOpen }}
      onPress={() => {
        if (locationFailed) leaveLocationLookup();
        if (subject) setSection('all');
        else setSheetOpen(true);
      }}
      style={[styles.filterButton, large && filterCount > 0 && styles.largeFilterButton]}
    >
      <View accessible={false} aria-hidden style={{ gap: 3, alignItems: 'center' }}>
        {[18, 12, 6].map((width) => (
          <View key={width} style={{ width, height: 2, backgroundColor: colors.ink }} />
        ))}
      </View>
      {filterCount > 0 && (
        <Text aria-hidden style={[styles.count, large && styles.largeCount]}>
          {filterCount}
        </Text>
      )}
    </Pressable>
  );
  const clearField = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t.catalog.clearLanguages}: ${t.catalog.startSearch}`}
      onPress={() => {
        leaveLocationLookup();
        emptyField();
        if (view === 'list') focusSearch();
      }}
      style={styles.clearField}
    >
      <Text aria-hidden style={styles.clearSign}>
        ×
      </Text>
    </Pressable>
  );
  const showChips =
    subject !== null &&
    !salonsFound &&
    (!personFound || hasTime(current) || hasPlace(current) || !!current.maxPrice);
  const chips = showChips ? (
    <ConditionChips
      conditions={current}
      reading={reading}
      onOpen={(next) => {
        if (locationFailed) leaveLocationLookup();
        setSection(next);
      }}
    >
      {current.salon ? (
        <Chip
          label={`${current.salon.name} ×`}
          a11yLabel={`${t.catalog.clearLanguages}: ${current.salon.name}`}
          pressed
          onPress={() => setConditions(({ salon: _s, ...rest }) => rest)}
        />
      ) : null}
    </ConditionChips>
  ) : null;
  const viewName = (other: SearchView) =>
    ({ list: t.catalog.viewList, map: t.catalog.viewMap })[other];
  const viewLinks = VIEWS.filter((other) => other !== view).map((other) => (
    <Pressable
      key={other}
      accessibilityRole="button"
      onPress={() => selectView(other)}
      style={view === 'map' && subject ? styles.listButton : styles.link}
    >
      <Text style={styles.linkText}>{viewName(other)}</Text>
    </Pressable>
  ));
  const [beforeCorrected, afterCorrected] = words.resultsFor.split('{q}');
  const corrected = answer?.correctedQuery ? (
    <Text role="status" aria-live="polite" style={styles.text}>
      {beforeCorrected}
      <Text style={styles.corrected}>{answer.correctedQuery}</Text>
      {afterCorrected}
    </Text>
  ) : null;
  const sortName = {
    soonest: words.soonest,
    price: words.price,
    distance: words.distance,
    rating: words.rating,
  }[current.sort];
  const nobody = showOffers && answer !== null && answer.total === 0 && !offers.busy;
  const mapOfOffers = view === 'map' && subject !== null && !salonsFound;
  return (
    <>
      <FlatList
        ref={list}
        data={shown}
        renderItem={renderRow}
        keyExtractor={rowKey}
        windowSize={5}
        scrollEnabled={!mapHeld}
        style={mapOfOffers ? styles.hidden : undefined}
        contentContainerStyle={styles.screen}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        onLayout={({ nativeEvent: { layout } }) => uncovered(layout.width, layout.height)}
        ListHeaderComponent={
          <View style={styles.group}>
            <View style={styles.top}>
              <Button kind="link" label={t.salon.back} onPress={back} />
            </View>
            {subject || panelOpen ? null : <Heading>{t.catalog.title}</Heading>}
            <View style={large ? styles.largeSearch : styles.searchRow}>
              <View style={[styles.field, large && styles.largeField]}>
                <TextInput
                  ref={searchField}
                  accessibilityLabel={t.catalog.search}
                  aria-describedby={locationFailed ? locationMessageId : undefined}
                  accessibilityHint={locationFailed ? t.catalog.locationFailed : undefined}
                  placeholder={t.catalog.startSearch}
                  placeholderTextColor={colors.placeholder}
                  value={text}
                  maxLength={100}
                  onFocus={() => setFocused(true)}
                  onBlur={() => setFocused(false)}
                  onChangeText={(next) => {
                    leaveLocationLookup();
                    if (next.trim()) applyText(next);
                    else emptyField();
                  }}
                  autoCorrect={false}
                  inputMode="search"
                  returnKeyType="search"
                  onSubmitEditing={() => {
                    if (written && changed) run({ text: written, q: written });
                    else cancelTyping();
                  }}
                  style={[
                    styles.input,
                    text !== '' && styles.inputFilled,
                    large && { minHeight: 64 },
                  ]}
                />
                {text !== '' ? clearField : null}
              </View>
              {filterButton}
            </View>
            {panelOpen ? (
              <SearchPanel
                t={t}
                words={words}
                suggestions={shownHints}
                history={props.history}
                onSearch={run}
                onSalon={(salon) => {
                  cover();
                  onSearched({ text: salon.name, q: salon.name });
                  onOpen(salon);
                }}
                onClearHistory={props.onClearHistory}
              />
            ) : null}
            {locationFailed && !section && !panelOpen ? (
              <View style={{ gap: 4 }}>
                <Text nativeID={locationMessageId} role="alert" style={styles.small}>
                  {t.catalog.locationFailed}
                </Text>
                {subject ? null : (
                  <Button kind="secondary" label={t.catalog.searchGo} onPress={focusSearch} />
                )}
              </View>
            ) : null}
            {!subject && !panelOpen ? (
              <View style={styles.chips}>
                {selected.map(({ label, remove }) => (
                  <Chip
                    key={label}
                    compact
                    label={`${label} ×`}
                    a11yLabel={
                      Platform.OS === 'web' ? undefined : `${t.catalog.clearLanguages}: ${label}`
                    }
                    pressed
                    onPress={() => {
                      leaveLocationLookup();
                      remove();
                    }}
                  />
                ))}
                {VIEWS.filter((other) => other !== view).map((other) => (
                  <Button
                    key={other}
                    kind="link"
                    label={viewName(other)}
                    onPress={() => selectView(other)}
                  />
                ))}
              </View>
            ) : null}
            {subject && !panelOpen ? (
              <>
                {chips}
                {corrected}
                {salonsFound && !corrected && !busy && !error && total > 0 ? (
                  <Text role="status" aria-live="polite" style={styles.text}>
                    {fill(words.found, { n: String(total) })}
                  </Text>
                ) : null}
                {salonsFound && items.length > 0 ? (
                  <View style={styles.links}>{viewLinks}</View>
                ) : null}
                {showOffers && answer && answer.total > 0 ? (
                  <View style={[styles.summary, !(personFound && !conditionCount) && styles.tight]}>
                    <Text role="status" aria-live="polite" style={styles.text}>
                      {foundText(answer, words)}
                    </Text>
                    {personFound && !conditionCount ? null : (
                      <View style={styles.links}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${words.sort}: ${sortName}`}
                          onPress={() => setSection('sort')}
                          style={styles.link}
                        >
                          <Text style={styles.linkText}>{sortName} ▾</Text>
                        </Pressable>
                        {viewLinks}
                      </View>
                    )}
                  </View>
                ) : null}
                {heartError ? <ErrorText>{heartError}</ErrorText> : null}
                {nobody &&
                (conditionCount > 0 ||
                  current.salon ||
                  answer.alternatives.length > 0 ||
                  !answer.totalIsComplete) ? (
                  <NobodyFits
                    answer={answer}
                    subject={subject}
                    conditions={current}
                    reading={reading}
                    t={t}
                    onChange={changeOne}
                    onRetry={offers.retry}
                  />
                ) : nobody ? (
                  <Text role="status" aria-live="polite" style={styles.text}>
                    {t.catalog.noMatch}
                  </Text>
                ) : null}
                {nobody && answer.totalIsComplete && props.signedIn && query?.date ? (
                  <SearchAlertCard
                    api={api}
                    reading={reading}
                    conditions={current}
                    query={query}
                    onFound={offers.retry}
                    onFailure={(failure) => favoriteFailure(api, failure, t)}
                  />
                ) : null}
              </>
            ) : null}
            {view === 'map' && showSalons && items.length > 0 ? (
              <SalonMap
                api={api}
                t={t}
                locale={props.locale}
                salons={items}
                languages={chosen}
                visible={mapVisible}
                onOpen={openSalon}
                onHold={setMapHeld}
              />
            ) : null}
            {showSalons && !error && !busy && (!subject || total === 0) ? (
              <View style={{ gap: 12 }}>
                {total > 0 || !hasCriteria ? (
                  <Text role="status" aria-live="polite" style={styles.text}>
                    {fill(t.catalog.found, { n: String(total) })}
                  </Text>
                ) : null}
                {total === 0 ? (
                  <Text role="status" aria-live="polite" style={styles.text}>
                    {t.catalog[catalogEmptyMessage(search, onlyOpen, chosen)]}
                  </Text>
                ) : null}
                {total === 0 && !sheetOpen ? (
                  hasCriteria ? (
                    <Button
                      kind="secondary"
                      label={t.catalog.clearLanguages}
                      onPress={() => {
                        if (search) emptyField();
                        else clear();
                      }}
                    />
                  ) : (
                    <Button kind="secondary" label={t.catalog.searchGo} onPress={focusSearch} />
                  )
                ) : null}
              </View>
            ) : null}
          </View>
        }
        ListFooterComponent={
          <View style={[styles.group, styles.row]}>
            {showOffers && offers.busy ? (
              offers.items.length ? (
                <ActivityIndicator accessibilityLabel={t.loading} color={colors.ink} />
              ) : (
                <LoadingCards label={t.loading} />
              )
            ) : null}
            {showOffers && offers.error ? (
              <View style={{ gap: 12 }}>
                <ErrorText>{errorText(offers.error, t)}</ErrorText>
                <Button kind="secondary" label={t.retry} onPress={offers.retry} />
              </View>
            ) : null}
            {showOffers &&
            answer &&
            !offers.busy &&
            !offers.error &&
            answer.page < answer.pageCount ? (
              <Button kind="secondary" label={t.catalog.more} onPress={offers.more} />
            ) : null}
            {directoryOn && !panelOpen && !locationFailed && (busy || locating) ? (
              <ActivityIndicator
                accessibilityLabel={locating ? t.catalog.locating : t.loading}
                style={{ marginTop: 16 }}
                color={colors.ink}
              />
            ) : null}
            {showSalons && error ? (
              <View style={{ gap: 12 }}>
                <ErrorText>{error}</ErrorText>
                <Button
                  kind="secondary"
                  label={t.retry}
                  onPress={() => load(failedPage.current, true)}
                />
              </View>
            ) : null}
            {showSalons && !busy && !error && page < pageCount ? (
              <Button kind="secondary" label={t.catalog.more} onPress={() => load(page + 1)} />
            ) : null}
            {subject || panelOpen ? null : (
              <LanguageRow label={t.language} locale={props.locale} onLocale={props.onLocale} />
            )}
          </View>
        }
      />
      {mapOfOffers ? (
        <View
          style={styles.mapScreen}
          onLayout={({ nativeEvent: { layout } }) => uncovered(layout.width, layout.height)}
        >
          <OfferMap
            t={t}
            reading={reading}
            offers={mapOffers}
            date={current.date}
            value={pinValue}
            onValue={setPinValue}
            place={place}
            onPlace={findPlace}
            skills={asked}
            onArea={(bounds) => setConditions(({ radiusKm: _r, ...rest }) => ({ ...rest, bounds }))}
            onTime={chooseTime}
            onSalon={openOfferSalon}
            header={
              <>
                <View style={large ? styles.largeSearch : styles.searchRow}>
                  <View style={[styles.field, large && styles.largeField]}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${t.catalog.startSearch} ${subject.text}`}
                      onPress={() => {
                        setView('list');
                        // The field itself lives in the list, which is shown only now.
                        setTimeout(focusSearch, 50);
                      }}
                      style={[styles.input, styles.inputFilled, { justifyContent: 'center' }]}
                    >
                      <Text numberOfLines={large ? undefined : 1} style={styles.fieldText}>
                        {subject.text}
                      </Text>
                    </Pressable>
                    {clearField}
                  </View>
                  {filterButton}
                </View>
                {chips}
              </>
            }
            list={viewLinks}
          />
        </View>
      ) : null}
      {section && subject ? (
        <ConditionSheet
          key={section}
          section={section}
          t={t}
          reading={reading}
          currency={local.currency}
          conditions={current}
          languages={chosen}
          languageOptions={SPOKEN.filter((l) => (languageCounts[l] ?? 0) > 0 || chosen.includes(l))}
          specialty={specialty}
          specialtyOptions={KINDS.filter(
            (kind) => (specialtyCounts[kind] ?? 0) > 0 || kind === specialty,
          )}
          canSortByPrice={answer?.searchedFor === 'service' || current.sort === 'price'}
          locating={locating}
          locationFailed={locationFailed}
          count={
            salonsFound
              ? busy || error
                ? null
                : String(total)
              : offers.busy || !offers.answer
                ? null
                : `${offers.answer.total}${offers.answer.totalIsComplete ? '' : '+'}`
          }
          onConditions={setConditions}
          onRadius={(km) => void chooseRadius(km)}
          onSort={(sort) => void chooseSort(sort)}
          onLanguages={choose}
          onSpecialty={setSpecialty}
          onClear={() => {
            leaveLocationLookup();
            choose([]);
            setSpecialty(null);
            setConditions(NO_CONDITIONS);
          }}
          onClose={() => {
            if (locating) leaveLocationLookup();
            setSection(null);
          }}
        />
      ) : null}
      {sheetOpen && (
        <Modal visible transparent onRequestClose={() => setSheetOpen(false)}>
          <View style={styles.overlay}>
            <Pressable
              accessible={false}
              focusable={false}
              aria-hidden
              importantForAccessibility="no"
              style={StyleSheet.absoluteFill}
              onPress={() => setSheetOpen(false)}
            />
            <View style={styles.sheet} accessibilityViewIsModal>
              <Heading>{catalogFilters[locale].filters}</Heading>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.group}>
                <Text style={styles.name}>{t.catalog.filterLanguage}</Text>
                <View style={styles.chips}>
                  <Chip
                    label={t.catalog.allLanguages}
                    pressed={!chosen.length}
                    onPress={() => choose([])}
                  />
                  {availableOptions([...SPOKEN], languageCounts).map((l) => (
                    <Chip
                      key={l}
                      label={`${languageChip(l, t)} (${languageCounts[l]})`}
                      a11yLabel={`${t.spoken[l]} (${languageCounts[l]})`}
                      pressed={chosen.includes(l)}
                      onPress={() => toggle(l)}
                    />
                  ))}
                </View>
                <Text style={styles.name}>{t.catalog.filterKind}</Text>
                <View style={styles.chips}>
                  <Chip
                    label={t.catalog.allKinds}
                    pressed={!specialty}
                    onPress={() => {
                      leaveLocationLookup();
                      setSpecialty(null);
                    }}
                  />
                  {availableOptions(KINDS, specialtyCounts).map((k) => (
                    <Chip
                      key={k}
                      label={`${t.specialty[k]} (${specialtyCounts[k]})`}
                      pressed={specialty === k}
                      onPress={() => {
                        leaveLocationLookup();
                        setSpecialty(specialty === k ? null : k);
                      }}
                    />
                  ))}
                </View>
                <View style={styles.chips}>
                  {openNowCount > 0 && (
                    <Chip
                      label={`${t.catalog.openNow} (${openNowCount})`}
                      pressed={openNow}
                      onPress={() => {
                        leaveLocationLookup();
                        setOpenNow(!openNow);
                      }}
                    />
                  )}
                  <Chip
                    label={t.catalog.bestRated}
                    pressed={bestRated}
                    onPress={() => {
                      leaveLocationLookup();
                      setBestRated(!bestRated);
                    }}
                  />
                  <Chip
                    label={locating ? t.catalog.locating : t.catalog.near}
                    disabled={locating}
                    pressed={near !== null}
                    onPress={() => void toggleNear()}
                  />
                </View>
              </ScrollView>
              <Button kind="link" label={t.catalog.clearLanguages} onPress={clear} />
              <Button
                label={
                  busy || error
                    ? catalogFilters[locale].showResults
                    : catalogCount(catalogFilters[locale].showResults, total)
                }
                onPress={() => setSheetOpen(false)}
              />
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}

const SalonRow = memo(function SalonRow({
  s,
  chosen,
  t,
  locale,
  openSalon,
}: {
  s: DirectorySalon;
  chosen: SpokenLanguage[];
  t: Dictionary;
  locale: Locale;
  openSalon: (salon: DirectorySalon) => void;
}) {
  useTheme();
  const spoken = s.languages.map((l) => t.spoken[l]).join(', ');
  const price = salonPriceText(s, t, locale);
  return (
    <View role="article" aria-label={s.name}>
      <Card>
        <Text role="heading" aria-level={2} style={styles.name}>
          {s.name}
        </Text>
        <Text style={styles.text}>{addressText(s)}</Text>
        <OpenNow salon={s} t={t} locale={locale} />
        {s.distanceKm !== null ? (
          <Text style={styles.small}>
            {distanceText(t.catalog.distance, s.distanceKm, locale, s.timezone)}
          </Text>
        ) : null}
        <SalonRating salon={s} t={t} locale={locale} style={styles.price} />
        {price ? <Text style={styles.price}>{price}</Text> : null}
        {chosen.length > 0 && s.staffSpeaking ? (
          <Text style={styles.small}>
            {fill(t.catalog.speakingStaff, {
              language: chosen.map((l) => t.spoken[l]).join(', '),
              n: String(s.staffSpeaking),
            })}
          </Text>
        ) : null}
        {s.languages.length > 0 ? (
          <Text role="note" aria-label={`${t.salon.speaks}: ${spoken}`} style={styles.small}>
            {t.salon.speaks}: {spoken}
          </Text>
        ) : null}
        <View style={{ marginTop: 8 }}>
          <Button
            kind="secondary"
            label={t.catalog.open}
            a11yLabel={`${t.catalog.open}, ${s.name}`}
            onPress={() => openSalon(s)}
          />
        </View>
      </Card>
    </View>
  );
});

const styles = themedStyles(() => ({
  group: { gap: 14 },
  screen: { padding: 20 },
  // No `gap` on the list itself: when the edge of its rendered window falls between two rows,
  // no row is found there and every salon is drawn at once.
  row: { paddingTop: 14 },
  top: { flexDirection: 'row', marginLeft: -8 },
  text: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  small: { color: colors.muted, fontSize: 14 },
  price: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  name: { fontSize: 18, fontWeight: '700', color: colors.ink },
  input: {
    minHeight: 48,
    minWidth: 0,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  field: { flex: 1, minWidth: 0 },
  // `flex: 0` leaves the field no height on the web: the filters' button lay on it.
  largeField: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', alignSelf: 'stretch' },
  inputFilled: { paddingRight: 48 },
  fieldText: { color: colors.ink, fontSize: 16 },
  clearField: {
    position: 'absolute',
    right: 2,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearSign: { color: colors.muted, fontSize: 22, lineHeight: 26 },
  corrected: { color: colors.ink, fontWeight: '700' },
  summary: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
  },
  // The links keep their 44 px; the row takes no more room than its words need.
  tight: { marginVertical: -8 },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 },
  link: { justifyContent: 'center', alignItems: 'center' },
  linkText: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  listButton: {
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  hidden: { display: 'none' },
  mapScreen: { flex: 1 },
  largeSearch: { alignItems: 'flex-end', gap: 8 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  filterButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  largeFilterButton: {
    width: 'auto',
    height: 'auto',
    minHeight: 48,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 10,
  },
  largeCount: { position: 'relative', right: 0, top: 0 },
  count: {
    position: 'absolute',
    right: -2,
    top: -3,
    minWidth: 18,
    textAlign: 'center',
    backgroundColor: colors.accent,
    color: colors.onAccent,
    borderRadius: 10,
    fontSize: 12,
  },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '88%',
    padding: 20,
    paddingBottom: 32,
    gap: 8,
    backgroundColor: colors.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
}));
