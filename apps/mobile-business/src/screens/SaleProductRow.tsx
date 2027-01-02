import { useEffect, useId, useRef, useState } from 'react';
import { Image, Platform, Text, View } from 'react-native';
import type { BusinessApi } from '../api';
import { fill, type Dictionary } from '../i18n';
import { hasSaleStock, saleStockNote, type VisitSaleProduct } from '../stock';
import { colors, Pressable } from '../ui';
import { withNetworkTimeout } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';
import type { SaleProductsWords } from './saleProductsWords';
import { themedStyles } from '../theme';

const photos = new WeakMap<SalonChoice, Map<string, Promise<string | null>>>();

/** The picture of a catalogue card, asked for once and only when its row is shown. */
function readPhoto(api: BusinessApi, salon: SalonChoice, cardId: string) {
  const known = photos.get(salon) ?? new Map<string, Promise<string | null>>();
  photos.set(salon, known);
  let photo = known.get(cardId);
  if (!photo) {
    photo = withNetworkTimeout(api.catalogCard(salon.orgId, salon.locationId, cardId))
      .then((card) => {
        if (
          !card ||
          (card.photoId !== null && (typeof card.photoId !== 'string' || !card.photoId.trim()))
        )
          throw new Error('Invalid catalogue photo');
        return card.photoId;
      })
      .catch(() => {
        // The picture is optional. The next time the row is shown it is asked for again.
        known.delete(cardId);
        return null;
      });
    known.set(cardId, photo);
  }
  return photo;
}

export function ProductPhoto(props: {
  api: BusinessApi;
  salon: SalonChoice;
  cardId: string | null;
  large?: boolean;
}) {
  const { api, salon, cardId } = props;
  const frame = [styles.photo, props.large && styles.large];
  const [loaded, setPhoto] = useState<{
    salon: SalonChoice;
    cardId: string;
    request: Promise<string | null>;
    id: string;
  } | null>(null);
  const photo = loaded && loaded.salon === salon && loaded.cardId === cardId ? loaded : null;
  useEffect(() => {
    if (!cardId) return;
    let active = true;
    const request = readPhoto(api, salon, cardId);
    void request.then((id) => {
      if (active) setPhoto(id ? { salon, cardId, request, id } : null);
    });
    return () => {
      active = false;
    };
  }, [api, salon, cardId]);
  return (
    <View style={frame}>
      {photo ? (
        <Image
          accessible={false}
          style={frame}
          source={{ uri: api.absoluteUrl('/v1/public/photos/' + encodeURIComponent(photo.id)) }}
          onError={() => {
            // A late error from another row must not evict a newer request.
            const known = photos.get(salon);
            if (known?.get(photo.cardId) === photo.request) known.delete(photo.cardId);
            setPhoto((current) => (current === photo ? null : current));
          }}
        />
      ) : (
        <>
          <View style={styles.cap} />
          <View style={styles.bottle} />
        </>
      )}
    </View>
  );
}

export function SaleProductRow({
  api,
  salon,
  t,
  words,
  product,
  price,
  added,
  busy,
  onSell,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  words: SaleProductsWords;
  product: VisitSaleProduct;
  price: string;
  added: number;
  busy: boolean;
  onSell: (id: string) => void;
}) {
  const id = useId();
  const available = hasSaleStock(product.stockQuantity, product.reserved);
  const stock = saleStockNote(product, { ...words, left: t.products.stockLeft });
  const done = added > 0 ? fill(words.added, { n: String(added) }) : '';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={fill(t.products.addSaleFor, { name: product.name })}
      aria-describedby={
        Platform.OS === 'web'
          ? [`${id}-price`, stock && `${id}-stock`, done && `${id}-added`].filter(Boolean).join(' ')
          : undefined
      }
      accessibilityHint={[price, stock, done].filter(Boolean).join(' · ')}
      accessibilityState={{ disabled: busy || !available }}
      disabled={busy || !available}
      onPress={() => onSell(product.id)}
      style={({ pressed }) => [
        styles.row,
        (pressed || (busy && available)) && { backgroundColor: colors.background },
      ]}
    >
      <ProductPhoto api={api} salon={salon} cardId={product.catalogProductId ?? null} />
      <View style={styles.text}>
        <View style={styles.description}>
          <Text style={[styles.name, !available && styles.unavailable]}>{product.name}</Text>
          {stock ? (
            <Text
              nativeID={`${id}-stock`}
              style={[styles.note, { color: available ? colors.danger : colors.muted }]}
            >
              {stock}
            </Text>
          ) : null}
          {done ? (
            <Text
              nativeID={`${id}-added`}
              accessibilityLiveRegion="polite"
              style={[styles.note, { color: colors.success }]}
            >
              ✓ {done}
            </Text>
          ) : null}
        </View>
        <Text nativeID={`${id}-price`} style={[styles.price, !available && styles.unavailable]}>
          {price}
        </Text>
      </View>
    </Pressable>
  );
}

/** The grey bar of a sheet: a tap or a swipe down closes it. The "×" does it for screen readers. */
export function SheetHandle({ onClose }: { onClose: () => void }) {
  const start = useRef<number | null>(null);
  return (
    <Pressable
      accessible={false}
      focusable={false}
      onPress={onClose}
      onTouchStart={({ nativeEvent }) => {
        start.current = nativeEvent.pageY;
      }}
      onTouchEnd={({ nativeEvent }) => {
        if (start.current !== null && nativeEvent.pageY - start.current >= 48) onClose();
        start.current = null;
      }}
      style={styles.handle}
    >
      <View style={styles.bar} />
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 62,
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  photo: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: colors.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  large: { width: 48, height: 48, borderRadius: 12 },
  cap: { width: 8, height: 3, marginBottom: 1, backgroundColor: colors.muted },
  bottle: {
    width: 14,
    height: 17,
    borderRadius: 3,
    borderWidth: 1.5,
    borderColor: colors.muted,
  },
  // Large text moves the price under the name.
  text: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  description: { flexGrow: 1, flexShrink: 1, flexBasis: 130, minWidth: 0, paddingRight: 8 },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink },
  note: { fontSize: 14 },
  price: { marginLeft: 'auto', maxWidth: '100%', fontSize: 16, color: colors.ink },
  unavailable: { color: colors.muted },
  handle: {
    ...(Platform.OS === 'web' && { touchAction: 'none' }),
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: -28,
  },
  bar: { width: 40, height: 4, borderRadius: 2, backgroundColor: colors.grip },
}));
