import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { ClientApi, Locale, VisitProducts } from '../api';
import { usedLastTime } from '../bookingProducts';
import { formatPrice } from '../format';
import type { Dictionary } from '../i18n';
import { colors, ErrorText } from '../ui';
import { SoftButton } from './booking/SoftButton';
import { bookingProductsWords } from './bookingProductsWords';
import { ProductPhoto } from './market/ProductCard';
import { useLargeText } from './useLargeText';
import { usedLabels } from './usedLabels';
import type { useVisitQuantity } from './VisitProductsCard';
import { themedStyles } from '../theme';

/** What this salon used at the last visit and can put aside for this one: two at most. */
export function usePreviousProducts(
  api: ClientApi,
  slug: string | undefined,
  data: VisitProducts | null,
) {
  const [used, setUsed] = useState<{ slug: string; ids: string[] }>();
  const wanted = !!slug && !!data?.canChange && data.available.some((p) => p.available);
  useEffect(() => {
    if (!wanted || !slug) return;
    let live = true;
    usedLastTime(api, slug).then(
      (products) => {
        if (live) setUsed({ slug, ids: products.map((p) => p.id) });
      },
      () => {
        // A suggestion only: every product of the salon is still under "Add a product".
      },
    );
    return () => {
      live = false;
    };
  }, [api, slug, wanted]);
  if (!data?.canChange || !used || used.slug !== slug) return [];
  const taken = new Set(
    data.reservations.filter((r) => r.status !== 'expired').map((r) => r.productId),
  );
  return used.ids
    .flatMap((id) => data.available.find((p) => p.id === id && p.available && !taken.has(id)) ?? [])
    .slice(0, 2);
}

export function PreviousProducts(props: {
  products: VisitProducts['available'];
  currency: string;
  quantity: ReturnType<typeof useVisitQuantity>;
  t: Dictionary;
  locale: Locale;
}) {
  const { locale, t, quantity } = props;
  const large = useLargeText();
  const label = usedLabels[locale].reserve;
  if (!props.products.length) return null;
  return (
    <View testID="previous-products">
      <Text role="heading" aria-level={3} style={styles.heading}>
        {bookingProductsWords[locale].previous}
      </Text>
      {props.products.map((p) => {
        const failure = quantity.failures[p.id];
        return (
          <View key={p.id} style={styles.item}>
            <View style={[styles.row, large && styles.stacked]}>
              {p.photoId ? (
                <View style={styles.photo}>
                  <ProductPhoto id={p.photoId} />
                </View>
              ) : null}
              <View style={[styles.text, large && { flexBasis: 'auto' }]}>
                <Text style={styles.name}>{p.name}</Text>
                <Text style={styles.muted}>
                  {formatPrice(p.priceGrosze, props.currency, locale)}
                </Text>
              </View>
              <View>
                <SoftButton
                  label={failure?.change ? t.retry : label}
                  a11yLabel={`${failure?.change ? t.retry : label}: ${p.name}`}
                  disabled={quantity.lock.busy}
                  onPress={() => void quantity.change(p.id, 1)}
                />
              </View>
            </View>
            {failure ? <ErrorText>{failure.message}</ErrorText> : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = themedStyles(() => ({
  heading: { fontSize: 14, color: colors.muted },
  item: { gap: 6, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  photo: { width: 48, height: 48, borderRadius: 8, overflow: 'hidden' },
  text: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, gap: 2 },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
}));
