import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { ClientApi, Locale, VisitProducts } from '../../api';
import { missingProducts } from '../../bookedVisit';
import { withTax } from '../../clientTax';
import { errorText } from '../../errors';
import { formatPrice } from '../../format';
import { fill, type Dictionary } from '../../i18n';
import { Button, Card, colors, ErrorText } from '../../ui';
import { visitRows, type VisitProductsApi } from '../../visitQuantity';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { bookingProductsWords } from '../bookingProductsWords';
import { ProductPhoto } from '../market/ProductCard';
import { useVisitQuantity, VisitProductPicker } from '../VisitProductsCard';
import { visitProductsWords } from '../visitProductsWords';
import { bookingDoneWords } from './bookingDoneWords';
import { SoftButton } from './SoftButton';
import { themedStyles } from '../../theme';

const hasText = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const isPrice = (value: number) => Number.isSafeInteger(value) && value >= 0;

// Dropping a broken row would make a reserved product look unconfirmed.
function completeList(list: VisitProducts) {
  return (
    Array.isArray(list?.reservations) &&
    Array.isArray(list.available) &&
    typeof list.canChange === 'boolean' &&
    typeof list.currency === 'string' &&
    /^[a-z]{3}$/i.test(list.currency) &&
    list.reservations.every(
      (r) =>
        hasText(r?.id) &&
        (r.productId === null || hasText(r.productId)) &&
        hasText(r.name) &&
        ['reserved', 'handed', 'cancelled', 'expired'].includes(r.status) &&
        Number.isSafeInteger(r.quantity) &&
        r.quantity > 0 &&
        isPrice(r.unitPriceGrosze) &&
        isPrice(r.totalGrosze),
    ) &&
    list.available.every(
      (p) =>
        hasText(p?.id) &&
        hasText(p.name) &&
        isPrice(p.priceGrosze) &&
        typeof p.available === 'boolean',
    )
  );
}

type Props = {
  client: ClientApi;
  api: VisitProductsApi;
  t: Dictionary;
  locale: Locale;
  visitId: string;
  /** What the client chose while booking (one id per piece). */
  chosen: readonly string[];
  /** What came of it; null while the products are being put aside. */
  result: { confirmed: number; unconfirmed: number } | null;
  /** A name for a product the visit does not know. */
  nameOf: (productId: string) => string | undefined;
  disabled: boolean;
};

/** Products put aside for the visit booked just now, changed in the same window as on the visit. */
export function BookedProducts(props: Props) {
  return <VisitProductsCard key={props.visitId} {...props} />;
}

function VisitProductsCard(props: Props) {
  const { client, api, t, locale, visitId, chosen, result } = props;
  const [data, setData] = useState<VisitProducts | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const [missing, setMissing] = useState<ReturnType<typeof missingProducts>>();
  const quantity = useVisitQuantity({ client, api, t, visitId, data, setData });
  const settled = !chosen.length || !!result;
  useEffect(() => {
    if (!settled) return;
    let live = true;
    setFailure(null);
    withNetworkTimeout(api.visitProducts(visitId))
      .then((list) => {
        if (!completeList(list)) throw new TypeError('Incomplete product list');
        if (!live) return;
        setData(list);
        setMissing(missingProducts(chosen, list));
      })
      .catch((cause: unknown) => {
        if (live) setFailure({ cause });
      });
    return () => {
      live = false;
    };
    // `chosen` no longer changes once the visit is booked.
  }, [api, visitId, settled, attempt]);

  if (!data) {
    if (!chosen.length) return null;
    return (
      <Card>
        <Text role="status" aria-live="polite" style={styles.text}>
          {result
            ? [
                result.confirmed > 0 &&
                  `✓ ${fill(t.visitProducts.brought, { n: String(result.confirmed) })}`,
                result.unconfirmed > 0 &&
                  fill(t.visitProducts.reserveUnconfirmed, { n: String(result.unconfirmed) }),
              ]
                .filter(Boolean)
                .join(' ')
            : t.visitProducts.reserving}
        </Text>
        {failure ? (
          <>
            <ErrorText>{errorText(failure.cause, t)}</ErrorText>
            <Button
              kind="secondary"
              label={t.retry}
              disabled={props.disabled}
              onPress={() => setAttempt((n) => n + 1)}
            />
          </>
        ) : null}
      </Card>
    );
  }

  const words = bookingDoneWords[locale];
  const money = (amount: number) => formatPrice(amount, data.currency, locale);
  const rows = visitRows(data.reservations).filter((row) => row.status === 'reserved');
  const payment = fill(visitProductsWords[locale].payment, {
    amount: withTax(
      money(rows.reduce((sum, row) => sum + row.totalGrosze, 0)),
      data.plusTax,
      locale,
    ),
  });
  const canAdd = data.canChange && data.available.some((p) => p.available);
  const notHeld = [...(missing ?? [])].map(([id, n]) => {
    const name =
      data.available.find((p) => p.id === id)?.name ??
      data.reservations.find((r) => r.productId === id)?.name ??
      props.nameOf(id);
    return { n, name: name && `${name} × ${n}` };
  });
  const names = notHeld.flatMap(({ name }) => name ?? []).join(', ');
  if (!rows.length && !canAdd && !notHeld.length && !open) return null;

  return (
    <Card>
      <View testID="booked-products" style={styles.content}>
        {rows.length ? (
          <Text role="heading" aria-level={2} style={styles.title}>
            {words.reserved}
          </Text>
        ) : null}
        {rows.map((row) => (
          <View key={row.key} style={styles.row}>
            <View style={styles.photo}>
              <ProductPhoto id={row.photoId} />
            </View>
            <View style={styles.details}>
              <Text style={styles.name}>
                {row.name} × {row.quantity}
              </Text>
              <Text style={styles.muted}>
                {rows.length === 1 ? payment : money(row.totalGrosze)}
              </Text>
            </View>
          </View>
        ))}
        {rows.length > 1 ? <Text style={styles.name}>{payment}</Text> : null}
        {notHeld.length ? (
          <Text role="status" aria-live="polite" style={styles.text}>
            {fill(t.visitProducts.reserveUnconfirmed, {
              n: `${notHeld.reduce((sum, { n }) => sum + n, 0)}${names && ` (${names})`}`,
            })}
          </Text>
        ) : null}
        {(rows.length ? data.canChange : canAdd) ? (
          <SoftButton
            label={rows.length ? words.change : bookingProductsWords[locale].heading}
            disabled={props.disabled}
            onPress={() => {
              // The client decides again from here: the first result is no longer news.
              setMissing(undefined);
              setOpen(true);
            }}
          />
        ) : null}
      </View>
      {open ? (
        <VisitProductPicker
          data={data}
          quantity={quantity}
          t={t}
          locale={locale}
          close={() => setOpen(false)}
        />
      ) : null}
    </Card>
  );
}

const styles = themedStyles(() => ({
  content: { gap: 12 },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  photo: { width: 44, height: 44 },
  details: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0, gap: 2 },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
  text: { fontSize: 15, lineHeight: 21, color: colors.ink },
  muted: { fontSize: 14, lineHeight: 20, color: colors.muted },
}));
