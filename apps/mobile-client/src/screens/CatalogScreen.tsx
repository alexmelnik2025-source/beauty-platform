import { useLargeText } from './useLargeText';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { memo, useCallback, useEffect, useId, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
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
import { distanceText, formatPrice } from '../format';
import { clientLocation } from '../clientLocation';
import type { Place } from '../location';
import { addressText, catalogSearch } from '../salon';
import { OpenNow, SalonRating } from '../OpenNow';
import { Button, Card, Chip, colors, ErrorText, Heading, Pressable } from '../ui';
import { themedStyles, useTheme } from '../theme';

const EMPTY_LANGUAGES: SpokenLanguage[] = [];
const salonKey = (s: DirectorySalon) => s.slug;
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
/** Task 180b: the search asks the server once the client stops typing for this long. */
const TYPING_MS = 350;

/** Both lists hide obsolete results immediately and submit the latest edits together. */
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
 * be served in (salon or one of its specialists speaks it). Task 180b: "Czego szukasz?" asks the
 * server (a service, the salon's name, a city or street, without Polish letters) and "W pobliżu"
 * puts the nearest salons first, with the distance; the cards show the salon's stars.
 */
export function CatalogScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onLocale: (locale: Locale) => void;
  onOpen: (salon: DirectorySalon) => void;
  /** Back to sign-in or "My visits", where the catalogue was opened from. */
  onBack: () => void;
  /** Task 180b: what the client typed on the start screen. */
  initialQuery?: string;
  initialSpecialty?: Specialty;
  /** Task 370: opened from "Otwarte teraz (n)" on the start screen — the filter is on. */
  initialOpenNow?: boolean;
  /** Task 379: opened from "★ Najlepiej oceniane" on the start screen. */
  initialBestRated?: boolean;
}) {
  const { api, t, locale } = props;
  const large = useLargeText();
  // Task 192: several languages at once (any of them), remembered on the device; null until read.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [languages, setLanguages] = useState<SpokenLanguage[] | null>(null);
  const [view, setView] = useState<'map' | 'list'>('list');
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
  const { draft, search, typing, edit, submit } = useCatalogQuery(props.initialQuery ?? '');
  const [near, setNear] = useState<Place | null>(null);
  const locationAttempt = useRef(0);
  const searchField = useRef<ComponentRef<typeof TextInput>>(null);
  const locationMessageId = useId();
  const [locationState, setLocationState] = useState<'idle' | 'locating' | 'failed'>('idle');
  const locating = locationState === 'locating';
  const locationFailed = locationState === 'failed';
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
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

  const load = useCallback(
    async (nextPage: number, refresh = false): Promise<void> => {
      if (languages === null || typing) return;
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
                ...catalogSearch(search, openNow, near),
                bestRated,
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
    [api, locale, languages, specialty, search, near, openNow, bestRated, typing, request],
  );

  useEffect(() => {
    void load(1);
    return () => request.current?.abort();
  }, [load, request]);

  // A permission prompt can finish after the client has already chosen manual search.
  const leaveLocationLookup = () => {
    locationAttempt.current++;
    setLocationState('idle');
  };
  const toggleNear = async () => {
    const attempt = ++locationAttempt.current;
    if (near) {
      setNear(null);
      return;
    }
    setLocationState('locating');
    const place = await clientLocation(true);
    if (locationAttempt.current !== attempt) return;
    if (place) {
      setLocationState('idle');
      setNear(place);
    } else {
      setLocationState('failed');
      setSheetOpen(false);
    }
  };

  // Opening a salon hides the catalogue without unmounting it. Resume interrupted work
  // when its layout becomes visible again, preserving the loaded pages and map selection.
  const { onOpen } = props;
  const openSalon = useCallback(
    (salon: DirectorySalon) => {
      covered.current = true;
      setMapVisible(false);
      request.current?.abort();
      onOpen(salon);
    },
    [onOpen, request],
  );
  const selectView = (next: 'map' | 'list') => {
    if (locationFailed) leaveLocationLookup();
    setView(next);
  };
  const showResults = !typing && locationState === 'idle';
  const shown = showResults ? items : [];
  const renderSalon = useCallback(
    ({ item: s }: { item: DirectorySalon }) => (
      <View style={styles.row}>
        <SalonRow s={s} chosen={chosen} t={t} locale={locale} openSalon={openSalon} />
      </View>
    ),
    [chosen, openSalon, t, locale],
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
  return (
    <>
      <FlatList
        data={shown}
        renderItem={renderSalon}
        keyExtractor={salonKey}
        windowSize={5}
        scrollEnabled={!mapHeld}
        contentContainerStyle={styles.screen}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        onLayout={({ nativeEvent: { layout } }) => {
          if (!covered.current || layout.width <= 0 || layout.height <= 0) return;
          covered.current = false;
          setMapVisible(true);
          const interrupted = pending.current;
          if (interrupted) void load(interrupted.nextPage, interrupted.refresh);
        }}
        ListHeaderComponent={
          <View style={styles.group}>
            <View style={styles.top}>
              <Button kind="link" label={t.salon.back} onPress={props.onBack} />
            </View>
            <Heading>{t.catalog.title}</Heading>
            <View style={large ? styles.largeSearch : styles.searchRow}>
              <TextInput
                ref={searchField}
                accessibilityLabel={t.catalog.search}
                aria-describedby={locationFailed ? locationMessageId : undefined}
                accessibilityHint={locationFailed ? t.catalog.locationFailed : undefined}
                placeholder={t.catalog.startSearch}
                placeholderTextColor={colors.placeholder}
                defaultValue={draft.current}
                onChangeText={(text) => {
                  if (text.trim() !== search) request.current?.abort();
                  leaveLocationLookup();
                  edit(text);
                }}
                autoCorrect={false}
                inputMode="search"
                onSubmitEditing={() => {
                  leaveLocationLookup();
                  submit();
                }}
                style={[styles.input, large && { flex: 0, alignSelf: 'stretch', minHeight: 64 }]}
              />
              <Pressable
                testID="catalog-filters"
                accessibilityRole="button"
                accessibilityLabel={catalogCount(catalogFilters[locale].filters, selected.length)}
                aria-expanded={sheetOpen}
                accessibilityState={{ expanded: sheetOpen }}
                onPress={() => setSheetOpen(true)}
                style={[
                  styles.filterButton,
                  large && selected.length > 0 && styles.largeFilterButton,
                ]}
              >
                <View accessible={false} aria-hidden style={{ gap: 3, alignItems: 'center' }}>
                  {[18, 12, 6].map((width) => (
                    <View key={width} style={{ width, height: 2, backgroundColor: colors.ink }} />
                  ))}
                </View>
                {selected.length > 0 && (
                  <Text aria-hidden style={[styles.count, large && styles.largeCount]}>
                    {selected.length}
                  </Text>
                )}
              </Pressable>
            </View>
            {locationFailed ? (
              <View style={{ gap: 4 }}>
                <Text nativeID={locationMessageId} role="alert" style={styles.small}>
                  {t.catalog.locationFailed}
                </Text>
                <Button kind="secondary" label={t.catalog.searchGo} onPress={focusSearch} />
              </View>
            ) : null}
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
              <Button
                kind="link"
                label={view === 'list' ? t.catalog.viewMap : t.catalog.viewList}
                onPress={() => selectView(view === 'list' ? 'map' : 'list')}
              />
            </View>
            {view === 'map' && showResults && shown.length > 0 ? (
              <SalonMap
                api={api}
                t={t}
                locale={props.locale}
                salons={shown}
                languages={chosen}
                visible={mapVisible}
                onOpen={openSalon}
                onHold={setMapHeld}
              />
            ) : null}
            {showResults && !error && !busy ? (
              <View style={{ gap: 12 }}>
                {total > 0 || !hasCriteria ? (
                  <Text role="status" aria-live="polite" style={styles.text}>
                    {fill(t.catalog.found, { n: String(total) })}
                  </Text>
                ) : null}
                {total === 0 ? (
                  <Text role="status" aria-live="polite" style={styles.text}>
                    {t.catalog[catalogEmptyMessage(search, openNow, chosen)]}
                  </Text>
                ) : null}
                {total === 0 && !sheetOpen ? (
                  hasCriteria ? (
                    <Button
                      kind="secondary"
                      label={t.catalog.clearLanguages}
                      onPress={() => {
                        if (search) {
                          searchField.current?.clear();
                          edit('');
                        } else clear();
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
            {!locationFailed && (busy || typing || locating) ? (
              <ActivityIndicator
                accessibilityLabel={locating ? t.catalog.locating : t.loading}
                style={{ marginTop: 16 }}
                color={colors.ink}
              />
            ) : null}
            {showResults && error ? (
              <View style={{ gap: 12 }}>
                <ErrorText>{error}</ErrorText>
                <Button
                  kind="secondary"
                  label={t.retry}
                  onPress={() => load(failedPage.current, true)}
                />
              </View>
            ) : null}
            {showResults && !busy && !error && page < pageCount ? (
              <Button kind="secondary" label={t.catalog.more} onPress={() => load(page + 1)} />
            ) : null}
            <LanguageRow label={t.language} locale={props.locale} onLocale={props.onLocale} />
          </View>
        }
      />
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
                  busy || typing || error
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
        {s.priceFromGrosze !== null ? (
          <Text style={styles.price}>
            {fill(t.catalog.priceFrom, {
              price: formatPrice(s.priceFromGrosze, s.currency, locale),
            })}
          </Text>
        ) : null}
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
    flex: 1,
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
