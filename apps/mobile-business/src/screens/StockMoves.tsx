import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { BusinessApi, Locale, Product, StockHistory } from '../api';
import { clockText } from '../american';
import { shortDay } from '../day';
import { fill, type Dictionary } from '../i18n';
import { Button, colors } from '../ui';
import { themedStyles } from '../theme';
import type { SalonChoice } from './SalonsScreen';
import { StockGroup, StockRow } from './StockParts';
import { stockWorkWords } from './stockWorkWords';

export type StockMove = StockHistory['movements'][number];

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** One line of the full history; a "Do pracy" that still stands can be undone. */
export function StockMoveLine({
  move,
  t,
  locale,
  disabled,
  onUndo,
}: {
  move: StockMove;
  t: Dictionary;
  locale: Locale;
  disabled: boolean;
  onUndo: (useId: string) => void;
}) {
  const p = t.products;
  const w = stockWorkWords[locale];
  const [ask, setAsk] = useState(false);
  const use = move.internalUse;
  const text = [
    `${move.date} ${clockText(move.time)}`,
    p.historyKinds[move.kind],
    fill(p.historyRow, {
      change: signed(move.change),
      after: move.quantityAfter === null ? p.historyNotCounted : String(move.quantityAfter),
    }),
    move.byName,
    move.note,
    use && `${w.forWhom}: ${use.staffName ?? w.everyone}`,
    use?.cancelled && w.undone,
  ]
    .filter(Boolean)
    .join(' · ');
  const pieces = String(-move.change);
  return (
    <View>
      <Text style={styles.muted}>{text}</Text>
      {use && !use.cancelled ? (
        ask ? (
          <View style={styles.ask}>
            <Text style={styles.text}>{fill(w.undoAsk, { n: pieces })}</Text>
            <Button compact label={w.undoYes} disabled={disabled} onPress={() => onUndo(use.id)} />
            <Button compact kind="secondary" label={p.cancel} onPress={() => setAsk(false)} />
          </View>
        ) : (
          <View style={{ alignItems: 'flex-start' }}>
            <Button
              kind="link"
              label={w.undo}
              a11yLabel={`${w.undo} — ${text}`}
              disabled={disabled}
              onPress={() => setAsk(true)}
            />
          </View>
        )
      ) : null}
    </View>
  );
}

/** N71 "Ostatnie ruchy": the last three changes under the product. Says nothing when it cannot. */
export function RecentMoves({
  api,
  salon,
  product,
  t,
  locale,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  product: Product;
  t: Dictionary;
  locale: Locale;
}) {
  const [moves, setMoves] = useState<StockMove[]>([]);
  useEffect(() => {
    let open = true;
    api.stockHistory(salon.orgId, salon.locationId, product.id).then(
      ({ movements }) => open && setMoves(movements.slice(0, 3)),
      () => {
        /* The full history below says why when it is asked for. */
      },
    );
    return () => {
      open = false;
    };
  }, [api, salon.orgId, salon.locationId, product.id, product.stockQuantity]);
  if (!moves.length) return null;
  return (
    <View style={{ gap: 8 }} testID="recent-moves">
      <StockGroup title={stockWorkWords[locale].recent}>
        {moves.map((move, i) => (
          <StockRow
            key={move.id}
            last={i === moves.length - 1}
            label={t.products.historyKinds[move.kind]}
            sub={[
              `${shortDay(move.date + 'T12:00:00Z', 'UTC', locale)} ${clockText(move.time)}`,
              move.internalUse?.staffName ?? move.byName,
            ]
              .filter(Boolean)
              .join(' · ')}
            value={signed(move.change)}
          />
        ))}
      </StockGroup>
    </View>
  );
}

const styles = themedStyles(() => ({
  muted: { color: colors.muted, fontSize: 14 },
  text: { fontSize: 15, color: colors.ink, flexShrink: 1 },
  ask: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
}));
