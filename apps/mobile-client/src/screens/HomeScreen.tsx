import { useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ClientApi, DirectorySalon, Locale, Specialty } from '../api';
import { API_URL } from '../config';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { clientLocation } from '../clientLocation';
import { nearestSalons } from '../location';
import type { RecentSalon } from '../recent';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { HomeCategories } from './home/HomeCategories';
import { HomeIcon } from './home/HomeIcon';
import { HomeSalonCard } from './home/HomeSalonCard';
import { homeDistrict } from './home/homeDistrict';
import { homeWords } from './homeWords';

function SectionTitle({
  title,
  action,
  onPress,
}: {
  title: string;
  action?: string;
  onPress?: () => void;
}) {
  return (
    <View style={styles.sectionTitle}>
      <Text role="heading" aria-level={2} style={styles.heading}>
        {title}
      </Text>
      {action && (
        <Pressable role="button" onPress={onPress} style={styles.action}>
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
  onSearch: (specialty?: Specialty) => void;
  onOpen: (salon: RecentSalon) => void;
  onClear: () => void;
  onOpenNow: () => void;
  onBestRated: () => void;
  visible: boolean;
  active: boolean;
  onShop: () => void;
}) {
  const { api, locale, t, recent, visible } = props;
  const words = homeWords(locale);
  const [recommended, setRecommended] = useState<DirectorySalon[]>([]);
  const [openCount, setOpenCount] = useState(0);
  const [nearby, setNearby] = useState<DirectorySalon[]>([]);
  const [district, setDistrict] = useState<string | null>(null);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [recentDetails, setRecentDetails] = useState<DirectorySalon[]>([]);
  const [photos, setPhotos] = useState<string[]>([]);
  const [favorites, setFavorites] = useState<string[] | null>(null);
  const pending = useRef(new Set<string>());
  const [saving, setSaving] = useState<string[]>([]);
  const [favoriteFailure, setFavoriteFailure] = useState('');
  const signedIn = api.signedIn;
  const [loadedLocale, setLoadedLocale] = useState<Locale>();
  const hasRecommended = recommended.length > 0;
  useEffect(() => {
    const controller = new AbortController();
    setFailure('');
    api
      .directory(
        { bestRated: true, pageSize: 6 },
        { locale, signal: controller.signal, refresh: attempt > 0 },
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setRecommended(res.items ?? []);
          setLoadedLocale(locale);
          setOpenCount(res.openNowCount);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setRecommended([]);
          setFailure(errorText(err, t));
          setLoadedLocale(locale);
        }
      });
    return () => controller.abort();
  }, [api, locale, t, attempt]);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    async function load() {
      const place = await clientLocation(false);
      if (controller.signal.aborted) return;
      void homeDistrict(place).then((name) => {
        if (!controller.signal.aborted) setDistrict(name);
      });
      if (!place) {
        setNearby([]);
        return;
      }
      const res = await api.directory(
        { near: place, pageSize: 4 },
        { locale, signal: controller.signal },
      );
      if (!controller.signal.aborted) setNearby(nearestSalons(res.items, 4));
    }
    void load().catch(() => undefined);
    return () => controller.abort();
  }, [api, locale, visible]);
  useEffect(() => {
    const controller = new AbortController();
    if (loadedLocale !== locale) return;
    // Device history contains only names and slugs. Keep it usable when a salon goes offline.
    const missing = recent.filter((s) => !recommended.some((item) => item.slug === s.slug));
    void Promise.all(
      missing
        .map(async (salon) => {
          const list = await api.directory(
            { q: salon.name },
            { locale, signal: controller.signal },
          );
          return list.items.find((item) => item.slug === salon.slug);
        })
        .map((request) => request.catch(() => undefined)),
    ).then((items) => {
      if (!controller.signal.aborted)
        setRecentDetails(items.filter((s): s is DirectorySalon => !!s));
    });
    return () => controller.abort();
  }, [api, locale, recent, recommended, loadedLocale]);
  useEffect(() => {
    let live = true;
    api
      .shop()
      .then((res) => {
        if (live)
          setPhotos(res.products.flatMap((p) => (p.photoId ? [p.photoId] : [])).slice(0, 3));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api]);
  useEffect(() => {
    let live = true;
    setFavorites(null);
    setFavoriteFailure('');
    if (signedIn && visible && hasRecommended)
      api
        .favorites()
        .then((res) => {
          if (live) setFavorites(res.items.map((s) => s.slug));
        })
        .catch((err) => {
          if (live) setFavoriteFailure(errorText(err, t));
        });
    return () => {
      live = false;
    };
  }, [api, signedIn, visible, hasRecommended, t]);
  async function toggleFavorite(slug: string) {
    if (!favorites || pending.current.has(slug)) return;
    pending.current.add(slug);
    setSaving([...pending.current]);
    setFavoriteFailure('');
    const saved = favorites.includes(slug);
    try {
      if (saved) await api.removeFavorite(slug);
      else await api.addFavorite(slug);
      setFavorites(
        (current) =>
          current && (saved ? current.filter((s) => s !== slug) : [...new Set([...current, slug])]),
      );
    } catch (err) {
      setFavoriteFailure(errorText(err, t));
    } finally {
      pending.current.delete(slug);
      setSaving([...pending.current]);
    }
  }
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
              ? [...recommended, ...nearby, ...recentDetails].find((s) => s.slug === salon.slug)
              : (salon as DirectorySalon);
          return (
            <HomeSalonCard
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
              saving={favorites === null || saving.includes(salon.slug)}
              favoriteHint={signedIn ? undefined : t.discovery.emailCode}
              onFavorite={() => void toggleFavorite(salon.slug)}
            />
          );
        })}
      </ScrollView>
    );
  }
  if (!props.active) return null;
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View
        accessible
        role="group"
        accessibilityLabel={district ? words.location + ', ' + district : words.location}
        style={styles.location}
      >
        <HomeIcon name="location" size={18} />
        <Text style={styles.locationText}>{district || words.location}</Text>
        <Text aria-hidden>⌄</Text>
      </View>
      <Pressable
        role="button"
        accessibilityLabel={words.search}
        onPress={() => props.onSearch()}
        style={styles.search}
      >
        <HomeIcon name="search" size={22} />
        <Text style={styles.hint}>{words.search}</Text>
        <Text style={styles.searchButton}>{t.catalog.searchGo}</Text>
      </Pressable>
      <HomeCategories t={t} onSearch={props.onSearch} />
      <View role="group" aria-label={t.discovery.recommended} style={styles.section}>
        <SectionTitle title={t.discovery.recommended} />
        {failure ? (
          <>
            <ErrorText>{failure}</ErrorText>
            <Button label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
          </>
        ) : (
          cards(recommended, 'recommended')
        )}
        {!!favoriteFailure && <ErrorText>{favoriteFailure}</ErrorText>}
      </View>
      {recent.length > 0 && (
        <View role="group" aria-label={t.catalog.recent} style={styles.section}>
          <SectionTitle
            title={t.catalog.recent}
            action={t.catalog.clearLanguages}
            onPress={props.onClear}
          />
          {cards(recent, 'recent')}
        </View>
      )}
      <View style={styles.section}>
        <SectionTitle
          title={'★ ' + words.best}
          action={t.catalog.allKinds + ' ›'}
          onPress={props.onBestRated}
        />
        {cards(
          recommended.filter((s) => s.rating != null && s.reviewCount > 0),
          'ranked',
        )}
      </View>
      <View style={styles.section}>
        <SectionTitle title={t.shop.title} />
        <Pressable
          role="button"
          accessibilityLabel={words.cosmetics + ', ' + t.shipping.pickup}
          onPress={props.onShop}
          style={styles.shop}
        >
          {photos.length > 0 && (
            <View style={styles.row}>
              {photos.map((id, i) => (
                <Image
                  key={id + i}
                  accessible={false}
                  style={styles.thumb}
                  source={{ uri: API_URL + '/v1/public/photos/' + id }}
                />
              ))}
            </View>
          )}
          <View style={styles.shopLine}>
            <View style={styles.shopCopy}>
              <Text style={styles.shopName}>{words.cosmetics}</Text>
              <Text style={styles.hint}>{t.shipping.pickup}</Text>
            </View>
            <View style={styles.arrow}>
              <Text style={styles.arrowText}>→</Text>
            </View>
          </View>
        </Pressable>
      </View>
      {nearby.length > 0 && (
        <View style={styles.section}>
          <SectionTitle title={t.catalog.near} />
          {cards(nearby, 'nearby')}
        </View>
      )}
      {openCount > 0 && (
        <Button
          kind="link"
          label={t.catalog.openNow + ' (' + openCount + ')'}
          onPress={props.onOpenNow}
        />
      )}
    </ScrollView>
  );
}
const styles = StyleSheet.create({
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
  action: { justifyContent: 'center' },
  link: { color: colors.ink, fontWeight: '600' },
  location: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  locationText: { flexShrink: 1, fontSize: 15, fontWeight: '600', color: colors.ink },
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
    marginLeft: 'auto',
    backgroundColor: colors.ink,
    color: colors.card,
    fontWeight: '700',
    borderRadius: 24,
    paddingHorizontal: 14,
    paddingVertical: 10,
    overflow: 'hidden',
  },
  shop: { backgroundColor: colors.card, padding: 15, borderRadius: 16, gap: 12 },
  shopLine: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  shopCopy: { flex: 1, gap: 4 },
  shopName: { fontWeight: '700', fontSize: 17, color: colors.ink },
  arrow: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
  },
  arrowText: { color: colors.card, fontSize: 22 },
  thumb: { width: 52, height: 52, borderRadius: 10, backgroundColor: colors.soft },
});
