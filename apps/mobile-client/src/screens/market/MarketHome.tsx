import type { ReactNode } from 'react';
import { ActivityIndicator, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import type { ClientApi, Locale, MarketHome as Home } from '../../api';
import { useMarketPrice } from '../../clientMarket';
import { distanceText, formatMoment } from '../../format';
import { fill, type Dictionary } from '../../i18n';
import { inBasket, type Basket } from '../../shop';
import { colors, Heading, Pressable } from '../../ui';
import { themedStyles, useTheme } from '../../theme';
import { SoftButton } from '../booking/SoftButton';
import { buyAgainWords } from '../buyAgainWords';
import { marketHomeWords } from '../marketHomeWords';
import { marketWords } from '../marketWords';
import { useLargeText } from '../useLargeText';
import { BlockTitle } from './BlockTitle';
import { homeCard, homeRow, type HomeItem } from './homeItems';
import { ProductCard, ProductPhoto } from './ProductCard';
import { shortDate } from './shortDate';
import { VisitPickup } from './VisitPickup';

/** At most four blocks with the categories; "near you" gives its place to what is this person's. */
export function homeBlocks(home: Home | undefined) {
  const own = [home?.nextVisit, home?.masterPicks, home?.buyAgain].filter(Boolean).length;
  return {
    personal: own > 0,
    nearby: own < 3 ? home?.nearby : undefined,
    any: own > 0 || !!home?.nearby,
  };
}

/** One product of a list: its picture and name open it, the button puts it into the basket. */
export function ProductRow({
  item,
  note,
  first,
  locale,
  action,
  onOpen,
}: {
  /** Without a price it is not on sale now: there is nothing to open. */
  item: Pick<HomeItem, 'name' | 'brand' | 'variantLabel' | 'photoId'> &
    Partial<Pick<HomeItem, 'priceGrosze' | 'currency'>>;
  note?: string;
  first: boolean;
  locale: Locale;
  action?: ReactNode;
  onOpen?: () => void;
}) {
  useTheme();
  const large = useLargeText();
  const marketPrice = useMarketPrice();
  const name = [item.brand, item.name].filter(Boolean).join(' · ');
  const price =
    item.priceGrosze !== undefined && item.currency
      ? marketPrice(item.priceGrosze, item.currency, locale)
      : '';
  const details = [item.variantLabel, note].filter(Boolean).join(' · ');
  return (
    <View style={[styles.row, !first && styles.line, large && styles.stacked]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[name, details, price].filter(Boolean).join(', ')}
        disabled={!onOpen}
        onPress={onOpen}
        style={[styles.open, large && { flex: undefined }]}
      >
        <View style={styles.photo}>
          <ProductPhoto id={item.photoId} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={styles.name}>{name}</Text>
          {!!details && <Text style={styles.muted}>{details}</Text>}
          {!!price && <Text style={styles.name}>{price}</Text>}
        </View>
      </Pressable>
      {action}
    </View>
  );
}

export type HomeActions = {
  basket: Basket;
  saved: string[];
  onSave: (id: string) => void;
  onOpen: (item: HomeItem) => void;
  onToggle: (item: HomeItem) => void;
};

export function AddButton({
  item,
  locale,
  actions,
}: {
  item: HomeItem;
  locale: Locale;
  actions: Pick<HomeActions, 'basket' | 'onToggle'>;
}) {
  const inside = inBasket(actions.basket, homeRow(item).offers[0]!);
  const label = inside ? marketWords[locale].added : marketHomeWords[locale].add;
  return (
    <View>
      <SoftButton
        label={label}
        a11yLabel={label + ': ' + item.name}
        onPress={() => actions.onToggle(item)}
      />
    </View>
  );
}

export function MarketHome({
  home,
  locale,
  t,
  actions,
  onVisit,
}: {
  home: Home;
  locale: Locale;
  t: Dictionary;
  actions: HomeActions;
  onVisit: () => void;
}) {
  useTheme();
  const large = useLargeText();
  const marketPrice = useMarketPrice();
  const width = Math.min(640, useWindowDimensions().width) - 32;
  const words = marketHomeWords[locale];
  const { nextVisit, masterPicks, buyAgain } = home;
  const { nearby } = homeBlocks(home);
  const visitAt =
    nextVisit &&
    formatMoment(nextVisit.startAt, nextVisit.timezone, locale) +
      ' · ' +
      nextVisit.items[0]!.salon.name;
  return (
    <View style={{ gap: 18 }}>
      {nextVisit && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={words.pickup + ', ' + visitAt}
          onPress={onVisit}
          style={styles.card}
        >
          <View style={styles.open}>
            <View style={styles.photo}>
              <ProductPhoto id={nextVisit.items[0]!.photoId} />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={styles.name}>{words.pickup}</Text>
              <Text style={styles.muted}>{visitAt}</Text>
            </View>
            <Text aria-hidden style={styles.arrow}>
              ›
            </Text>
          </View>
        </Pressable>
      )}
      {masterPicks && (
        <View style={{ gap: 8 }}>
          <BlockTitle
            title={fill(words.picks, { staff: masterPicks.staff })}
            note={fill(words.usedOn, {
              date: shortDate(masterPicks.startAt, masterPicks.timezone, locale),
            })}
          />
          <View style={styles.card}>
            {masterPicks.items.slice(0, 3).map((item, i) => (
              <ProductRow
                key={item.productId}
                item={item}
                first={!i}
                locale={locale}
                onOpen={() => actions.onOpen(item)}
                action={<AddButton item={item} locale={locale} actions={actions} />}
              />
            ))}
          </View>
          <Text style={styles.muted}>{words.earns}</Text>
        </View>
      )}
      {buyAgain && (
        <View style={{ gap: 8 }}>
          <BlockTitle title={buyAgainWords[locale].again} />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 10 }}
          >
            {buyAgain.map((item) => {
              const price = marketPrice(item.priceGrosze, item.currency, locale);
              return (
                <Pressable
                  key={item.productId}
                  accessibilityRole="button"
                  accessibilityLabel={[item.brand, item.name, item.variantLabel, price]
                    .filter(Boolean)
                    .join(', ')}
                  onPress={() => actions.onOpen(item)}
                  style={{ width: large ? width * 0.6 : (width - 20) / 3, gap: 4 }}
                >
                  <View style={styles.tile}>
                    <ProductPhoto id={item.photoId} />
                  </View>
                  <Text numberOfLines={2} style={styles.small}>
                    {item.name}
                  </Text>
                  <Text style={styles.name}>{price}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}
      {nearby && (
        <View style={{ gap: 8 }}>
          <BlockTitle title={words.near} />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 10 }}
          >
            {nearby.map((item) => {
              const card = homeCard(item);
              return (
                <View key={item.productId} style={{ width: large ? width : (width - 10) / 2 }}>
                  <ProductCard
                    product={card}
                    t={t}
                    locale={locale}
                    expanded={large}
                    saved={actions.saved.includes(card.id)}
                    selected={inBasket(actions.basket, card.offers[0]!)}
                    onSave={() => actions.onSave(card.id)}
                    onOpen={() => actions.onOpen(item)}
                    onToggle={() => actions.onToggle(item)}
                  />
                  {item.distanceKm != null && (
                    <Text style={styles.muted}>
                      {distanceText(t.catalog.distance, item.distanceKm, locale, undefined)}
                    </Text>
                  )}
                </View>
              );
            })}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

/** "Odbierz przy wizycie": what the salon of the next visit has, put aside for it with one tap. */
export function VisitItems({
  api,
  visit,
  locale,
  t,
  onOpen,
}: {
  api: ClientApi;
  visit: NonNullable<Home['nextVisit']>;
  locale: Locale;
  t: Dictionary;
  onOpen: (item: HomeItem) => void;
}) {
  useTheme();
  const { salon } = visit.items[0]!;
  // VisitPickup looks for the visit of the salon that sells; here it is known already.
  const visits = [
    {
      id: visit.appointmentId,
      start: visit.startAt,
      timezone: visit.timezone,
      status: 'confirmed',
      salon: { slug: salon.slug },
    },
  ] as Parameters<typeof VisitPickup>[0]['visits'];
  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 2 }}>
        <Heading>{marketHomeWords[locale].pickup}</Heading>
        <Text style={styles.muted}>
          {formatMoment(visit.startAt, visit.timezone, locale)} · {salon.name}
        </Text>
      </View>
      {visit.items.map((item) => (
        <View key={item.productId} style={styles.card}>
          <ProductRow item={item} first locale={locale} onOpen={() => onOpen(item)} />
          <VisitPickup
            api={api}
            visits={visits}
            t={t}
            locale={locale}
            offer={homeRow(item).offers[0]!}
            name={item.name}
          />
        </View>
      ))}
    </View>
  );
}

export function NearButton({
  locale,
  locating,
  refused,
  onPress,
}: {
  locale: Locale;
  locating: boolean;
  refused: boolean;
  onPress: () => void;
}) {
  if (locating) return <ActivityIndicator color={colors.ink} />;
  return (
    <View style={{ gap: 4 }}>
      <SoftButton outline label={marketHomeWords[locale].nearShow} onPress={onPress} />
      {refused && (
        <Text role="status" style={styles.muted}>
          {marketWords[locale].noDistance}
        </Text>
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    borderWidth: 1,
    borderRadius: 14,
    borderColor: colors.line,
    backgroundColor: colors.card,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  line: { borderTopWidth: 1, borderColor: colors.line },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  open: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
  photo: { width: 56, height: 56, borderRadius: 10, overflow: 'hidden' },
  tile: { width: '100%', aspectRatio: 1, borderRadius: 12, overflow: 'hidden' },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  small: { fontSize: 14, color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  arrow: { fontSize: 22, color: colors.muted },
}));
