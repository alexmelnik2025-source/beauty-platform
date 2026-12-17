import { OldPrice } from './market/OldPrice';
import { staffLanguageCodes } from '../staffLanguageCodes';
import { SalonAction } from './SalonAction';
import { SalonTabs } from './SalonTabs';
import { visibleTab, type Tab } from './salonSections';
import { SalonTierRow } from './SalonTierRow';
import { pluralForm } from '../plural';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  bookingUrl,
  type ClientApi,
  type DirectorySalon,
  type Locale,
  type PublicLocation,
} from '../api';
import { catalogLanguagesStore } from '../storage';
import { ProductName, ProductPhoto } from './market/ProductCard';
import { ProductView } from './ShopScreen';
import { baseName, salonCards, marketPrice, recentReads, salonShopProduct } from '../shop';
import { withNetworkTimeout } from '../withNetworkTimeout';
import type { ClientAppointmentList } from '../api';
import { API_URL, WEB_URL } from '../config';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { priceRows, speakersFirst } from '../booking';
import { formatPrice, ratingText, servicePriceText } from '../format';
import {
  addressText,
  directionsUrl,
  durationText,
  openingRows,
  openStatus,
  openStatusText,
  salonNow,
  serviceGroups,
  specialtyText,
} from '../salon';
import { useCurrentMinute } from '../OpenNow';
import { QrView } from '../QrView';
import type { BookingPreset } from '../booking';
import { shareMessage, shareSalon } from '../share';
import { shareTools } from './shareTools';
import { NearbySalons } from './NearbySalons';
import { PhotoThumbnail, StaffPortfolio } from '../SalonPhotos';
import { SalonReviews } from './SalonReviews';
import { VoucherCheck } from './VoucherCheck';
import { SalonMap } from '../SalonMap';
import { hasCoordinates } from '../location';
import { Button, Card, colors, ErrorText, Heading, Pressable, useProductSurface } from '../ui';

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
  /** The salon was saved or removed: "Favourites" in "My visits" reloads. */
  onFavoriteChanged: () => void;
  /** Task 401: a salon from "Inne salony w pobliżu" was tapped. */
  onOpenSalon: (salon: DirectorySalon) => void;
  /** Task 402: the salon's page opened — for "Ostatnio oglądane". */
  onViewed?: (salon: { slug: string; name: string }) => void;
}) {
  const { api, t, locale, signedIn, onFavoriteChanged } = props;
  const [salon, setSalon] = useState<PublicLocation | null>(null);
  // Task 120: "Wolne dziś" — who can still be booked today.
  const [freeToday, setFreeToday] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const surface = useProductSurface();
  const [shopOpen, setShopOpen] = useState(false);
  const [products, setProducts] = useState<Awaited<ReturnType<ClientApi['salonProducts']>> | null>(
    null,
  );
  const [productId, setProductId] = useState<string | null>(null);
  const [shopError, setShopError] = useState('');
  const [shopAttempt, setShopAttempt] = useState(0);
  const visitReads = useMemo(() => recentReads<ClientAppointmentList>(), [api, signedIn]);
  const [expandedService, setExpandedService] = useState<string | null>(null);
  const serviceListId = useId();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const voucherFocused = useRef(false);
  const voucherRow = useRef<ComponentRef<typeof View>>(null);
  const scrollY = useRef(0);
  // When the keyboard reduces the viewport, keep the code and its submit button together.
  const revealVoucher = () => {
    if (!voucherFocused.current) return;
    scroll.current?.measureInWindow((_x, top, _width, height) => {
      voucherRow.current?.measureInWindow((_left, y, _w, h) => {
        if (!voucherFocused.current) return;
        const delta = Math.min(y - top - tabHeight.current, y + h - top - height);
        if (delta > 0) scroll.current?.scrollTo({ y: scrollY.current + delta, animated: false });
      });
    });
  };
  const selectedSection = useRef<Tab | null>(null);
  const positions = useRef<Partial<Record<Tab, number>>>({});
  const sections = useRef<Partial<Record<Tab, ComponentRef<typeof View> | null>>>({});
  const offset = (tab: Tab) => {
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

  // null = not known yet (or not signed in): no button.
  const [saved, setSaved] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [favoriteError, setFavoriteError] = useState('');
  const [shareInfo, setShareInfo] = useState('');
  // Task 357: the salon's QR code for a friend standing next to you.
  const [shareFromHeader, setShareFromHeader] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  useEffect(() => {
    setExpandedService(null);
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
    setFreeToday(new Set());
    setError('');

    void api
      .freeToday(slug, options)
      .then((res) => {
        if (!signal.aborted) setFreeToday(new Set(res.staffIds));
      })
      .catch(() => undefined);

    void Promise.all([api.salon(slug, options), catalogLanguagesStore.get()])
      .then(([loaded, chosen]) => {
        if (signal.aborted) return;
        setSalon({ ...loaded, staff: speakersFirst(loaded.staff, chosen) });
        viewedRef.current?.({ slug: loaded.slug, name: loaded.name });
      })
      .catch((e: unknown) => {
        if (!signal.aborted) setError(errorText(e, tRef.current));
      });
    return () => controller.abort();
  }, [api, props.slug, locale, attempt]);

  useEffect(() => {
    if (!shopOpen) return;
    const controller = new AbortController();
    setShopError('');
    setProducts(null);
    void withNetworkTimeout(api.salonProducts(props.slug, controller.signal))
      .then((list) => {
        if (!controller.signal.aborted) setProducts(list);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setShopError(errorText(e, tRef.current));
      });
    return () => controller.abort();
  }, [api, props.slug, shopOpen, shopAttempt]);

  useEffect(() => {
    if (!signedIn) {
      setSaved(null);
      return;
    }
    let live = true;
    api
      .favorites()
      .then((list) => live && setSaved(list.items.some((s) => s.slug === props.slug)))
      .catch(() => live && setSaved(null));
    return () => {
      live = false;
    };
  }, [api, signedIn, props.slug]);

  const toggleFavorite = useCallback(async () => {
    if (saved === null) return;
    setSaving(true);
    setFavoriteError('');
    try {
      if (saved) await api.removeFavorite(props.slug);
      else await api.addFavorite(props.slug);
      setSaved(!saved);
      onFavoriteChanged();
    } catch (e) {
      setFavoriteError(errorText(e, tRef.current));
    } finally {
      setSaving(false);
    }
  }, [api, saved, props.slug, onFavoriteChanged]);

  // Task 151: "Poleć salon" — the booking link in the phone's share sheet (or copied on the web).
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

  const product = products?.products.find((item) => item.id === productId);
  if (products && product) {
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
  }

  const groups = serviceGroups(salon);
  const address = addressText(salon);
  const labels = {
    services: t.salon.servicesTab,
    team: t.salon.teamTab,
    reviews: t.salonReviews.title,
    about: t.salon.about,
  };
  const count = salon.services.length;
  const plural = pluralForm(locale, count);
  const countLabel =
    plural === 'one' ? t.salon.countOne : plural === 'few' ? t.salon.countFew : t.salon.countMany;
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
      style={styles.circle}
    >
      <Text style={styles.icon}>{symbol}</Text>
    </Pressable>
  );
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
        ref={scroll}
        onLayout={revealVoucher}
        style={{ flex: 1 }}
        stickyHeaderIndices={[1]}
        scrollEventThrottle={32}
        onScroll={(e) => {
          const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
          scrollY.current = contentOffset.y;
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
            <SalonGallery key={salon.slug} salon={salon} unavailable={t.salon.photoUnavailable} />
            <View pointerEvents="box-none" style={styles.actions}>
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
                    style={styles.saved}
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
            <Text style={styles.small}>
              {[
                (
                  directorySalon?.specialties ??
                  Array.from(new Set(salon.staff.flatMap((member) => member.specialties)))
                )
                  .map((kind) => t.specialty[kind])
                  .join(', '),
                salon.city,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {directorySalon?.rating != null && (
              <Text style={styles.body}>
                {ratingText(directorySalon, t.catalog.rating, locale)}
              </Text>
            )}
            {signedIn && salon.loyaltyEnabled && (
              <SalonTierRow
                api={api}
                slug={salon.slug}
                t={t}
                locale={locale}
                onPress={props.onBonuses}
              />
            )}
            {salon.todayHours && <SalonStatus salon={salon} t={t} locale={locale} />}
            {favoriteError && <ErrorText>{favoriteError}</ErrorText>}
            {shareInfo && shareFromHeader && <Text role="status">{shareInfo}</Text>}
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
            {groups.length === 0 ? <Text style={styles.text}>{t.salon.noServices}</Text> : null}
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
                    <Text style={styles.body}>{g.name ?? t.salon.uncategorized}</Text>
                  </Pressable>
                ))}
              </View>
            )}
            {matching.map((g) => (
              <View key={g.id ?? 'other'} style={{ gap: 6 }}>
                {g.services
                  .filter((s) => shown.has(s.id))
                  .map((s) => {
                    // Task 70c: who does it for how much, when the specialists' prices or lengths differ.
                    const rows = priceRows(salon, s.id);
                    const duration = durationText(s.durationMinutes, t.units);
                    const price = servicePriceText(s, salon.currency, locale, t.book.priceFrom);
                    const detailId = `${serviceListId}-${s.id}`;
                    return (
                      <View key={s.id} style={styles.serviceCard}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={s.name}
                          accessibilityHint={`${price} · ${duration}`}
                          aria-describedby={detailId}
                          onPress={() =>
                            props.onBook(salon, { serviceId: s.id, chooseStaff: true })
                          }
                          style={styles.serviceRow}
                        >
                          {s.photoUrl ? <PhotoThumbnail url={s.photoUrl} size="service" /> : null}
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.body}>{s.name}</Text>
                            <Text nativeID={detailId} style={styles.small}>
                              {price} · {duration}
                            </Text>
                          </View>
                          <View style={styles.actionPill}>
                            <Text style={styles.actionText}>{t.salon.bookService}</Text>
                          </View>
                        </Pressable>
                        {rows.length > 1 ? (
                          <Button
                            kind="link"
                            label={t.salon.specialistPrices}
                            a11yLabel={t.salon.specialistPrices + ', ' + s.name}
                            expanded={expandedService === s.id}
                            onPress={() =>
                              setExpandedService((current) => (current === s.id ? null : s.id))
                            }
                          />
                        ) : null}
                        {rows.length > 1 && expandedService === s.id
                          ? rows.map((r) => (
                              <View
                                key={`${r.priceGrosze}|${r.durationMinutes}`}
                                style={styles.row}
                              >
                                <Text style={[styles.small, { flex: 1 }]}>
                                  {r.staff.map((x) => x.displayName).join(', ')}
                                </Text>
                                <Text style={styles.small}>
                                  {formatPrice(r.priceGrosze, salon.currency, locale)} ·{' '}
                                  {durationText(r.durationMinutes, t.units)}
                                </Text>
                              </View>
                            ))
                          : null}
                      </View>
                    );
                  })}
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
          </Section>
        </View>
        <View
          style={styles.block}
          ref={(node) => {
            sections.current.team = node;
          }}
          onLayout={sectionLayout('team')}
        >
          {salon.staff.length > 0 ? (
            <Section title={t.salon.team}>
              {salon.staff.map((m) => {
                const codes = staffLanguageCodes(m.languages, t);
                return (
                  <View key={m.id} style={{ gap: 6 }}>
                    <Pressable
                      role="button"
                      accessibilityLabel={
                        codes ? m.displayName + ', ' + codes.label : m.displayName
                      }
                      onPress={() => props.onBook(salon, { staffId: m.id })}
                      style={styles.person}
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
                        {m.rating != null && m.reviewCount > 0 && (
                          <Text style={styles.ratingBadge}>
                            {ratingText(m, t.catalog.rating, locale)}
                          </Text>
                        )}
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.body}>{m.displayName}</Text>
                        {codes && <Text style={styles.small}>{codes.text}</Text>}
                        {freeToday.has(m.id) ? (
                          <Text role="note" style={styles.freeToday}>
                            ● {t.salon.freeToday}
                          </Text>
                        ) : null}
                        {specialtyText(m, t.specialty) ? (
                          <Text style={styles.small}>{specialtyText(m, t.specialty)}</Text>
                        ) : null}
                      </View>
                    </Pressable>
                    <StaffPortfolio staff={m} t={t.salon} />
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
          {address || salon.languages.length || salon.description?.trim() ? (
            <View style={styles.details}>
              {address ? <Text style={styles.text}>{address}</Text> : null}
              {salon.languages.length > 0 ? (
                <Text style={styles.small}>
                  {t.salon.speaks}: {salon.languages.map((l) => t.spoken[l]).join(', ')}
                </Text>
              ) : null}

              {salon.description?.trim() ? (
                <Text style={styles.body}>{salon.description}</Text>
              ) : null}
            </View>
          ) : null}
          <View style={styles.actionList}>
            <SalonAction
              icon="bag"
              title={t.salon.shopTitle}
              label={t.shop.title}
              hint={t.salon.shopHint}
              expanded={shopOpen}
              onPress={() => setShopOpen(!shopOpen)}
            />
            {shopOpen &&
              (shopError ? (
                <View>
                  <ErrorText>{shopError}</ErrorText>
                  <Button label={t.retry} onPress={() => setShopAttempt((n) => n + 1)} />
                </View>
              ) : !products ? (
                <ActivityIndicator accessibilityLabel={t.shop.title} />
              ) : products.products.length === 0 ? (
                <Text role="status">{t.shop.empty}</Text>
              ) : (
                salonCards(products.products).map((item) => {
                  const price = marketPrice(item.priceGrosze, products.currency, locale);
                  const label = [item.name, item.brand, price, !item.available && t.shop.soldOut]
                    .filter(Boolean)
                    .join(', ');
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityLabel={label}
                      style={({ pressed }) => [styles.productRow, pressed && { opacity: 0.6 }]}
                      onPress={() => setProductId(item.id)}
                    >
                      <View style={[styles.productPhoto, surface]}>
                        <ProductPhoto id={item.photoId} />
                      </View>
                      <View style={{ flex: 1, gap: 3 }}>
                        <ProductName name={item.name} />
                        <OldPrice
                          offer={{ ...item, currency: products.currency }}
                          locale={locale}
                        />
                        <Text style={styles.productLabel}>{price}</Text>
                        {!item.available && (
                          <Text style={styles.productLabel}>{t.shop.soldOut}</Text>
                        )}
                      </View>
                    </Pressable>
                  );
                })
              ))}

            <View ref={voucherRow} collapsable={false}>
              <VoucherCheck
                onSalonFocusChange={(focused) => {
                  voucherFocused.current = focused;
                }}
                api={api}
                t={t}
                locale={locale}
                slug={salon.slug}
              />
            </View>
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
              label={`${t.salon.call} ${salon.phone}`}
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
        <Text style={styles.body}>
          {count} {countLabel}
        </Text>
        <Button
          label={t.salon.reserve}
          a11yLabel={t.salon.book}
          onPress={() => props.onBook(salon)}
        />
      </View>
    </KeyboardAvoidingView>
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
  return (
    <Section title={t.salon.hours}>
      {openingRows(salon, locale).map((row) => (
        <View key={row.weekday} style={styles.row}>
          <Text style={styles.body}>{row.name}</Text>
          <Text style={[styles.body, !row.hours && { color: colors.muted }]}>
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
  // Task 362: "Otwarte · do 20:00" — refreshed every minute while the page is open.
  const minute = useCurrentMinute();
  const status = openStatus(salon, salonNow(minute * 60_000, salon.timezone));
  const label = openStatusText(status, t.salon, locale);
  return (
    <Text
      style={[styles.body, styles.openStatus]}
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
}: {
  salon: Pick<PublicLocation, 'name' | 'photos'>;
  unavailable?: string;
}) {
  const window = useWindowDimensions();
  const [width, setWidth] = useState(window.width);
  const [index, setIndex] = useState(0);
  if (!salon.photos?.length) return null;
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
                salon.photos.length - 1,
                Math.round(e.nativeEvent.contentOffset.x / Math.max(1, width)),
              ),
            ),
          )
        }
      >
        {salon.photos.map((p, index) => (
          <PhotoThumbnail
            key={p.id}
            url={p.url}
            label={index === 0 ? salon.name : `${salon.name}, ${index + 1}/${salon.photos.length}`}
            unavailable={unavailable}
            width={width}
            size="salon"
          />
        ))}
      </ScrollView>
      <Text pointerEvents="none" style={styles.counter}>
        {index + 1}/{salon.photos.length}
      </Text>
    </View>
  );
}

function Section(props: { title: string; children: ReactNode }) {
  return (
    <Card>
      <Text role="heading" aria-level={2} style={styles.section}>
        {props.title}
      </Text>
      <View style={{ gap: 8, marginTop: 6 }}>{props.children}</View>
    </Card>
  );
}

const styles = StyleSheet.create({
  productRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
  },
  productPhoto: { width: 60, height: 60, borderRadius: 10, overflow: 'hidden' },
  productLabel: { color: colors.ink, fontSize: 15 },
  actions: {
    position: 'absolute',
    top: 10,
    left: 12,
    right: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  saved: {
    backgroundColor: 'white',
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
    backgroundColor: 'white',
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: { fontSize: 24, color: colors.ink },
  counter: {
    position: 'absolute',
    bottom: 22,
    right: 14,
    backgroundColor: colors.ink,
    color: 'white',
    borderRadius: 12,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  header: {
    backgroundColor: 'white',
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
    backgroundColor: colors.soft,
    borderRadius: 18,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  serviceCard: { padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.line, gap: 2 },
  serviceRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  actionPill: {
    backgroundColor: colors.ink,
    borderRadius: 22,
    paddingVertical: 8,
    paddingHorizontal: 12,
    maxWidth: '45%',
  },
  actionText: { textAlign: 'center', color: 'white', fontWeight: '700' },
  footer: {
    backgroundColor: 'white',
    borderTopColor: colors.line,
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  qrCard: { alignItems: 'center', gap: 6, paddingVertical: 8 },
  qrName: { fontSize: 17, fontWeight: '700', color: colors.ink },
  screen: { padding: 20, gap: 12 },
  top: { flexDirection: 'row', marginLeft: -8 },
  text: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  small: { color: colors.muted, fontSize: 14 },
  freeToday: { color: colors.open, fontSize: 14, fontWeight: '600' },
  openStatus: { fontWeight: '600' },
  body: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  section: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  group: { color: colors.accent, fontSize: 13, fontWeight: '700', letterSpacing: 1, marginTop: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 },
  person: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  ratingBadge: {
    backgroundColor: colors.soft,
    marginTop: -4,
    paddingHorizontal: 6,
    borderRadius: 8,
    fontSize: 12,
    color: colors.ink,
  },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.line },
  initial: { alignItems: 'center', justifyContent: 'center' },
  initialText: { color: colors.ink, fontSize: 18, fontWeight: '700' },
});
