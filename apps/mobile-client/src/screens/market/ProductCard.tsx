import { offerDiscount } from '../../../../shared/offerPrice';
import { useRef } from 'react';
import { useMarketPrice } from '../../clientMarket';
import { OldPrice } from './OldPrice';
import { Image, StyleSheet, Text, View } from 'react-native';
import type { Locale, ShopProduct } from '../../api';
import { API_URL } from '../../config';
import { fill, type Dictionary } from '../../i18n';
import { marketText } from '../../shop';
import { colors, Pressable, useProductSurface } from '../../ui';
import { marketWords } from '../marketWords';
import type { CatalogProduct } from './catalog';
import { themedStyles } from '../../theme';

const sizeWords: Record<Locale, string> = {
  pl: 'Wybierz pojemność',
  en: 'Choose size',
  uk: 'Виберіть об’єм',
  ru: 'Выбрать объём',
  tr: 'Boyut seç',
  sq: 'Zgjidh madhësinë',
  lt: 'Pasirinkti dydį',
  de: 'Größe wählen',
  fr: 'Choisir la taille',
  es: 'Elegir tamaño',
  it: 'Scegli formato',
  pt: 'Escolher tamanho',
  lv: 'Izvēlēties tilpumu',
  et: 'Vali maht',
  cs: 'Vyberte objem',
  sk: 'Vybrať objem',
  nl: 'Kies een maat',
  ro: 'Alege volumul',
  bg: 'Изберете обем',
  hr: 'Odaberi volumen',
  sl: 'Izberi velikost',
  da: 'Vælg størrelse',
  sv: 'Välj storlek',
  fi: 'Valitse koko',
  el: 'Επιλέξτε μέγεθος',
  hu: 'Kiszerelés választása',
};

export function ProductName({ name, expanded = false }: { name: string; expanded?: boolean }) {
  return (
    <Text numberOfLines={expanded ? undefined : 2} ellipsizeMode="tail" style={styles.name}>
      {name}
    </Text>
  );
}

export function ProductPhoto({ id, name }: { id: string | null; name?: string }) {
  return typeof id === 'string' && id.trim() ? (
    <Image
      resizeMethod="resize"
      resizeMode="contain"
      source={{ uri: API_URL + '/v1/public/photos/' + encodeURIComponent(id) }}
      accessible={!!name}
      accessibilityLabel={name}
      style={StyleSheet.absoluteFill}
    />
  ) : (
    <View accessible={false} style={[StyleSheet.absoluteFill, styles.placeholder]}>
      <View style={styles.cap} />
      <View style={styles.bottle} />
    </View>
  );
}

export function Heart({
  active,
  label,
  onPress,
}: {
  active: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      aria-pressed={active}
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.center}
    >
      <Text allowFontScaling={false} style={{ fontSize: 24, color: colors.ink }}>
        {active ? '♥' : '♡'}
      </Text>
    </Pressable>
  );
}

export function productType(t: Dictionary, locale: Locale, p: ShopProduct) {
  return [p.productType || (p.category !== 'other' && t.shop.categories[p.category]), p.brand]
    .filter(Boolean)
    .join(' · ')
    .toLocaleUpperCase(locale);
}

export function hasCompleteOffers(offers: ShopProduct['offers']) {
  return (
    Array.isArray(offers) &&
    offers.every(
      (o) =>
        o?.productId &&
        o.salon?.slug &&
        o.salon.name &&
        typeof o.available === 'boolean' &&
        Number.isSafeInteger(o.priceGrosze) &&
        o.priceGrosze >= 0 &&
        o.currency,
    )
  );
}

export function ProductCard({
  product: p,
  expanded,
  showSalon = true,
  t,
  locale,
  basket,
  selected: inBasket,
  onOpen,
  onToggle,
  saved,
  onSave,
}: {
  product: CatalogProduct;
  expanded?: boolean;
  /** Without it the only salon is said by a screen reader, not written under every product. */
  showSalon?: boolean;
  t: Dictionary;
  locale: Locale;

  onOpen: () => void;
  onToggle: (id: string) => void;
  saved: boolean;
  onSave: () => void;
} & ({ basket: string[]; selected?: never } | { selected: boolean; basket?: never })) {
  const surface = useProductSurface();
  const marketPrice = useMarketPrice();
  const lastToggle = useRef<{ id: string; time: number } | null>(null);
  function toggle(id: string) {
    const now = Date.now();
    if (lastToggle.current?.id === id && now - lastToggle.current.time < 350) return;
    lastToggle.current = { id, time: now };
    onToggle(id);
  }
  const offers = hasCompleteOffers(p.offers) ? p.offers : [];
  const offer = offers[0];
  const sellers = p.sellerCount ?? new Set(offers.map((o) => o.salon.slug)).size;
  const multi = (p.offerCount ?? offers.length) > 1;
  const labels = marketText[locale];
  const words = marketWords[locale];
  const price = offer ? marketPrice(offer.priceGrosze, offer.currency, locale) : '';
  const discount =
    offer && offerDiscount(offer, locale, (amount) => marketPrice(amount, offer.currency, locale));
  const from =
    multi && offers.every((o) => o.currency === offer?.currency)
      ? fill(t.shop.from, { price })
      : price;
  const pickup = !offer?.available
    ? t.shop.soldOut
    : sellers > 1
      ? fill(t.shop.salons, { n: String(sellers) })
      : fill(words.at, { salon: offer.salon.name });
  const selected = inBasket ?? (!!offer && !multi && basket.includes(offer.productId));
  const type = productType(t, locale, p);
  return (
    <View style={{ gap: 5 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[p.name, p.brand, from, discount?.reference, pickup]
          .filter(Boolean)
          .join(', ')}
        onPress={onOpen}
        style={({ pressed }) => [{ gap: 4 }, pressed && { opacity: 0.65 }]}
      >
        <View style={[styles.photo, surface]}>
          <ProductPhoto id={p.photoId} name={p.name} />
        </View>
        {!!type && <Text style={styles.type}>{type}</Text>}
        <ProductName name={p.name} expanded={expanded} />
        {offer && <OldPrice offer={offer} locale={locale} />}
        {!!from && <Text style={styles.price}>{from}</Text>}
        {(showSalon || !offer?.available || sellers > 1) && (
          <Text style={styles.small}>{pickup}</Text>
        )}
      </Pressable>
      <View pointerEvents="box-none" style={[styles.photo, styles.controls]}>
        <View style={styles.heart}>
          <Heart
            active={saved}
            label={(saved ? words.unsave : words.save) + ': ' + p.name}
            onPress={onSave}
          />
        </View>
        {offer && (selected || offer.available) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              multi
                ? (sellers === 1 && offer.variantLabel ? sizeWords[locale] : words.choose) +
                  ': ' +
                  p.name
                : (selected ? labels.remove : labels.add) + ': ' + p.name + ', ' + offer.salon.name
            }
            onPress={multi ? onOpen : () => toggle(offer.productId)}
            style={styles.center}
          >
            <View style={styles.plus}>
              <Text allowFontScaling={false} style={styles.symbol}>
                {selected ? '−' : '+'}
              </Text>
            </View>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  placeholder: { backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' },
  cap: { width: 10, height: 5, borderRadius: 1, backgroundColor: colors.muted },
  bottle: { width: 20, height: 26, borderRadius: 5, borderWidth: 2, borderColor: colors.muted },
  photo: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 14,
    overflow: 'hidden',
    marginBottom: 3,
  },
  controls: {
    position: 'absolute',
    top: 0,
    right: 0,
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    backgroundColor: 'transparent',
  },
  center: { alignItems: 'center', justifyContent: 'center', minWidth: 44, minHeight: 44 },
  heart: { borderRadius: 22, backgroundColor: colors.favoriteSurface },
  plus: {
    minWidth: 34,
    minHeight: 34,
    borderRadius: 17,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  symbol: { fontSize: 24, lineHeight: 28, color: colors.onAccent },
  type: { fontSize: 14, lineHeight: 17, color: colors.muted },
  name: { fontSize: 16, color: colors.ink, fontWeight: '700' },
  price: { fontSize: 16, color: colors.ink },
  small: { fontSize: 14, color: colors.muted },
}));
