import { useCallback, useEffect, useId, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { ClientApi, DirectorySalon, Locale, Specialty, SpokenLanguage } from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { LanguageRow } from '../LanguageRow';
import { LANGUAGE_CHIP } from '../map';
import { SalonMap } from '../SalonMap';
import { catalogLanguagesStore } from '../storage';
import { formatKm, formatPrice } from '../format';
import { locate, type Place } from '../location';
import { addressText, catalogSearch } from '../salon';
import { OpenNow, SalonRating } from '../OpenNow';
import { Button, Card, Chip, colors, ErrorText, Heading } from '../ui';

const EMPTY_LANGUAGES: SpokenLanguage[] = [];
const salonKey = (s: DirectorySalon) => s.slug;
const SPOKEN: SpokenLanguage[] = ['pl', 'uk', 'ru', 'be', 'en'];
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

export function catalogEmptyMessage(search: string, openNow: boolean, languages: SpokenLanguage[]) {
  if (search) return 'noMatch';
  if (openNow) return 'openNowEmpty';
  return languages.length ? 'empty' : 'noMatch';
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
  /** Task 370: opened from "Otwarte teraz (n)" on the start screen — the filter is on. */
  initialOpenNow?: boolean;
  /** Task 379: opened from "★ Najlepiej oceniane" on the start screen. */
  initialBestRated?: boolean;
}) {
  const { api, t, locale } = props;
  // Task 192: several languages at once (any of them), remembered on the device; null until read.
  const [filter, setFilter] = useState<'language' | 'kind' | null>(null);
  const [languages, setLanguages] = useState<SpokenLanguage[] | null>(null);
  // Task 160: the catalogue opens on the map; the kind of place is the second filter.
  const [view, setView] = useState<'map' | 'list'>('map');
  const [specialty, setSpecialty] = useState<Specialty | null>(null);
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
  const request = useRef<AbortController | null>(null);
  const covered = useRef(false);
  const [mapVisible, setMapVisible] = useState(true);
  const pending = useRef<{ nextPage: number; append: boolean; refresh: boolean } | null>(null);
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
    setLanguages(next);
    void catalogLanguagesStore.set(next);
  };
  const toggle = (l: SpokenLanguage) =>
    choose(chosen.includes(l) ? chosen.filter((x) => x !== l) : [...chosen, l]);

  const load = useCallback(
    async (nextPage: number, append: boolean, refresh = false) => {
      if (languages === null || typing) return;
      pending.current = { nextPage, append, refresh };
      if (covered.current) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setBusy(true);
      setError('');
      if (!append) setItems([]);
      try {
        const res = await api.directory(
          {
            page: nextPage,
            pageSize: MAP_PAGE,
            language: languages,
            specialty: specialty ?? undefined,
            ...catalogSearch(search, openNow, near),
            bestRated,
          },
          { locale, signal: controller.signal, refresh },
        );
        if (controller.signal.aborted) return;
        setLanguageCounts(res.languageCounts);
        setSpecialtyCounts(res.specialtyCounts);
        setOpenNowCount(res.openNowCount);
        setItems((old) => (append ? [...old, ...res.items] : res.items));
        setPage(res.page);
        setPageCount(res.pageCount);
        setTotal(res.total);
      } catch (e) {
        if (!controller.signal.aborted) {
          failedPage.current = nextPage;
          setError(errorText(e, tRef.current));
        }
      } finally {
        if (!controller.signal.aborted) {
          pending.current = null;
          setBusy(false);
        }
      }
    },
    [api, locale, languages, specialty, search, near, openNow, bestRated, typing],
  );

  useEffect(() => {
    void load(1, false);
    return () => request.current?.abort();
  }, [load]);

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
    const place = await locate();
    if (locationAttempt.current !== attempt) return;
    if (place) {
      setLocationState('idle');
      setNear(place);
      setView('list');
    } else setLocationState('failed');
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
    [onOpen],
  );
  const selectView = (next: 'map' | 'list') => {
    leaveLocationLookup();
    setView(next);
  };
  const showResults = !typing && locationState === 'idle';
  const shown = showResults ? items : [];
  const renderSalon = useCallback(
    ({ item: s }: { item: DirectorySalon }) => (
      <View role="article" aria-label={s.name}>
        <Card>
          <Text role="heading" aria-level={2} style={styles.name}>
            {s.name}
          </Text>
          <Text style={styles.text}>{addressText(s)}</Text>
          <OpenNow salon={s} t={t} locale={locale} />
          {s.distanceKm !== null ? (
            <Text style={styles.small}>
              {fill(t.catalog.distance, { km: formatKm(s.distanceKm, locale) })}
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
            <Text
              role="note"
              aria-label={`${t.salon.speaks}: ${s.languages.map((l) => t.spoken[l]).join(', ')}`}
              style={styles.small}
            >
              {t.salon.speaks}: {s.languages.map((l) => t.spoken[l]).join(', ')}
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
    ),
    [chosen, openSalon, t, locale],
  );
  const filters = (
    <>
      <Chip
        compact
        label={`${t.catalog.openNow} (${openNowCount})`}
        pressed={openNow}
        onPress={() => {
          leaveLocationLookup();
          setOpenNow(!openNow);
        }}
      />
      <Chip
        compact
        label={`${t.catalog.filterLanguage} ${filter === 'language' ? '▴' : '▾'}`}
        a11yLabel={t.catalog.filterLanguage}
        pressed={chosen.length > 0}
        expanded={filter === 'language'}
        onPress={() => setFilter(filter === 'language' ? null : 'language')}
      />
      <Chip
        compact
        label={`${t.catalog.filterKind} ${filter === 'kind' ? '▴' : '▾'}`}
        a11yLabel={t.catalog.filterKind}
        pressed={specialty !== null}
        expanded={filter === 'kind'}
        onPress={() => setFilter(filter === 'kind' ? null : 'kind')}
      />
      <Chip
        compact
        label={locating ? t.catalog.locating : t.catalog.near}
        disabled={locating}
        pressed={near !== null}
        onPress={() => void toggleNear()}
      />
    </>
  );

  return (
    <FlatList
      data={shown}
      renderItem={renderSalon}
      keyExtractor={salonKey}
      windowSize={5}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      onLayout={({ nativeEvent: { layout } }) => {
        if (!covered.current || layout.width <= 0 || layout.height <= 0) return;
        covered.current = false;
        setMapVisible(true);
        const interrupted = pending.current;
        if (interrupted) void load(interrupted.nextPage, interrupted.append, interrupted.refresh);
      }}
      ListHeaderComponent={
        <View style={styles.group}>
          <View style={styles.top}>
            <Button kind="link" label={t.salon.back} onPress={props.onBack} />
          </View>
          <Heading>{t.catalog.title}</Heading>
          <Text style={styles.text}>{t.catalog.lead}</Text>
          <TextInput
            ref={searchField}
            accessibilityLabel={t.catalog.search}
            aria-describedby={locationFailed ? locationMessageId : undefined}
            accessibilityHint={locationFailed ? t.catalog.locationFailed : undefined}
            placeholder={t.catalog.search}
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
            style={styles.input}
          />
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.filters}
          >
            {filters}
          </ScrollView>
          {locationFailed ? (
            <View style={{ gap: 4 }}>
              <Text nativeID={locationMessageId} role="alert" style={styles.small}>
                {t.catalog.locationFailed}
              </Text>
              <Button
                kind="secondary"
                label={t.catalog.searchGo}
                onPress={() => {
                  const field = searchField.current;
                  field?.focus();
                  if (field && Platform.OS !== 'web')
                    AccessibilityInfo.sendAccessibilityEvent(field, 'focus');
                }}
              />
            </View>
          ) : null}
          {filter === 'language' ? (
            <View style={styles.chips} accessibilityLabel={t.catalog.filterLanguage}>
              <Chip
                label={t.catalog.allLanguages}
                pressed={chosen.length === 0}
                onPress={() => choose([])}
              />
              {SPOKEN.map((l) => (
                <Chip
                  key={l}
                  label={`${LANGUAGE_CHIP[l]} (${languageCounts[l] ?? 0})`}
                  a11yLabel={`${t.spoken[l]} (${languageCounts[l] ?? 0})`}
                  pressed={chosen.includes(l)}
                  onPress={() => toggle(l)}
                />
              ))}
              {chosen.length > 0 ? (
                <Chip label={t.catalog.clearLanguages} pressed={false} onPress={() => choose([])} />
              ) : null}
            </View>
          ) : null}
          {filter === 'kind' ? (
            <View style={styles.chips} accessibilityLabel={t.catalog.filterKind}>
              <Chip
                label={t.catalog.allKinds}
                pressed={specialty === null}
                onPress={() => {
                  leaveLocationLookup();
                  setSpecialty(null);
                }}
              />
              {KINDS.filter((k) => (specialtyCounts[k] ?? 0) > 0 || specialty === k).map((k) => (
                <Chip
                  key={k}
                  label={`${t.specialty[k]} (${specialtyCounts[k] ?? 0})`}
                  pressed={specialty === k}
                  onPress={() => {
                    leaveLocationLookup();
                    setSpecialty(k);
                  }}
                />
              ))}
            </View>
          ) : null}
          <View style={styles.chips} accessibilityLabel={t.catalog.view}>
            <Chip
              label={t.catalog.bestRated}
              pressed={bestRated}
              onPress={() => {
                leaveLocationLookup();
                setBestRated(!bestRated);
              }}
            />
            <Chip
              label={t.catalog.viewMap}
              pressed={view === 'map'}
              onPress={() => selectView('map')}
            />
            <Chip
              label={t.catalog.viewList}
              pressed={view === 'list'}
              onPress={() => selectView('list')}
            />
          </View>
          {view === 'map' && showResults && !error && (!busy || shown.length > 0) ? (
            <SalonMap
              api={api}
              t={t}
              locale={props.locale}
              salons={shown}
              languages={chosen}
              visible={mapVisible}
              onOpen={openSalon}
            />
          ) : null}
          {showResults && error ? (
            <View style={{ gap: 12 }}>
              <ErrorText>{error}</ErrorText>
              <Button
                kind="secondary"
                label={t.retry}
                onPress={() => load(failedPage.current, failedPage.current > 1, true)}
              />
            </View>
          ) : null}
          {showResults && !error && !busy ? (
            <Text role="status" aria-live="polite" style={styles.text}>
              {fill(t.catalog.found, { n: String(total) })}
            </Text>
          ) : null}
          {showResults && !error && !busy && total === 0 ? (
            <Text style={styles.text}>
              {t.catalog[catalogEmptyMessage(search, openNow, chosen)]}
            </Text>
          ) : null}
        </View>
      }
      ListFooterComponent={
        <View style={styles.group}>
          {!locationFailed && (busy || typing) ? (
            <ActivityIndicator
              accessibilityLabel={t.loading}
              style={{ marginTop: 16 }}
              color={colors.ink}
            />
          ) : null}
          {showResults && !busy && !error && page < pageCount ? (
            <Button kind="secondary" label={t.catalog.more} onPress={() => load(page + 1, true)} />
          ) : null}
          <LanguageRow label={t.language} locale={props.locale} onLocale={props.onLocale} />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  group: { gap: 14 },
  screen: { padding: 20, gap: 14 },
  top: { flexDirection: 'row', marginLeft: -8 },
  text: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  small: { color: colors.muted, fontSize: 14 },
  price: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  name: { fontSize: 18, fontWeight: '700', color: colors.ink },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  filters: { flexDirection: 'row', gap: 5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
