import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { ClientApi, ClientAppointment, Locale, MasterPicks } from '../api';
import type { BoughtAgain } from '../buyAgain';
import { errorText } from '../errors';
import { formatMoment, formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import { nextVisitAt } from '../shop';
import { themedStyles, useTheme } from '../theme';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { homeRow } from './market/homeItems';
import { ProductPhoto } from './market/ProductCard';
import { useUpcomingVisits } from './market/VisitPickup';
import { shortDate } from './market/shortDate';
import { marketHomeWords } from './marketHomeWords';
import { marketWords } from './marketWords';
import { useLargeText } from './useLargeText';
import { useProductLock } from './VisitProductsCard';

/**
 * What the specialist recommended after this visit. The client checks what they want: it is put
 * aside for their next visit in the salon or, without one, goes to the basket. Nothing is chosen
 * for them.
 */
export function PicksCard({
  api,
  t,
  locale,
  visit,
  onBasket,
}: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  visit: ClientAppointment;
  onBasket?: (products: BoughtAgain) => void;
}) {
  useTheme();
  const large = useLargeText();
  const words = marketHomeWords[locale];
  const [selection, setSelection] = useState<MasterPicks['selection']>();
  const [chosen, setChosen] = useState<string[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [hidden, setHidden] = useState(false);
  const [problem, setProblem] = useState('');
  const lock = useProductLock();
  useEffect(() => {
    let live = true;
    withNetworkTimeout(api.masterPicks(visit.id)).then(
      (result) =>
        live && setSelection(Array.isArray(result?.selection?.items) ? result.selection : null),
      () => {
        // The advice is also in "Moje kosmetyki": without it the visit is shown as usual.
      },
    );
    return () => {
      live = false;
    };
  }, [api, visit.id]);
  const visits = useUpcomingVisits(api, !!selection);
  if (!selection || hidden) return null;

  const { slug, currency } = selection;
  const next = nextVisitAt(visits, slug);
  const when = next ? formatMoment(next.start, next.timezone, locale) : '';
  const items = selection.items.filter((p) => chosen.includes(p.productId));
  const sum = formatPrice(
    items.reduce((total, p) => total + p.priceGrosze, 0),
    currency,
    locale,
  );
  async function putAside(visitId: string) {
    if (!lock.acquire()) return;
    setProblem('');
    try {
      for (const { productId } of items) {
        const result = await withNetworkTimeout(
          api.reserveProduct(visitId, productId, 1, { ifAbsent: true }),
        );
        if (
          !result?.reservations?.some((r) => r.productId === productId && r.status === 'reserved')
        )
          throw new TypeError('Missing visit reservation');
        // One by one: what is already put aside stays so when the next one fails.
        setSaved((ids) => [...ids, productId]);
        setChosen((ids) => ids.filter((id) => id !== productId));
      }
    } catch (error) {
      setProblem(errorText(error, t));
    } finally {
      lock.release();
    }
  }
  function toBasket() {
    onBasket?.({
      rows: items.map((p) => ({
        row: homeRow(
          {
            ...p,
            currency,
            salon: { slug, name: p.salon, city: p.city ?? '' },
          },
          selection!.country,
        ),
        quantity: 1,
        marketOfferId: p.marketOfferId,
      })),
      gone: [],
    });
  }
  const title = fill(words.picks, { staff: selection.staff });
  return (
    <View role="region" aria-label={title} style={styles.card} testID="master-picks">
      <View style={{ gap: 2 }}>
        <Text role="heading" aria-level={2} style={styles.title}>
          {title}
        </Text>
        <Text style={styles.muted}>
          {fill(words.usedOn, { date: shortDate(visit.start, visit.timezone, locale) })}
        </Text>
      </View>
      {selection.items.map((p) => {
        const name = [p.brand, p.name].filter(Boolean).join(' · ');
        const price = formatPrice(p.priceGrosze, currency, locale);
        const on = chosen.includes(p.productId);
        if (saved.includes(p.productId))
          return (
            <Text key={p.productId} role="status" style={styles.saved}>
              ✓ {name}. {fill(t.shop.reserved, { when })}
            </Text>
          );
        return (
          <Pressable
            key={p.productId}
            accessibilityRole="checkbox"
            aria-checked={on}
            accessibilityState={{ checked: on, disabled: lock.busy }}
            accessibilityLabel={[name, p.variantLabel, price].filter(Boolean).join(', ')}
            disabled={lock.busy}
            onPress={() => {
              setProblem('');
              setChosen((ids) =>
                on ? ids.filter((id) => id !== p.productId) : [...ids, p.productId],
              );
            }}
            style={styles.row}
          >
            {!large && (
              <View style={styles.photo}>
                <ProductPhoto id={p.photoId} />
              </View>
            )}
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={styles.name}>{name}</Text>
              {!!p.variantLabel && <Text style={styles.muted}>{p.variantLabel}</Text>}
              <Text style={styles.name}>{price}</Text>
            </View>
            <View style={[styles.check, on && styles.checked]}>
              {on && (
                <Text allowFontScaling={false} style={styles.mark}>
                  ✓
                </Text>
              )}
            </View>
          </Pressable>
        );
      })}
      <Text style={styles.muted}>{words.earns}</Text>
      {problem ? <ErrorText>{problem}</ErrorText> : null}
      {items.length > 0 && (next || onBasket) ? (
        <Button
          label={
            (next
              ? fill(words.putAside, { n: String(items.length) })
              : `${marketWords[locale].add} (${items.length})`) +
            ' · ' +
            sum
          }
          busy={lock.busy}
          onPress={() => (next ? void putAside(next.id) : toBasket())}
        />
      ) : null}
      {saved.length < selection.items.length && (
        <Button
          kind="secondary"
          label={t.visits.pushLater}
          disabled={lock.busy}
          onPress={() => setHidden(true)}
        />
      )}
    </View>
  );
}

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
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  photo: { width: 56, height: 56, borderRadius: 10, overflow: 'hidden' },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  saved: { fontSize: 15, color: colors.success },
  check: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: { backgroundColor: colors.accent, borderColor: colors.accent },
  mark: { fontSize: 16, fontWeight: '700', color: colors.onAccent },
}));
