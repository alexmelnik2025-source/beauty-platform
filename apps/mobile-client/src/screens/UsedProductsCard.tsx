import { useLargeText } from './useLargeText';
import { memo, useRef, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { ApiError, type ClientApi, type Locale, type UsedProducts } from '../api';
import type { BookingPreset } from '../booking';
import { API_URL } from '../config';
import { formatDay, formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import { usedProductLists } from '../shop';
import {
  usedProductOrder,
  ProductActionButton,
  useProductLock,
  useVisitProductList,
} from './VisitProductsCard';
import { Button, colors } from '../ui';
import { clockText } from '../us';
import { americanWords } from '../us';
import { themedStyles, useTheme } from '../theme';

/** Products marked by the specialist. Pickup orders use the completed visit;
 * only products selected for a future visit accompany a new booking. */
type Props = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  visitId: string;
  /** The salon's: the next visit reads "3:30 PM" in the USA. */
  timeZone?: string;
  onBookNext: (preset: BookingPreset) => void;
};
export function UsedProductsCard(props: Props) {
  return <UsedProductsContent key={props.visitId} {...props} />;
}

const usedLabels = {
  pl: { title: 'Użyte podczas Twojej wizyty', reserve: 'Odłóż' },
  uk: { title: 'Використано під час вашого візиту', reserve: 'Відкласти' },
  en: americanWords(
    { title: 'Used during your visit', reserve: 'Put aside' },
    { reserve: 'Set aside' },
  ),
  ru: { title: 'Использовано во время вашего визита', reserve: 'Отложить' },
  tr: { title: 'Ziyaretinizde kullanılanlar', reserve: 'Ayırt' },
  sq: { title: 'Përdorur gjatë vizitës suaj', reserve: 'Rezervo' },
  lt: {
    title: 'Naudota per Jūsų vizitą',
    reserve: 'Atidėti',
  },
  de: {
    title: 'Bei Ihrem Termin verwendet',
    reserve: 'Zurücklegen',
  },
  fr: {
    title: 'Utilisé pendant votre rendez-vous',
    reserve: 'Mettre de côté',
  },
  es: {
    title: 'Usado en su cita',
    reserve: 'Apartar',
  },
  it: {
    title: 'Usati durante l’appuntamento',
    reserve: 'Metti da parte',
  },
  pt: {
    title: 'Usado na sua visita',
    reserve: 'Reservar',
  },
  lv: { title: 'Izmantots Jūsu vizītē', reserve: 'Atlikt' },
  et: { title: 'Teie visiidil kasutati', reserve: 'Pane kõrvale' },
  cs: { title: 'Použito při vaší návštěvě', reserve: 'Odložit' },
  sk: { title: 'Použité pri vašej návšteve', reserve: 'Odložiť' },
  nl: { title: 'Gebruikt bij je afspraak', reserve: 'Apart leggen' },
  ro: { title: 'Folosite la programarea dvs.', reserve: 'Pune deoparte' },
  bg: { title: 'Използвани при посещението Ви', reserve: 'Отделяне' },
  hr: { title: 'Korišteno na vašem terminu', reserve: 'Odvoji' },
  sl: { title: 'Uporabljeno na vašem terminu', reserve: 'Odloži' },
  da: { title: 'Brugt ved dit besøg', reserve: 'Læg til side' },
  sv: { title: 'Användes vid ditt besök', reserve: 'Lägg undan' },
  fi: { title: 'Käynnilläsi käytetty', reserve: 'Varaa' },
  el: { title: 'Χρησιμοποιήθηκαν στο ραντεβού σας', reserve: 'Κράτηση' },
  hu: { title: 'A látogatásakor használtuk', reserve: 'Félretétel' },
};

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function checkList(data: UsedProducts) {
  if (
    !Array.isArray(data?.products) ||
    data.products.some((p) => !hasText(p?.id) || !hasText(p.name))
  ) {
    throw new Error('Invalid used products response');
  }
  return data;
}

// Reject incomplete reads before the shared cache can retain them.
async function readProducts(this: ClientApi, visitId: string) {
  return checkList(await this.usedProducts(visitId));
}

function UsedProductsContent(props: Props) {
  const { api, t, locale, visitId } = props;
  const large = useLargeText();
  const mutedStyle = [styles.muted, large && { lineHeight: undefined }];
  const s = t.visitProducts;
  const [buying, setBuying] = useState<string | null>(null);
  // The visit can stay mounted under the booking screen. Allow another tap on return.
  const bookAfter = useRef(0);
  const lock = useProductLock();
  const { data, setData, feedback, refresh } = useVisitProductList(
    api,
    visitId,
    t,
    usedProductLists,
    readProducts,
  );
  const [order] = useState(() => usedProductOrder(api, visitId));
  function productAction(productId: string, method: 'orderPickup' | 'reserveForNext') {
    // The retry button retains this action. After a successful POST with an
    // incomplete body, only reload the list, even if the first refresh fails.
    let saved = false;
    return async () => {
      if (saved) return refresh();
      try {
        const result = await order(productId, method);
        saved = true;
        setData(checkList(result));
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'OUT_OF_STOCK')) throw error;
        // The order was refused even if the connection drops before another list can load.
        setData(
          (current) =>
            current && {
              ...current,
              products: current.products.map((p) =>
                p.id === productId ? { ...p, available: false } : p,
              ),
            },
        );
      }
    };
  }

  if (!data)
    return (
      feedback && (
        <View role="region" aria-label={s.usedTitle} style={styles.card}>
          <Text
            role="heading"
            accessibilityLabel={usedLabels[locale].title + ' · ' + s.usedTitle}
            aria-level={2}
            style={styles.title}
          >
            {usedLabels[locale].title}
          </Text>
          {feedback}
        </View>
      )
    );
  if (!data.products.length)
    return (
      <Text role="status" accessibilityLiveRegion="polite" style={mutedStyle}>
        {`${s.usedTitle}: 0`}
      </Text>
    );
  const next = data.nextVisit;
  const when =
    next && hasText(next.time) && hasText(next.date)
      ? `${clockText(next.time, locale, props.timeZone)} · ${formatDay(next.date, locale, props.timeZone)}`
      : '';
  const hasChosenProducts = data.products.some((product) => product.reservedForNext);

  return (
    <View role="region" aria-label={s.usedTitle} style={styles.card} testID="used-products">
      <Text
        role="heading"
        accessibilityLabel={usedLabels[locale].title + ' · ' + s.usedTitle}
        aria-level={2}
        style={styles.title}
      >
        {usedLabels[locale].title}
      </Text>
      {feedback}
      {data.products.map((p) => (
        <View key={p.id} style={styles.item}>
          <ProductDetails
            name={p.name}
            brand={p.brand}
            photoId={p.photoId}
            amount={p.priceGrosze}
            currency={data.currency}
            locale={locale}
            status={!p.available && !p.reservedForNext && !p.pickupStatus ? s.unavailable : ''}
          />
          {p.description && <Text style={mutedStyle}>{p.description}</Text>}
          {p.pickupStatus ? (
            <Text role="status" style={styles.saved}>
              {p.pickupStatus === 'handed' ? s.statusHanded : s.pickupOrdered}
            </Text>
          ) : p.available ? (
            <>
              <Button
                kind="secondary"
                label={s.buy}
                a11yLabel={`${s.buy}: ${p.name}`}
                expanded={buying === p.id}
                disabled={lock.busy}
                onPress={() => setBuying(buying === p.id ? null : p.id)}
              />
              {buying === p.id && (
                <ProductActionButton
                  lock={lock}
                  refresh={refresh}
                  t={t}
                  api={api}
                  label={s.orderForPickup}
                  a11yLabel={`${s.orderForPickup}: ${p.name}`}
                  action={productAction(p.id, 'orderPickup')}
                />
              )}
            </>
          ) : null}
          {p.reservedForNext ? (
            <Text role="status" style={styles.saved}>
              ✓ {when ? fill(s.savedForNext, { when }) : s.chosenForNext}
            </Text>
          ) : (
            <ProductActionButton
              lock={lock}
              refresh={refresh}
              t={t}
              api={api}
              kind="secondary"
              label={usedLabels[locale].reserve}
              a11yLabel={`${s.saveForNext}: ${p.name}`}
              disabled={!p.available}
              action={productAction(p.id, 'reserveForNext')}
            />
          )}
        </View>
      ))}
      <Text style={mutedStyle}>{s.payAtPickup}</Text>
      {next || !hasText(data.rebook?.serviceId) || !hasText(data.rebook.staffId) ? null : (
        <>
          <Text style={mutedStyle}>
            {s.noNext}
            {hasChosenProducts ? ` ${s.bookNextHint}` : ''}
          </Text>
          <Button
            label={s.bookNext}
            disabled={lock.busy}
            onPress={() => {
              if (Date.now() < bookAfter.current || lock.busy) return;
              bookAfter.current = Date.now() + 400;
              props.onBookNext({
                serviceId: data.rebook.serviceId,
                staffId: data.rebook.staffId,
              });
            }}
          />
        </>
      )}
    </View>
  );
}

const ProductDetails = memo(function ProductDetails({
  name,
  brand,
  photoId,
  amount,
  currency,
  locale,
  status,
}: {
  name: string;
  brand: string | null;
  photoId: string | null;
  amount: number;
  currency: string;
  locale: Locale;
  status: string;
}) {
  useTheme();
  const large = useLargeText();
  const mutedStyle = [styles.muted, large && { lineHeight: undefined }];
  const price = formatPrice(amount, currency, locale);
  return (
    <View style={[styles.row, large && styles.stacked]}>
      {hasText(photoId) ? (
        <Image
          accessible
          accessibilityLabel={name}
          resizeMethod="resize"
          source={{ uri: `${API_URL}/v1/public/photos/${photoId}` }}
          style={styles.photo}
        />
      ) : null}
      <View style={[styles.grow, large && { flexBasis: 'auto' }]}>
        <Text style={styles.name}>
          {name}
          {brand ? <Text style={mutedStyle}> · {brand}</Text> : null}
        </Text>
        <Text
          role={status ? 'status' : undefined}
          accessibilityLiveRegion={status ? 'polite' : undefined}
          style={mutedStyle}
        >
          {price}
          {status ? ` · ${status}` : ''}
        </Text>
      </View>
    </View>
  );
});

const styles = themedStyles(() => ({
  card: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
    gap: 12,
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  item: { gap: 8 },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 150, maxWidth: '100%', gap: 2 },
  photo: { width: 56, height: 56, borderRadius: 10 },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  saved: { fontSize: 15, fontWeight: '600', color: colors.ink },
}));
