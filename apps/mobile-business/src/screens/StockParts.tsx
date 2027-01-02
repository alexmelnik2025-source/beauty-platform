import { type ReactNode } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { Locale, ProductList } from '../api';
import { colors, Pressable } from '../ui';
import { themedStyles } from '../theme';
import { stockWorkWords } from './stockWorkWords';

export interface StockNumbers {
  /** Free to sell; null = the salon does not count it. */
  toSell: number | null;
  aside: number;
  /** Taken for work in the last 30 days and not taken back. */
  work: number;
}

/** One product's numbers, or the whole stock's without `productId`. */
export function stockNumbers(inventory: ProductList | null, productId?: string): StockNumbers {
  const mine = (row: { productId: string }) => !productId || row.productId === productId;
  const sum = (rows: { productId: string; quantity: number }[] | undefined) =>
    (rows ?? []).filter(mine).reduce((n, row) => n + row.quantity, 0);
  const held = new Map(inventory?.reserved?.map((row) => [row.productId, row.quantity]));
  const counted = (inventory?.products ?? []).filter(
    (x) => x.stockQuantity !== null && (!productId || x.id === productId),
  );
  return {
    toSell: counted.length
      ? counted.reduce((n, x) => n + Math.max(0, x.stockQuantity! - (held.get(x.id) ?? 0)), 0)
      : null,
    aside: sum(inventory?.reserved),
    work: sum(inventory?.inWork30Days),
  };
}

/** N71: "Do sprzedaży · Odłożone · W pracy". */
export function StockTiles({ numbers, locale }: { numbers: StockNumbers; locale: Locale }) {
  const w = stockWorkWords[locale];
  const { fontScale } = useWindowDimensions();
  const tiles: [string, string, string?][] = [
    [w.toSell, numbers.toSell === null ? '—' : String(numbers.toSell)],
    [w.aside, String(numbers.aside)],
    [w.work, String(numbers.work), w.days30],
  ];
  return (
    <View style={styles.tiles} testID="stock-tiles">
      {tiles.map(([label, value, hint]) => (
        <View
          key={label}
          accessible
          accessibilityLabel={[label, hint, value].filter(Boolean).join(', ')}
          style={[styles.tile, { flexBasis: 84 * Math.max(1, fontScale) }]}
        >
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.number}>{value}</Text>
          {hint ? <Text style={styles.hint}>{hint}</Text> : null}
        </View>
      ))}
    </View>
  );
}

/** One row of a card: a title with a smaller line under it, a value, and "›" when it opens. */
export function StockRow({
  label,
  a11yLabel,
  sub,
  value,
  expanded,
  disabled,
  last,
  warn,
  testID,
  onPress,
}: {
  label: string;
  a11yLabel?: string;
  sub?: string;
  value?: string;
  expanded?: boolean;
  disabled?: boolean;
  last?: boolean;
  /** The value needs a look. */
  warn?: boolean;
  testID?: string;
  onPress?: () => void;
}) {
  const inside = (
    <>
      <View style={styles.rowText}>
        <Text style={styles.name}>{label}</Text>
        {sub ? <Text style={styles.sub}>{sub}</Text> : null}
      </View>
      <View style={styles.rowValue}>
        {value ? (
          <Text
            style={[styles.name, { textAlign: 'right' }, warn && { color: colors.danger }]}
            testID={testID && testID + '-value'}
          >
            {value}
          </Text>
        ) : null}
        {onPress ? (
          <Text aria-hidden style={styles.sub}>
            {expanded ? '⌄' : '›'}
          </Text>
        ) : null}
      </View>
    </>
  );
  const style = [styles.row, !last && styles.line, disabled && { opacity: 0.5 }];
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11yLabel ?? label}
      accessibilityHint={[value, sub].filter(Boolean).join(' · ') || undefined}
      accessibilityState={{ expanded, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={style}
      testID={testID}
    >
      {inside}
    </Pressable>
  ) : (
    <View style={style} testID={testID}>
      {inside}
    </View>
  );
}

export function StockGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <>
      {title ? (
        <Text role="heading" aria-level={2} style={styles.title}>
          {title}
        </Text>
      ) : null}
      <View style={styles.card}>{children}</View>
    </>
  );
}

const styles = themedStyles(() => ({
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    padding: 9,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  label: { color: colors.muted, fontSize: 13 },
  number: { color: colors.ink, fontSize: 22, fontWeight: '700' },
  hint: { color: colors.muted, fontSize: 12 },
  title: { fontSize: 17, fontWeight: '700', color: colors.ink },
  card: {
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    justifyContent: 'space-between',
    minHeight: 52,
    paddingVertical: 8,
    columnGap: 10,
  },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  rowText: { flexGrow: 1, flexShrink: 1, flexBasis: 120, minWidth: 0 },
  rowValue: {
    flexDirection: 'row',
    flexShrink: 1,
    alignItems: 'center',
    gap: 8,
    marginLeft: 'auto',
  },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  sub: { fontSize: 14, color: colors.muted, flexShrink: 1 },
}));
