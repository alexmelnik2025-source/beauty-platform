import { Platform, StyleSheet, Text, View } from 'react-native';
import { percentText } from '../commissions';
import type { Locale } from '../api';
import { colors, Pressable } from '../ui';
import { purchaseNet } from './productFormModel';
import { formWords } from './productFormWords';

export function Toggle({
  label,
  value,
  strong,
  onChange,
}: {
  label: string;
  strong?: boolean;
  value: boolean;
  onChange: (b: boolean) => void;
}) {
  return (
    <Pressable
      // React Native Web handles Enter for switches, but reserves Space for buttons.
      onKeyDown={
        Platform.OS === 'web'
          ? (event) => {
              if (event.nativeEvent.key !== ' ') return;
              event.preventDefault();
              if (!event.nativeEvent.repeat) onChange(!value);
            }
          : undefined
      }
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      aria-checked={value}
      onPress={() => onChange(!value)}
      style={s.row}
    >
      <Text style={[s.text, s.grow, strong && { fontWeight: '600' }]}>{label}</Text>
      <View
        style={{
          width: 48,
          padding: 3,
          borderRadius: 18,
          backgroundColor: value ? colors.ink : colors.line,
          alignItems: value ? 'flex-end' : 'flex-start',
        }}
      >
        <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: colors.card }} />
      </View>
    </Pressable>
  );
}

function hasVatRate(vat: number | null | undefined): vat is number {
  return typeof vat === 'number' && vat > 0 && vat <= 100 && Number.isInteger(vat * 10);
}

/** What the purchase field holds now; a salon that does not pay VAT is not asked about it. */
export function purchaseLabel(locale: Locale, vat: number | null | undefined, hasVat: boolean) {
  const w = formWords[locale];
  if (!hasVatRate(vat)) return w.cost;
  return hasVat ? w.costWithVat.replace('{percent}', percentText(vat, locale)) : w.costNet;
}

/** Under the purchase field: "My price includes VAT", what will be saved, and what to add. */
export function PurchaseVat({
  locale,
  vat,
  cost,
  hasVat,
  money,
  onChange,
}: {
  locale: Locale;
  vat: number | null | undefined;
  cost: string;
  hasVat: boolean;
  money: (n: number) => string;
  onChange: (hasVat: boolean) => void;
}) {
  const w = formWords[locale];
  const showVat = hasVatRate(vat);
  const net = showVat && hasVat ? purchaseNet(cost, true, vat) : null;
  const [before, after] = w.costSaved.split('{amount}');
  return (
    <View style={{ gap: 6 }}>
      {showVat ? <Toggle strong label={w.costHasVat} value={hasVat} onChange={onChange} /> : null}
      {net != null && (
        <Text style={s.text} testID="purchase-net" accessibilityLiveRegion="polite">
          {before}
          <Text style={{ fontWeight: '700' }}>{money(net)}</Text>
          {after}
        </Text>
      )}
      <Text style={s.caption}>{w.costHint}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  grow: { flex: 1, minWidth: 0 },
  text: { color: colors.ink, fontSize: 16 },
  caption: { color: colors.muted, fontSize: 13 },
});
