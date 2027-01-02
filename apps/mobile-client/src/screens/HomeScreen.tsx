import { useLargeText } from './useLargeText';
import { changeFavorite, favoriteFailure as favoriteErrorText } from './FavoritesView';
import {
  memo,
  type ComponentProps,
  type ReactNode,
  useCallback,
  useMemo,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from 'react';
import { AppState, Platform, ScrollView, Text, View } from 'react-native';
import { ApiError, type ClientApi, type DirectorySalon, type Locale, type Specialty } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { nearestSalons } from '../location';
import type { RecentSalon } from '../recent';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { useVisitMemory } from '../useVisitMemory';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { HomeCategories } from './home/HomeCategories';
import { HomeIcon } from './home/HomeIcon';
import { HomeSalonCard } from './home/HomeSalonCard';
import { homeDistrict } from './home/homeDistrict';
import { LocationPill } from './home/LocationPill';
import { fallbackCity, hasPlaceName, placesFor } from './home/homePlaces';
import { homePosition } from './home/homePosition';
import { useRecentDetails } from './home/useRecentDetails';
import { homeWords } from './homeWords';
import { themedStyles, useTheme } from '../theme';

function homeSalons(items: DirectorySalon[]) {
  if (!Array.isArray(items)) throw new Error('Missing salon list');
  const salons = items.filter(
    (salon) =>
      typeof salon?.slug === 'string' &&
      salon.slug.trim() &&
      typeof salon.name === 'string' &&
      salon.name.trim(),
  );
  if (items.length && !salons.length) throw new Error('No usable salon cards');
  return salons;
}

const SalonCard = memo(function SalonCard({
  toggle,
  ...props
}: ComponentProps<typeof HomeSalonCard> & {
  toggle?: (slug: string, saved: boolean) => void;
}) {
  useTheme();
  return <HomeSalonCard {...props} onFavorite={() => toggle?.(props.salon.slug, !!props.saved)} />;
});

function SectionTitle({
  title,
  action,
  actionLabel,
  headingLabel,
  onPress,
}: {
  title: string;
  action?: string;
  actionLabel?: string;
  headingLabel?: string;
  onPress?: () => void;
}) {
  const headingId = useId();
  return (
    <View style={styles.sectionTitle}>
      <Text
        nativeID={headingId}
        role="heading"
        aria-level={2}
        accessibilityLabel={headingLabel}
        style={styles.heading}
      >
        {title}
      </Text>
      {action && (
        <Pressable
          role="button"
          accessibilityLabel={Platform.OS === 'web' ? action : (actionLabel ?? action)}
          aria-describedby={headingId}
          onPress={onPress}
          style={styles.action}
        >
          <Text style={styles.link}>{action}</Text>
        </Pressable>
      )}
    </View>
  );
}

export function HomeScreen(props: {
  api: ClientApi;
  locale: Locale;
  t: Dictionary;
  recent: RecentSalon[];
  onSearch: (specialty?: Specialty, query?: string) => void;
  onOpen: (salon: RecentSalon) => void;
  onClear: () => void;
  clearFailed?: boolean;
  onOpenNow: (query?: string) => void;
  onBestRated: (query?: string) => void;
  visible: boolean;
  active: boolean;
  /** The client's own card above the categories: the nearest visit. */
  visit?: ReactNode;
}) {
  const large = useLargeText();
  const { api, locale, t, recent, visible } = props;
  const words = homeWords(locale);
  const [recommended, setRecommended] = useState<DirectorySalon[]>([]);
  const [openCount, setOpenCount] = useState(0);
  const [nearby, setNearby] = useState<DirectorySalon[]>([]);
  const [district, setDistrict] = useState<string | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  const city = manual?.split(', ')[0];
  const search = (specialty?: Specialty) => props.onSearch(specialty, city);
  const [located, setLocated] = useState(false);
  const [popup, setPopup] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const nearbyCity = nearby[0]?.city;
  const gps = located
    ? district ||
      (Platform.OS === 'web' && hasPlaceName(nearbyCity) && nearbyCity.trim()) ||
      t.catalog.near
    : null;
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  // The connection is back: what it kept from loading is asked for again.
  const { offline } = useVisitMemory(api);
  const [wasOffline, setWasOffline] = useState(offline);
  if (wasOffline !== offline) {
    setWasOffline(offline);
    if (!offline && failure) setAttempt(attempt + 1);
  }
  const [favorites, setFavorites] = useState<string[] | null>(null);
  const pending = useRef(new Set<string>());
  const [saving, setSaving] = useState<string[]>([]);
  const [favoriteAttempt, setFavoriteAttempt] = useState(0);
  const [favoriteFailure, setFavoriteFailure] = useState('');
  const signedIn = api.signedIn;
  const [loadedLocale, setLoadedLocale] = useState<Locale>();
  // Switching tabs keeps the same directory read alive. Only publish it on the home tab.
  const deferred = useRef<(() => void) | null>(null);
  const publish = useEffectEvent((apply: () => void) => {
    if (visible) apply();
    else deferred.current = apply;
  });
  useEffect(() => {
    if (!visible) return;
    deferred.current?.();
    deferred.current = null;
  }, [visible]);
  const refreshLocation = useCallback(() => setRefresh((n) => n + 1), []);
  const suggestions = useMemo(() => {
    const local =
      !located && !manual ? recommended.filter((s) => placesFor(s).includes(fallbackCity)) : [];
    return local.length ? local : recommended;
  }, [located, manual, recommended]);
  const hasRecommended = suggestions.length > 0;
  const ranked = suggestions.filter((s) => s.rating != null && s.reviewCount > 0);
  useEffect(() => {
    const controller = new AbortController();
    setLoadedLocale(undefined);
    setFailure('');
    setRecommended((old) => (old.length ? [] : old));
    setOpenCount(0);
    const q = manual?.split(', ').at(-1);
    withNetworkTimeout(
      api.directory(
        { bestRated: true, q, pageSize: manual ? 50 : 6 },
        { locale, signal: controller.signal, refresh: attempt > 0 },
      ),
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        publish(() => {
          try {
            setOpenCount(res.openNowCount);
            const items = homeSalons(res.items);
            const list = manual ? items.filter((s) => placesFor(s).includes(manual)) : items;
            setRecommended(list.slice(0, 6));
          } catch (err) {
            setFailure(errorText(err, t));
          }
          setLoadedLocale(locale);
        });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        controller.abort();
        publish(() => {
          setFailure(errorText(err, t));
          setLoadedLocale(locale);
        });
      });
    return () => {
      controller.abort();
      deferred.current = null;
    };
  }, [api, locale, t, attempt, manual]);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshLocation();
    });
    async function load() {
      const place = await homePosition();
      if (controller.signal.aborted) return;
      setLocated(!!place);
      setDistrict(null);
      void homeDistrict(place).then((name) => {
        if (!controller.signal.aborted) setDistrict(name);
      });
      setNearby((old) => (old.length ? [] : old));
      if (!place) return;
      const res = await withNetworkTimeout(
        api.directory(
          { near: place, pageSize: 4 },
          { locale, signal: controller.signal, refresh: attempt > 0 },
        ),
      );
      if (!controller.signal.aborted) setNearby(nearestSalons(homeSalons(res.items), 4));
    }
    void load().catch(() => {
      if (controller.signal.aborted) return;
      controller.abort();
      setNearby((old) => (old.length ? [] : old));
    });
    return () => {
      controller.abort();
      subscription.remove();
    };
  }, [api, locale, visible, refresh, refreshLocation, attempt]);
  const recentDetails = useRecentDetails(
    api,
    locale,
    visible && loadedLocale === locale,
    recent,
    recommended,
    nearby,
  );
  useEffect(() => {
    const requests = new Set<string>();
    pending.current = requests;
    setSaving((old) => (old.length ? [] : old));
    setFavorites(null);
    setFavoriteFailure('');
    if (signedIn && visible && hasRecommended)
      withNetworkTimeout(api.favorites())
        .then((res) => {
          if (pending.current === requests && api.signedIn)
            setFavorites(res.items.map((s) => s.slug));
        })
        .catch((err) => {
          if (pending.current === requests) setFavoriteFailure(favoriteErrorText(api, err, t));
        });
    return () => {
      pending.current = new Set();
    };
  }, [api, signedIn, visible, hasRecommended, t, favoriteAttempt]);
  const toggleFavorite = useCallback(
    async (slug: string, saved: boolean) => {
      const requests = pending.current;
      if (!api.signedIn || requests.has(slug)) return;
      requests.add(slug);
      setSaving([...requests]);
      setFavoriteFailure('');
      try {
        try {
          await changeFavorite(api, slug, saved);
        } catch (error) {
          if (error instanceof ApiError || !api.signedIn || pending.current !== requests)
            throw error;
          // Only reconcile this heart: other salons may still be saving.
          const { items } = await withNetworkTimeout(api.favorites());
          const next = items.some((item) => item.slug === slug);
          if (next === saved) throw error;
        }
        if (pending.current !== requests || !api.signedIn) return;
        setFavorites(
          (current) =>
            current &&
            (saved ? current.filter((s) => s !== slug) : [...new Set([...current, slug])]),
        );
      } catch (err) {
        if (pending.current === requests) setFavoriteFailure(favoriteErrorText(api, err, t));
      } finally {
        requests.delete(slug);
        if (pending.current === requests) setSaving([...requests]);
      }
    },
    [api, t],
  );
  function cards(items: RecentSalon[], variant: 'recommended' | 'recent' | 'ranked' | 'nearby') {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {items.map((salon) => {
          const details =
            variant === 'recent'
              ? (recommended.find((s) => s.slug === salon.slug) ??
                nearby.find((s) => s.slug === salon.slug) ??
                recentDetails.get(salon.name)?.find((s) => s.slug === salon.slug))
              : (salon as DirectorySalon);
          return (
            <SalonCard
              key={salon.slug}
              salon={salon}
              details={details}
              variant={variant}
              t={t}
              locale={locale}
              onOpen={props.onOpen}
              saved={
                variant === 'recommended' ? (favorites?.includes(salon.slug) ?? false) : undefined
              }
              saving={
                variant === 'recommended' && (favorites === null || saving.includes(salon.slug))
              }
              favoriteHint={signedIn ? undefined : t.discovery.emailCode}
              toggle={variant === 'recommended' && favorites ? toggleFavorite : undefined}
            />
          );
        })}
      </ScrollView>
    );
  }
  if (!props.active) return null;
  return (
    <ScrollView style={popup && styles.blur} contentContainerStyle={styles.screen}>
      <Pressable
        role="button"
        accessibilityLabel={words.search}
        onPress={() => search()}
        style={[
          styles.search,
          large && { flexDirection: 'column', paddingHorizontal: 14, paddingVertical: 12 },
        ]}
      >
        <HomeIcon name="search" size={22} />
        <Text style={styles.hint}>{words.search}</Text>
        <Text
          style={[
            styles.searchButton,
            large && { marginLeft: 0, maxWidth: '100%', textAlign: 'center' },
          ]}
        >
          {t.catalog.searchGo}
        </Text>
      </Pressable>
      <View role="group" accessibilityLabel={words.location} style={styles.location}>
        <LocationPill
          api={api}
          locale={locale}
          t={t}
          name={manual ?? gps ?? fallbackCity}
          gps={gps}
          manual={!!manual}
          onSelect={setManual}
          onRefresh={refreshLocation}
          onOpenChange={setPopup}
        />
      </View>
      {props.visit}
      <HomeCategories t={t} onSearch={search} />
      {!manual && nearby.length > 0 && (
        <View style={styles.section}>
          <SectionTitle title={t.catalog.near} />
          {cards(nearby, 'nearby')}
        </View>
      )}
      <View role="group" aria-label={t.discovery.recommended} style={styles.section}>
        <SectionTitle title={t.discovery.recommended} />
        {failure ? (
          <>
            <ErrorText>{failure}</ErrorText>
            <Button label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
          </>
        ) : loadedLocale !== locale ? (
          <Text style={{ color: colors.plain }} role="status" aria-live="polite">
            {t.loading}
          </Text>
        ) : !hasRecommended ? (
          <Text style={{ color: colors.plain }} role="status" aria-live="polite">
            {t.discovery.noRecommendations}
          </Text>
        ) : (
          cards(suggestions, 'recommended')
        )}
        {!!favoriteFailure && <ErrorText>{favoriteFailure}</ErrorText>}
        {!!favoriteFailure && !favorites && (
          <Button label={t.retry} onPress={() => setFavoriteAttempt((n) => n + 1)} />
        )}
      </View>
      {recent.length > 0 && (
        <View role="group" aria-label={t.catalog.recent} style={styles.section}>
          <SectionTitle
            title={t.catalog.recent}
            action={t.catalog.clearLanguages}
            actionLabel={`${t.catalog.clearLanguages}: ${t.catalog.recent}`}
            onPress={props.onClear}
          />
          {props.clearFailed && <ErrorText>{t.error.generic}</ErrorText>}
          {cards(recent, 'recent')}
        </View>
      )}
      {ranked.length > 0 && (
        <View style={styles.section}>
          <SectionTitle
            headingLabel={words.best}
            actionLabel={`${t.catalog.allKinds}: ${words.best}`}
            title={'★ ' + words.best}
            action={t.catalog.allKinds + ' ›'}
            onPress={() => props.onBestRated(city)}
          />
          {cards(ranked, 'ranked')}
        </View>
      )}
      {openCount > 0 && (
        <Button
          kind="link"
          label={t.catalog.openNow + ' (' + openCount + ')'}
          onPress={() => props.onOpenNow(city)}
        />
      )}
    </ScrollView>
  );
}
const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 20 },
  section: { gap: 10 },
  row: { flexDirection: 'row', gap: 12 },
  sectionTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 8,
  },
  heading: { flexShrink: 1, fontSize: 21, fontWeight: '700', color: colors.ink },
  action: { maxWidth: '100%', justifyContent: 'center' },
  link: { color: colors.ink, fontWeight: '600' },
  location: { marginTop: -14, marginBottom: -8 },
  blur: { filter: 'blur(2px)' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 14,
    paddingRight: 5,
    paddingVertical: 5,
    borderRadius: 28,
    backgroundColor: colors.card,
    boxShadow: '0px 2px 6px rgba(0,0,0,0.12)',
  },
  hint: { flexShrink: 1, fontSize: 15, color: colors.muted },
  searchButton: {
    flexShrink: 0,
    marginLeft: 'auto',
    backgroundColor: colors.accent,
    color: colors.onAccent,
    fontWeight: '700',
    borderRadius: 24,
    paddingHorizontal: 14,
    paddingVertical: 10,
    overflow: 'hidden',
  },
}));
