import { useLargeText } from './useLargeText';
import { ServiceCard } from './ServiceCard';
import { changeFavorite, favoriteFailure } from './FavoritesView';
import { Heart } from './search/parts';
import { useFavoriteSpecialists } from '../favoriteSpecialists';
import { searchWords } from '../locales/searchWords';
import { cardSkills, skillNames } from '../offers';
import { SalonShop } from './SalonShop';
import { staffLanguageCodes } from '../staffLanguageCodes';
import { SalonAction } from './SalonAction';
import { SalonTabs } from './SalonTabs';
import { visibleTab, type Tab } from './salonSections';
import { SalonTierRow } from './SalonTierRow';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  Linking,
  Platform,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  ApiError,
  bookingUrl,
  type ClientApi,
  type DirectorySalon,
  type Locale,
  type PublicLocation,
} from '../api';
import { catalogLanguagesStore } from '../storage';
import { useSalonMarket } from '../clientMarket';
import { MarketAddress } from './MarketAddress';
import { ProductView } from './ShopScreen';
import { baseName, recentReads, salonShopProduct } from '../shop';
import { withNetworkTimeout } from '../withNetworkTimeout';
import type { ClientAppointmentList } from '../api';
import { API_URL, WEB_URL } from '../config';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { speakersFirst } from '../booking';
import { reportStep } from '../bookingFunnel';
import { ratingText } from '../format';
import {
  addressText,
  directionsUrl,
  openingRows,
  openStatus,
  openStatusText,
  salonNow,
  serviceGroups,
  specialtyText,
} from '../salon';
import { subscribeToClock, useCurrentMinute } from '../OpenNow';
import { QrView } from '../QrView';
import type { BookingPreset } from '../booking';
import { shareMessage, shareSalon } from '../share';
import { shareTools } from './shareTools';
import { specialistWords } from './specialistWords';
import { NearestTime } from './NearestTime';
import { useSalonDistance } from './SalonDistance';
import { NearbySalons } from './NearbySalons';
import { hasPhotoUrl, PhotoThumbnail, StaffPortfolio } from '../SalonPhotos';
import { ReportButton } from '../ReportButton';
import { SalonReviews } from './SalonReviews';
import { VoucherCheck } from './VoucherCheck';
import { buyWords } from './voucher/buyWords';
import type { VoucherSalon } from '../voucherBuy';
import { SalonMap } from '../SalonMap';
import { hasCoordinates } from '../location';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { formatPhone } from '../phone';
import { accentFill, BrandContext, themedStyles, useBranded } from '../theme';

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * A salon's page: photos, address, languages, description, opening hours, price list and
 * specialists. "Book" starts the booking in the app. A signed-in client can save the salon to
 * "Favourites" (and take it off). Task 212: the salon's reviews at the bottom; task 401: the other
 * salons nearby after them.
 */
export function SalonScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  slug: string;
  name: string;
  onBack: () => void;
  onBook: (salon: PublicLocation, preset?: BookingPreset) => void;
  /** Signed in: the "Add to favourites" button is shown. */
  signedIn: boolean;
  onBonuses: () => void;
  /** "Bon podarunkowy" under the services: only where the salon sells vouchers in the app. */
  onBuyVoucher: (salon: VoucherSalon) => void;
  /** The salon was saved or removed: "Favourites" in "My visits" reloads. */
  onFavoriteChanged: () => void;
  /** Task 401: a salon from "Inne salony w pobliżu" was tapped. */
  onOpenSalon: (salon: DirectorySalon) => void;
  /** "Zobacz profil": the specialist's own page. */
  onOpenSpecialist?: (who: string, name: string) => void;
  /** Task 402: the salon's page opened — for "Ostatnio oglądane". */
  onViewed?: (salon: { slug: string; name: string }) => void;
}) {
  const large = useLargeText();
  const [salon, setSalon] = useState<PublicLocation | null>(null);
  const styles = useBranded(sheet, salon?.brandColor);
  const body = large ? styles.largeBody : styles.body;
  const { api, t, locale, signedIn, onFavoriteChanged } = props;
  // Task 120: "Wolne dziś" — who can still be booked today.
  const [availability, setAvailability] = useState<{ date: string; ids: Set<string> } | null>(null);
  // Only re-render the price list when the salon's local date changes.
  const currentDate = () =>
    salon && availability ? salonNow(Date.now(), salon.timezone).date : null;
  const today = useSyncExternalStore(subscribeToClock, currentDate, currentDate);
  const teamId = useId();
  const freeToday = availability?.date === today ? availability.ids : null;
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [products, setProducts] = useState<Awaited<ReturnType<ClientApi['salonProducts']>> | null>(
    null,
  );
  const [productId, setProductId] = useState<string | null>(null);
  const [shopAttempt, setShopAttempt] = useState(0);
  const visitReads = useMemo(() => recentReads<ClientAppointmentList>(), [api, signedIn]);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const selectedSection = useRef<Tab | null>(null);
  const positions = useRef<Partial<Record<Tab, number>>>({});
  const sections = useRef<Partial<Record<Tab, ComponentRef<typeof View> | null>>>({});
  const offset = (tab: Tab) => {
    if (tab === 'shop' && !hasShop) return undefined;
    // Web layout callbacks report size changes, but a preceding section may move this one.
    if (Platform.OS === 'web') return (sections.current[tab] as HTMLElement | null)?.offsetTop;
    return positions.current[tab];
  };
  const tabHeight = useRef(0);
  const [activeTab, setActiveTab] = useState<Tab>('services');
  const [category, setCategory] = useState<string | null | undefined>(undefined);
  const [allServices, setAllServices] = useState(false);
  const [directorySalon, setDirectorySalon] = useState<DirectorySalon | null>(null);
  useEffect(() => {
    setDirectorySalon(null);
    if (!salon) return;
    const controller = new AbortController();
    void api
      .directory({ q: salon.name }, { locale, signal: controller.signal })
      .then((page) => {
        if (!controller.signal.aborted)
          setDirectorySalon(page.items.find((s) => s.slug === salon.slug) ?? null);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, salon, locale]);

  const distance = useSalonDistance(directorySalon, locale);

  // null = not known yet (or not signed in): no button.
  const [saved, setSaved] = useState<boolean | null>(null);
  const savingFavorite = useRef<symbol | null>(null);
  const [saving, setSaving] = useState(false);
  const [favoriteError, setFavoriteError] = useState('');
  const [shareInfo, setShareInfo] = useState('');
  // Task 357: the salon's QR code for a friend standing next to you.
  const [shareFromHeader, setShareFromHeader] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  useEffect(() => {
    setCategory(undefined);
    setAllServices(false);
    selectedSection.current = null;
    setActiveTab('services');
    setShareInfo('');
    setQrOpen(false);
  }, [props.slug]);
  const tRef = useRef(t);
  tRef.current = t;
  const viewedRef = useRef(props.onViewed);
  viewedRef.current = props.onViewed;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const slug = props.slug;
    const options = { locale, signal, refresh: attempt > 0 };
    setSalon(null);
    setAvailability(null);
    setError('');

    void api
      .freeToday(slug, options)
      .then((res) => {
        if (!signal.aborted) setAvailability({ date: res.date, ids: new Set(res.staffIds) });
      })
      .catch(() => undefined);

    void withNetworkTimeout(Promise.all([api.salon(slug, options), catalogLanguagesStore.get()]))
      .then(([loaded, chosen]) => {
        if (signal.aborted) return;
        if (
          !hasText(loaded?.slug) ||
          loaded.slug.toLowerCase() !== slug.toLowerCase() ||
          !hasText(loaded.name) ||
          !Array.isArray(loaded.services) ||
          !loaded.services.every((service) => hasText(service?.id) && hasText(service.name)) ||
          !Array.isArray(loaded.staff) ||
          !loaded.staff.every((member) => hasText(member?.id) && hasText(member.displayName)) ||
          !Array.isArray(loaded.categories) ||
          !Array.isArray(loaded.languages)
        )
          throw new ApiError(502, 'Incomplete salon response');
        setSalon({ ...loaded, staff: speakersFirst(loaded.staff, chosen) });
        viewedRef.current?.({ slug: loaded.slug, name: loaded.name });
        reportStep(api, loaded.slug, 'salon_opened');
      })
      .catch((e: unknown) => {
        if (signal.aborted) return;
        controller.abort();
        setError(errorText(e, tRef.current));
      });
    return () => controller.abort();
  }, [api, props.slug, locale, attempt]);

  const { country, choose, ready } = useSalonMarket(true);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setProducts(null);
    void withNetworkTimeout(api.salonProducts(props.slug, controller.signal, country))
      .then((list) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(list?.products)) throw new TypeError('Incomplete salon products');
        setProducts(list);
      })
      // The shop is an extra on this page: without an answer it is simply not shown.
      .catch(() => {});
    return () => controller.abort();
  }, [api, props.slug, shopAttempt, ready, country]);

  const hasShop = choose || !!products?.products.length;

  const [favoriteAttempt, setFavoriteAttempt] = useState(0);
  useEffect(() => {
    setSaving(false);
    setSaved(null);
    setFavoriteError('');
    if (!signedIn) return;
    let live = true;
    withNetworkTimeout(api.favorites())
      .then((list) => live && setSaved(list.items.some((s) => s.slug === props.slug)))
      .catch((error) => {
        if (live) setFavoriteError(favoriteFailure(api, error, tRef.current));
      });
    return () => {
      live = false;
      savingFavorite.current = null;
    };
  }, [api, signedIn, props.slug, favoriteAttempt]);

  const toggleFavorite = useCallback(async () => {
    if (saved === null || savingFavorite.current) return;
    const request = Symbol();
    savingFavorite.current = request;
    setSaving(true);
    setFavoriteError('');
    try {
      await changeFavorite(api, props.slug, saved);
      if (savingFavorite.current === request) setSaved(!saved);
      onFavoriteChanged();
    } catch (e) {
      if (savingFavorite.current === request)
        setFavoriteError(favoriteFailure(api, e, tRef.current));
    } finally {
      if (savingFavorite.current === request) {
        savingFavorite.current = null;
        setSaving(false);
      }
    }
  }, [api, saved, props.slug, onFavoriteChanged]);

  const [peopleError, setPeopleError] = useState('');
  const people = useFavoriteSpecialists(api, signedIn, (e) =>
    setPeopleError(favoriteFailure(api, e, tRef.current)),
  );

  // Task 151: "Poleć salon" — the booking link in the phone's share sheet (or copied on the web).
  const reportPhoto = useCallback(
    (photoId: string) => (
      <ReportButton key={photoId} api={api} t={t} locale={locale} about={{ photoId }} />
    ),
    [api, t, locale],
  );

  const share = useCallback(async () => {
    if (!salon) return;
    const url = bookingUrl(WEB_URL, locale, salon.slug);
    const content = shareMessage(t.salon.shareText, salon.name, url);
    const result = await shareSalon(content, shareTools());
    if (result === 'copied') setShareInfo(t.salon.copied);
    else if (result === 'failed') setShareInfo(t.salon.shareFailed.replace('{url}', url));
    else setShareInfo('');
  }, [salon, locale, t]);

  const back = <Button kind="link" label={t.salon.back} onPress={props.onBack} />;
  if (!salon) {
    return (
      <View style={styles.screen}>
        <View style={styles.top}>{back}</View>
        <Heading>{props.name}</Heading>
        {error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Button
              kind="secondary"
              label={t.retry}
              onPress={() => setAttempt((value) => value + 1)}
            />
          </>
        ) : (
          <ActivityIndicator
            accessibilityLabel={props.name || t.salon.about}
            style={{ marginTop: 24 }}
            color={colors.ink}
          />
        )}
      </View>
    );
  }

  const openProduct = () => {
    const product = products?.products.find((item) => item.id === productId);
    if (!products || !product) return null;
    const detail = salonShopProduct(salon, products, product);
    if (product.variantLabel && product.catalogProductId) {
      detail.name = baseName(product.name, product.variantLabel);
      detail.offers = products.products
        .filter((row) => row.catalogProductId === product.catalogProductId && row.variantLabel)
        .flatMap((row) => salonShopProduct(salon, products, row).offers);
    }
    return (
      <ProductView
        api={api}
        signedIn={signedIn}
        t={t}
        locale={locale}
        product={detail}
        visitReads={visitReads}
        backLabel={t.salon.back}
        onBack={() => setProductId(null)}
        onOrdered={() => {
          setProductId(null);
          setShopAttempt((n) => n + 1);
        }}
        onBookWith={(_, id) => props.onBook(salon, { productIds: [id] })}
        onSoldOut={(_, id) =>
          setProducts(
            (current) =>
              current && {
                ...current,
                products: current.products.map((item) =>
                  item.id === id ? { ...item, available: false } : item,
                ),
              },
          )
        }
      />
    );
  };
  const productPage = openProduct();

  const groups = serviceGroups(salon);
  const address = addressText(salon);
  const labels = {
    services: t.salon.servicesTab,
    ...(hasShop ? { shop: t.shop.title } : {}),
    team: t.salon.teamTab,
    reviews: t.salonReviews.title,
    about: t.salon.about,
  };
  const rating =
    directorySalon?.rating != null ? ratingText(directorySalon, t.catalog.rating, locale) : null;
  const kinds = (
    directorySalon?.specialties ??
    Array.from(new Set(salon.staff.flatMap((member) => member.specialties ?? [])))
  )
    .map((kind) => t.specialty[kind])
    .join(', ');
  const matching = groups.filter((g) => category === undefined || category === g.id);
  const shown = new Set(
    matching
      .flatMap((g) => g.services)
      .slice(0, allServices ? undefined : 9)
      .map((s) => s.id),
  );
  const selectTab = (tab: Tab) => {
    Keyboard.dismiss();
    selectedSection.current = tab;
    setActiveTab(tab);
    scroll.current?.scrollTo({
      y: Math.max(0, (offset(tab) ?? 0) - tabHeight.current),
      animated: false,
    });
  };
  const sectionLayout =
    (tab: Tab) =>
    ({ nativeEvent }: import('react-native').LayoutChangeEvent) => {
      positions.current[tab] = nativeEvent.layout.y;
    };
  const icon = (label: string, symbol: string, press: () => void, disabled = false) => (
    <Pressable
      role="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={press}
      style={[styles.circle, large && { width: 60, height: 60, borderRadius: 30 }]}
    >
      <Text style={styles.icon}>{symbol}</Text>
    </Pressable>
  );
  const page = (
    // Under an open product the page keeps its place.
    <View style={{ flex: 1, display: productPage ? 'none' : 'flex' }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
        ref={scroll}
        style={{ flex: 1 }}
        stickyHeaderIndices={[1]}
        scrollEventThrottle={32}
        onScroll={(e) => {
          const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
          const selected = selectedSection.current;
          if (selected) {
            // Short sections near the end cannot always reach the sticky tab bar.
            const target = Math.max(
              0,
              Math.min(
                (offset(selected) ?? 0) - tabHeight.current,
                contentSize.height - layoutMeasurement.height,
              ),
            );
            if (Math.abs(contentOffset.y - target) <= 2) return;
            selectedSection.current = null;
          }
          const end = contentSize.height - layoutMeasurement.height;
          setActiveTab(
            visibleTab(
              contentOffset.y + tabHeight.current,
              end > 0 && contentOffset.y >= end - 2,
              offset,
            ),
          );
        }}
      >
        <View>
          <View style={{ minHeight: 66, backgroundColor: colors.soft }}>
            <SalonGallery
              key={salon.slug}
              salon={salon}
              unavailable={t.salon.photoUnavailable}
              report={reportPhoto}
            />
            <View
              pointerEvents="box-none"
              style={[
                styles.actions,
                large && {
                  position: 'relative',
                  left: 0,
                  right: 0,
                  top: 0,
                  paddingHorizontal: 12,
                  paddingTop: 10,
                  paddingBottom: 24,
                },
              ]}
            >
              {icon(t.salon.back, '‹', props.onBack)}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {icon(t.salon.shareSalon, '↗', () => {
                  setShareFromHeader(true);
                  void share();
                })}
                {saved === true ? (
                  <Pressable
                    role="button"
                    aria-pressed
                    accessibilityLabel={t.favorites.remove}
                    disabled={saving}
                    onPress={toggleFavorite}
                    style={[styles.saved, large && { maxWidth: 150 }]}
                  >
                    <Text style={styles.small}>{t.favorites.saved}</Text>
                  </Pressable>
                ) : saved === false ? (
                  icon(t.favorites.add, '♡', toggleFavorite, saving)
                ) : null}
              </View>
            </View>
          </View>
          <View style={styles.header}>
            <Heading>{salon.name}</Heading>
            {rating || distance ? (
              <Text style={body}>{[rating, distance].filter(Boolean).join(' · ')}</Text>
            ) : null}
            <View style={styles.place}>
              {salon.todayHours && <SalonStatus salon={salon} t={t} locale={locale} />}
              {address ? (
                <Text style={large ? styles.largeText : styles.text}>{address}</Text>
              ) : null}
            </View>
            {signedIn && salon.loyaltyEnabled && (
              <SalonTierRow
                large={large}
                api={api}
                slug={salon.slug}
                t={t}
                locale={locale}
                onPress={props.onBonuses}
              />
            )}
            <NearestTime
              api={api}
              t={t}
              locale={locale}
              salon={salon}
              onBook={(preset) => props.onBook(salon, preset)}
            />
            {!!favoriteError && <ErrorText>{favoriteError}</ErrorText>}
            {!!favoriteError && saved === null && (
              <Button label={t.retry} onPress={() => setFavoriteAttempt((n) => n + 1)} />
            )}
            {!!shareInfo && shareFromHeader && (
              <Text style={{ color: colors.plain }} role="status">
                {shareInfo}
              </Text>
            )}
          </View>
        </View>
        <SalonTabs
          key={locale}
          active={activeTab}
          labels={labels}
          onSelect={selectTab}
          onLayout={(e) => {
            tabHeight.current = e.nativeEvent.layout.height;
          }}
        />
        <View
          style={styles.block}
          ref={(node) => {
            sections.current.services = node;
          }}
          onLayout={sectionLayout('services')}
        >
          <Section title={t.salon.services}>
            {groups.length === 0 ? (
              <Text style={large ? styles.largeText : styles.text}>{t.salon.noServices}</Text>
            ) : null}
            {salon.categories.length > 0 && (
              <View style={styles.chips}>
                {groups.map((g) => (
                  <Pressable
                    key={g.id ?? 'other'}
                    role="button"
                    aria-pressed={category === g.id}
                    style={[styles.chip, category === g.id && styles.selected]}
                    onPress={() => {
                      setCategory(category === g.id ? undefined : g.id);
                      setAllServices(false);
                    }}
                  >
                    <Text style={body}>{g.name ?? t.salon.uncategorized}</Text>
                  </Pressable>
                ))}
              </View>
            )}
            {matching.map((g) => (
              <View key={g.id ?? 'other'} style={{ gap: 6 }}>
                {g.services
                  .filter((s) => shown.has(s.id))
                  .map((s) => (
                    <ServiceCard
                      key={s.id}
                      service={s}
                      currency={salon.currency}
                      locale={locale}
                      t={t}
                      taxed={salon.plusTax?.services}
                      onPress={() => props.onBook(salon, { serviceId: s.id, chooseStaff: true })}
                    />
                  ))}
              </View>
            ))}
            {!allServices && matching.some((g) => g.services.some((s) => !shown.has(s.id))) && (
              <Button
                kind="secondary"
                label={
                  t.salon.allServices +
                  ' (' +
                  matching.reduce((n, g) => n + g.services.length, 0) +
                  ')'
                }
                onPress={() => setAllServices(true)}
              />
            )}
            {salon.voucherOffer ? (
              <Pressable
                role="button"
                accessibilityLabel={buyWords[locale].gift}
                onPress={() =>
                  props.onBuyVoucher({
                    slug: salon.slug,
                    name: salon.name,
                    currency: salon.currency,
                    offer: salon.voucherOffer!,
                  })
                }
                style={styles.voucher}
              >
                <Text style={styles.voucherText}>{buyWords[locale].gift}</Text>
                <Text aria-hidden style={styles.voucherText}>
                  ›
                </Text>
              </Pressable>
            ) : null}
          </Section>
        </View>
        {hasShop ? (
          <View
            style={styles.block}
            ref={(node) => {
              sections.current.shop = node;
            }}
            onLayout={sectionLayout('shop')}
          >
            <Section title={t.salon.shopTitle}>
              {choose ? (
                <MarketAddress t={t} locale={locale} />
              ) : products ? (
                <SalonShop
                  shop={products}
                  taxed={salon.plusTax?.products}
                  t={t}
                  locale={locale}
                  onOpen={setProductId}
                />
              ) : null}
            </Section>
          </View>
        ) : null}
        <View
          style={styles.block}
          ref={(node) => {
            sections.current.team = node;
          }}
          onLayout={sectionLayout('team')}
        >
          {salon.staff.length > 0 ? (
            <Section title={t.salon.team}>
              {peopleError ? <ErrorText>{peopleError}</ErrorText> : null}
              {salon.staff.map((m) => {
                const codes = staffLanguageCodes(m.languages, t);
                const name = codes ? m.displayName + ', ' + codes.label : m.displayName;
                const availabilityId = `${teamId}-today-${m.id}`;
                const aboutId = `${teamId}-about-${m.id}`;
                const availabilityLabel = freeToday?.has(m.id) ? t.salon.freeToday : null;
                const rating =
                  m.rating != null && m.reviewCount > 0
                    ? ratingText(m, t.catalog.rating, locale)
                    : null;
                const about = [
                  rating && ratingText(m, '★ {rating} ({n})', locale),
                  ...skillNames(cardSkills(m), searchWords[locale]),
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <View key={m.id} style={styles.member}>
                    <View style={styles.memberRow}>
                      <Pressable
                        role="button"
                        accessibilityLabel={
                          Platform.OS === 'web'
                            ? name
                            : [name, availabilityLabel, about].filter(Boolean).join(', ')
                        }
                        aria-describedby={
                          [availabilityLabel && availabilityId, about && aboutId]
                            .filter(Boolean)
                            .join(' ') || undefined
                        }
                        onPress={() => props.onBook(salon, { staffId: m.id })}
                        style={[styles.person, { flex: 1, minWidth: 0 }, large && styles.stack]}
                      >
                        <View style={{ alignItems: 'center' }}>
                          {m.photoUrl ? (
                            <Image
                              source={{ uri: `${API_URL}${m.photoUrl}` }}
                              accessibilityLabel={m.displayName}
                              style={styles.avatar}
                            />
                          ) : (
                            <View style={[styles.avatar, styles.initial]}>
                              <Text style={styles.initialText}>
                                {m.displayName.slice(0, 1).toUpperCase()}
                              </Text>
                            </View>
                          )}
                        </View>
                        <View style={large ? undefined : { flex: 1, minWidth: 0 }}>
                          <Text style={[body, { fontWeight: '700' }]}>{m.displayName}</Text>
                          {about ? (
                            <Text nativeID={aboutId} style={styles.small}>
                              {about}
                            </Text>
                          ) : null}
                          {codes && <Text style={styles.small}>{codes.text}</Text>}
                          {availabilityLabel ? (
                            <Text nativeID={availabilityId} role="note" style={styles.freeToday}>
                              ● {availabilityLabel}
                            </Text>
                          ) : null}
                          {specialtyText(m, t.specialty) ? (
                            <Text style={styles.small}>{specialtyText(m, t.specialty)}</Text>
                          ) : null}
                        </View>
                      </Pressable>
                      {people.saved ? (
                        <Heart
                          saved={people.saved.has(m.id)}
                          name={m.displayName}
                          t={t}
                          busy={people.changing === m.id}
                          onPress={() => {
                            setPeopleError('');
                            void people.toggle(m.id);
                          }}
                        />
                      ) : null}
                    </View>
                    {props.onOpenSpecialist ? (
                      <Button
                        kind="link"
                        label={`${specialistWords[locale].open} ›`}
                        a11yLabel={`${specialistWords[locale].open}: ${m.displayName}`}
                        onPress={() => props.onOpenSpecialist?.(m.id, m.displayName)}
                      />
                    ) : null}
                    <StaffPortfolio staff={m} t={t.salon} report={reportPhoto} />
                  </View>
                );
              })}
            </Section>
          ) : null}
        </View>
        <View
          style={styles.block}
          ref={(node) => {
            sections.current.reviews = node;
          }}
          onLayout={sectionLayout('reviews')}
        >
          <SalonReviews api={api} t={t} locale={locale} slug={salon.slug} />
        </View>
        <View
          style={styles.block}
          ref={(node) => {
            sections.current.about = node;
          }}
          onLayout={sectionLayout('about')}
        >
          <Text role="heading" aria-level={2} style={styles.section}>
            {t.salon.about}
          </Text>
          {address || kinds || salon.languages.length || salon.description?.trim() ? (
            <View style={styles.details}>
              {address ? (
                <Text style={large ? styles.largeText : styles.text}>{address}</Text>
              ) : null}
              {kinds ? <Text style={styles.small}>{kinds}</Text> : null}
              {salon.languages.length > 0 ? (
                <Text style={styles.small}>
                  {t.salon.speaks}: {salon.languages.map((l) => t.spoken[l]).join(', ')}
                </Text>
              ) : null}

              {salon.description?.trim() ? <Text style={body}>{salon.description}</Text> : null}
            </View>
          ) : null}
          <View style={styles.actionList}>
            <VoucherCheck
              api={api}
              t={t}
              locale={locale}
              slug={salon.slug}
              timeZone={salon.timezone}
            />
            <SalonAction
              icon="share"
              title={t.salon.share}
              hint={t.salon.shareHint}
              onPress={() => {
                setShareFromHeader(false);
                void share();
              }}
            />
          </View>
          {shareInfo && !shareFromHeader ? (
            <Text role="status" style={styles.small}>
              {shareInfo}
            </Text>
          ) : null}
          <Button
            kind="secondary"
            label={qrOpen ? t.salon.qrHide : t.salon.qrShow}
            expanded={qrOpen}
            onPress={() => setQrOpen(!qrOpen)}
          />
          {qrOpen ? (
            <View style={styles.qrCard}>
              <QrView text={bookingUrl(WEB_URL, locale, salon.slug)} label={t.salon.qrAlt} />
              <Text style={styles.qrName}>{salon.name}</Text>
              <Text style={styles.small}>{t.salon.qrHint}</Text>
            </View>
          ) : null}
          {salon.phone ? (
            <Button
              kind="secondary"
              label={`${t.salon.call} ${formatPhone(salon.phone)}`}
              onPress={() => void Linking.openURL(`tel:${salon.phone}`)}
            />
          ) : null}
          <Button
            kind="secondary"
            label={t.salon.directions}
            onPress={() => void Linking.openURL(directionsUrl(salon, Platform.OS))}
          />

          {directorySalon && hasCoordinates(directorySalon) && (
            <SalonMap
              api={api}
              t={t}
              locale={locale}
              directionsOnly
              salons={[directorySalon]}
              visible
              languages={[]}
              onOpen={() => void Linking.openURL(directionsUrl(salon, Platform.OS))}
            />
          )}
          <SalonHours salon={salon} t={t} locale={locale} />
          <NearbySalons
            api={api}
            t={t}
            locale={locale}
            slug={salon.slug}
            onOpen={props.onOpenSalon}
          />
        </View>
      </ScrollView>
      <View style={styles.footer}>
        <Button label={t.salon.book} onPress={() => props.onBook(salon)} />
      </View>
    </View>
  );
  return (
    <BrandContext.Provider value={salon.brandColor ?? null}>
      <View style={{ flex: 1 }}>
        {page}
        {productPage ? <View style={{ flex: 1 }}>{productPage}</View> : null}
      </View>
    </BrandContext.Provider>
  );
}

function SalonHours({
  salon,
  t,
  locale,
}: {
  salon: PublicLocation;
  t: Dictionary;
  locale: Locale;
}) {
  const styles = useBranded(sheet);
  const large = useLargeText();
  const body = large ? styles.largeBody : styles.body;
  return (
    <Section title={t.salon.hours}>
      {openingRows(salon, locale).map((row) => (
        <View key={row.weekday} style={[styles.row, large && styles.stack]}>
          <Text style={body}>{row.name}</Text>
          <Text style={[body, !row.hours && { color: colors.muted }]}>
            {row.hours ?? t.salon.closed}
          </Text>
        </View>
      ))}
    </Section>
  );
}

function SalonStatus({
  salon,
  t,
  locale,
}: {
  salon: PublicLocation;
  t: Dictionary;
  locale: Locale;
}) {
  const styles = useBranded(sheet);
  // Task 362: "Otwarte · do 20:00" — refreshed every minute while the page is open.
  const large = useLargeText();
  const minute = useCurrentMinute();
  const status = openStatus(salon, salonNow(minute * 60_000, salon.timezone));
  const label = openStatusText(status, t.salon, locale, salon.timezone);
  return (
    <Text
      style={[large ? styles.largeBody : styles.body, styles.openStatus]}
      testID="salon-open-status"
      role="status"
      aria-live="polite"
      accessibilityLabel={label}
    >
      <Text style={{ color: status.kind === 'open' ? colors.open : colors.muted }}>● </Text>
      {label}
    </Text>
  );
}

export function SalonGallery({
  salon,
  unavailable,
  report,
}: {
  salon: Pick<PublicLocation, 'name' | 'photos'>;
  unavailable?: string;
  /** N97: what reports the photo on the screen. */
  report?: (photoId: string) => ReactNode;
}) {
  const styles = useBranded(sheet);
  const window = useWindowDimensions();
  const [width, setWidth] = useState(window.width);
  const [index, setIndex] = useState(0);
  const photos = Array.isArray(salon.photos)
    ? salon.photos.filter((photo) => hasText(photo?.id) && hasPhotoUrl(photo.url))
    : [];
  if (!photos.length) return null;
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={(e) =>
          setIndex(
            Math.max(
              0,
              Math.min(
                photos.length - 1,
                Math.round(e.nativeEvent.contentOffset.x / Math.max(1, width)),
              ),
            ),
          )
        }
      >
        {photos.map((p, index) => (
          <PhotoThumbnail
            key={p.id}
            url={p.url}
            label={index === 0 ? salon.name : `${salon.name}, ${index + 1}/${photos.length}`}
            unavailable={unavailable}
            width={width}
            size="salon"
          />
        ))}
      </ScrollView>
      <Text pointerEvents="none" style={styles.counter}>
        {index + 1}/{photos.length}
      </Text>
      {report && photos[index] ? (
        <View style={styles.report}>{report(photos[index].id)}</View>
      ) : null}
    </View>
  );
}

function Section(props: { title: string; children: ReactNode }) {
  const styles = useBranded(sheet);
  return (
    <Card>
      <Text role="heading" aria-level={2} style={styles.section}>
        {props.title}
      </Text>
      <View style={{ gap: 8, marginTop: 6 }}>{props.children}</View>
    </Card>
  );
}

const sheet = themedStyles(() => ({
  voucher: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 4,
    paddingHorizontal: 18,
    paddingVertical: 16,
    borderRadius: 16,
    ...accentFill(),
  },
  voucherText: { flexShrink: 1, color: colors.onAccent, fontSize: 16, fontWeight: '700' },
  stack: { flexDirection: 'column', alignItems: 'stretch' },
  actions: {
    position: 'absolute',
    top: 10,
    left: 12,
    right: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  saved: {
    backgroundColor: colors.card,
    borderRadius: 22,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: 160,
  },
  circle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: { fontSize: 24, color: colors.ink },
  report: {
    position: 'absolute',
    bottom: 16,
    left: 12,
    backgroundColor: colors.card,
    borderRadius: 22,
  },
  counter: {
    position: 'absolute',
    bottom: 22,
    right: 14,
    backgroundColor: colors.hero,
    color: colors.onHero,
    borderRadius: 12,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  header: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    marginTop: -12,
    padding: 16,
    gap: 4,
  },
  details: { backgroundColor: colors.card, borderRadius: 16, padding: 14, gap: 4 },
  actionList: {
    backgroundColor: colors.card,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  selected: { borderBottomWidth: 2, borderBottomColor: colors.ink },
  block: { paddingHorizontal: 12, paddingTop: 10, gap: 10 },
  chips: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  chip: {
    maxWidth: '100%',
    backgroundColor: colors.soft,
    borderRadius: 18,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  footer: {
    backgroundColor: colors.card,
    borderTopColor: colors.line,
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  place: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10 },
  qrCard: { alignItems: 'center', gap: 6, paddingVertical: 8 },
  qrName: { fontSize: 17, fontWeight: '700', color: colors.ink },
  screen: { padding: 20, gap: 12 },
  top: { flexDirection: 'row', marginLeft: -8 },
  text: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  small: { color: colors.muted, fontSize: 14 },
  freeToday: { color: colors.open, fontSize: 14, fontWeight: '600' },
  openStatus: { fontWeight: '600' },
  largeBody: { color: colors.ink, fontSize: 15 },
  largeText: { color: colors.muted, fontSize: 15 },
  body: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  section: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  group: { color: colors.ink, fontSize: 13, fontWeight: '700', letterSpacing: 1, marginTop: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 },
  person: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  member: {
    gap: 10,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.line },
  initial: { alignItems: 'center', justifyContent: 'center' },
  initialText: { color: colors.ink, fontSize: 18, fontWeight: '700' },
}));
