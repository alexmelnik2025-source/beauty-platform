import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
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
import { ProductView } from './ShopScreen';
import { recentReads, salonShopProduct } from '../shop';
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
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';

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
  // null = not known yet (or not signed in): no button.
  const [saved, setSaved] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [favoriteError, setFavoriteError] = useState('');
  const [shareInfo, setShareInfo] = useState('');
  // Task 357: the salon's QR code for a friend standing next to you.
  const [aboutOpen, setAboutOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  useEffect(() => {
    setExpandedService(null);
    setAboutOpen(false);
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
    return (
      <ProductView
        api={api}
        signedIn={signedIn}
        t={t}
        locale={locale}
        product={salonShopProduct(salon, products, product)}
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
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.top}>{back}</View>
      <Heading>{salon.name}</Heading>
      <Button label={t.salon.book} onPress={() => props.onBook(salon)} />
      <Section title={t.salon.services}>
        {groups.length === 0 ? <Text style={styles.text}>{t.salon.noServices}</Text> : null}
        {groups.map((g) => (
          <View key={g.id ?? 'other'} style={{ gap: 6 }}>
            {salon.categories.length > 0 ? (
              <Text style={styles.group}>{g.name ?? t.salon.uncategorized}</Text>
            ) : null}
            {g.services.map((s) => {
              // Task 70c: who does it for how much, when the specialists' prices or lengths differ.
              const rows = priceRows(salon, s.id);
              const duration = durationText(s.durationMinutes, t.units);
              const price = servicePriceText(s, salon.currency, locale, t.book.priceFrom);
              const detailId = `${serviceListId}-${s.id}`;
              return (
                <View key={s.id} style={{ gap: 2 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={s.name}
                    accessibilityHint={`${duration}, ${price}`}
                    aria-describedby={`${detailId}-duration ${detailId}-price`}
                    onPress={() => props.onBook(salon, { serviceId: s.id, chooseStaff: true })}
                    style={[styles.row, { minHeight: 44, gap: 8 }]}
                  >
                    {s.photoUrl ? <PhotoThumbnail url={s.photoUrl} size="service" /> : null}
                    <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 120 }}>
                      <Text style={styles.body}>{s.name}</Text>
                      <Text nativeID={detailId + '-duration'} style={styles.small}>
                        {duration}
                      </Text>
                    </View>
                    <Text nativeID={detailId + '-price'} style={styles.price}>
                      {price}
                    </Text>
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
                        <View key={`${r.priceGrosze}|${r.durationMinutes}`} style={styles.row}>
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
      </Section>

      {saved !== null ? (
        <Button
          kind="secondary"
          label={saved ? t.favorites.saved : t.favorites.add}
          a11yLabel={saved ? t.favorites.remove : t.favorites.add}
          busy={saving}
          onPress={() => void toggleFavorite()}
        />
      ) : null}
      {favoriteError ? <ErrorText>{favoriteError}</ErrorText> : null}
      <Button
        kind="secondary"
        label={`${t.salon.about} ${aboutOpen ? '▾' : '▸'}`}
        expanded={aboutOpen}
        onPress={() => setAboutOpen(!aboutOpen)}
      />
      {aboutOpen ? (
        <View style={{ gap: 10 }}>
          {address ? <Text style={styles.text}>{address}</Text> : null}
          {salon.languages.length > 0 ? (
            <Text style={styles.small}>
              {t.salon.speaks}: {salon.languages.map((l) => t.spoken[l]).join(', ')}
            </Text>
          ) : null}
          <SalonGallery salon={salon} />
          <Button kind="secondary" label={t.salon.share} onPress={() => void share()} />
          {shareInfo ? (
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

          {salon.description?.trim() ? <Text style={styles.body}>{salon.description}</Text> : null}

          <SalonHours salon={salon} t={t} locale={locale} />
        </View>
      ) : null}

      {salon.staff.length > 0 ? (
        <Section title={t.salon.team}>
          {salon.staff.map((m) => (
            <View key={m.id} style={{ gap: 6 }}>
              <View style={styles.person}>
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
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.body}>{m.displayName}</Text>
                  {freeToday.has(m.id) ? (
                    <Text role="note" style={styles.freeToday}>
                      ● {t.salon.freeToday}
                    </Text>
                  ) : null}
                  {specialtyText(m, t.specialty) ? (
                    <Text style={styles.small}>{specialtyText(m, t.specialty)}</Text>
                  ) : null}
                  {/* Task 384: the specialist's stars. */}
                  {ratingText(m, t.catalog.rating, locale) ? (
                    <Text style={styles.small}>{ratingText(m, t.catalog.rating, locale)}</Text>
                  ) : null}
                  {m.languages.length > 0 ? (
                    <Text style={styles.small}>
                      {t.salon.speaks}: {m.languages.map((l) => t.spoken[l]).join(', ')}
                    </Text>
                  ) : null}
                </View>
              </View>
              <StaffPortfolio staff={m} t={t.salon} />
            </View>
          ))}
        </Section>
      ) : null}

      <Button
        kind="secondary"
        label={t.shop.title}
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
          products.products.map((item) => (
            <Button
              key={item.id}
              kind="secondary"
              label={[
                item.name,
                formatPrice(item.priceGrosze, products.currency, locale),
                !item.available && t.shop.soldOut,
              ]
                .filter(Boolean)
                .join(', ')}
              onPress={() => setProductId(item.id)}
            />
          ))
        ))}
      {/* Task 538: "Sprawdź bon". */}
      <VoucherCheck api={api} t={t} locale={locale} slug={salon.slug} />
      <SalonReviews api={api} t={t} locale={locale} slug={salon.slug} />
      <NearbySalons api={api} t={t} locale={locale} slug={salon.slug} onOpen={props.onOpenSalon} />
    </ScrollView>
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
  // Task 362: "Otwarte · do 20:00" — refreshed every minute while the page is open.
  const minute = useCurrentMinute();
  const status = openStatus(salon, salonNow(minute * 60_000, salon.timezone));
  const label = openStatusText(status, t.salon, locale);
  return (
    <Section title={t.salon.hours}>
      <Text
        style={[styles.body, styles.openStatus]}
        testID="salon-open-status"
        role="status"
        aria-live="polite"
        accessibilityLabel={label}
      >
        <Text style={{ color: status.kind === 'open' ? '#1f7a45' : colors.muted }}>● </Text>
        {label}
      </Text>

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

export function SalonGallery({ salon }: { salon: Pick<PublicLocation, 'name' | 'photos'> }) {
  if (salon.photos.length === 0) return null;
  return (
    <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
      {salon.photos.map((p, index) => (
        <PhotoThumbnail
          key={p.id}
          url={p.url}
          label={index === 0 ? salon.name : `${salon.name}, ${index + 1}/${salon.photos.length}`}
          size="salon"
        />
      ))}
    </ScrollView>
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
  qrCard: { alignItems: 'center', gap: 6, paddingVertical: 8 },
  qrName: { fontSize: 17, fontWeight: '700', color: colors.ink },
  screen: { padding: 20, gap: 12 },
  top: { flexDirection: 'row', marginLeft: -8 },
  text: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  small: { color: colors.muted, fontSize: 14 },
  freeToday: { color: '#1f7a45', fontSize: 14, fontWeight: '600' },
  openStatus: { fontWeight: '600' },
  body: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  section: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  group: { color: colors.accent, fontSize: 13, fontWeight: '700', letterSpacing: 1, marginTop: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 },
  price: { maxWidth: '100%', flexShrink: 1, color: colors.ink, fontSize: 15, fontWeight: '600' },
  person: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.line },
  initial: { alignItems: 'center', justifyContent: 'center' },
  initialText: { color: colors.ink, fontSize: 18, fontWeight: '700' },
});
