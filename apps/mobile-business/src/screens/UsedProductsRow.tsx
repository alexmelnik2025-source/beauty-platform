import { useId, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { BusinessApi } from '../api';
import type { VisitSaleProduct } from '../stock';
import { colors, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { ProductPhoto } from './SaleProductRow';
import type { usedProductsWords } from './usedProductsWords';
import { themedStyles } from '../theme';

const SHOWN = 3;

/** "What was used" in one row: the whole row opens the choice, the round "i" says what it is for. */
export function UsedProductsRow({
  api,
  salon,
  words,
  products,
  disabled,
  onOpen,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  words: (typeof usedProductsWords)['pl'];
  products: VisitSaleProduct[];
  disabled: boolean;
  onOpen: () => void;
}) {
  const [explained, setExplained] = useState(false);
  const hintId = useId();
  return (
    <View>
      <View style={styles.row}>
        {/* Under the row, because a button inside a button cannot be reached by a screen reader. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[words.title, ...products.map((product) => product.name)].join(' · ')}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={onOpen}
          style={StyleSheet.absoluteFill}
        />
        <View pointerEvents="none" style={styles.titleBox}>
          <Text aria-hidden style={styles.title}>
            {words.title}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${words.info}: ${words.title}`}
          accessibilityState={{ expanded: explained }}
          aria-expanded={explained}
          aria-describedby={explained ? hintId : undefined}
          onPress={() => setExplained(!explained)}
          style={styles.info}
        >
          <View style={styles.circle}>
            <Text style={styles.letter}>i</Text>
          </View>
        </Pressable>
        <View pointerEvents="none" aria-hidden style={styles.end}>
          {products.slice(0, SHOWN).map((product) => (
            <ProductPhoto
              key={product.id}
              api={api}
              salon={salon}
              cardId={product.catalogProductId ?? null}
            />
          ))}
          {products.length > SHOWN ? (
            <Text style={styles.more}>+{products.length - SHOWN}</Text>
          ) : null}
          {products.length ? (
            <Text style={styles.arrow}>›</Text>
          ) : (
            <View style={styles.add}>
              <Text style={styles.plus}>+</Text>
            </View>
          )}
        </View>
      </View>
      {explained ? (
        <Text nativeID={hintId} style={styles.hint}>
          {words.hint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', minHeight: 44 },
  titleBox: { maxWidth: '100%', flexShrink: 1 },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  info: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  circle: {
    minWidth: 24,
    minHeight: 24,
    borderRadius: 100,
    borderWidth: 1.5,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  letter: { fontSize: 14, fontWeight: '700', color: colors.muted },
  end: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6 },
  more: { fontSize: 14, color: colors.muted },
  arrow: { fontSize: 22, color: colors.muted, paddingLeft: 2 },
  add: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 100,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plus: { fontSize: 22, color: colors.ink },
  hint: { fontSize: 15, lineHeight: 21, color: colors.muted, paddingTop: 4 },
}));
