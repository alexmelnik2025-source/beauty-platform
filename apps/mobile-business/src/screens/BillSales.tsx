import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { BusinessApi, Locale, VisitProductSales } from '../api';
import { visitMoney } from '../checkout';
import { fill, type Dictionary } from '../i18n';
import { splitVolume } from '../productVolume';
import { colors, ErrorText, Pressable } from '../ui';
import { ProductPhoto } from './SaleProductRow';
import type { SalonChoice } from './SalonsScreen';
import { StepButton } from './SaleSheet';
import { saleProductsWords } from './saleProductsWords';
import { themedStyles } from '../theme';

type Sale = VisitProductSales['sales'][number];

/** The products on the bill of a visit under its service, and "Sale +" below them. */
export function BillSales({
  api,
  t,
  locale,
  salon,
  sales,
  cardId,
  error,
  disabled,
  correct,
  onSell,
}: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  sales: Sale[];
  cardId: (productId: string | null) => string | null;
  error?: string;
  disabled: boolean;
  /** Who sold it and "Remove", under the product that was tapped. */
  correct?: (sale: Sale) => ReactNode;
  onSell?: () => void;
}) {
  const [open, setOpen] = useState<string>();
  const words = saleProductsWords[locale];
  const money = (grosze: number) => visitMoney(grosze, salon.currency, locale, true);
  return (
    <View testID="visit-bill-sales">
      {sales.map((sale) => {
        const { name, volume } = splitVolume(sale.name.trim());
        const title = sale.quantity > 1 ? `${name} ×\u00a0${sale.quantity}` : name;
        const seller = sale.saleStaffName
          ? fill(words.by, { name: sale.saleStaffName })
          : sale.saleStaffId === null
            ? t.businessMenu.orders.withoutStaff
            : null;
        const details = [volume, seller].filter(Boolean).join(' · ');
        const amount = money(sale.totalGrosze);
        const expanded = open === sale.id;
        return (
          <View key={sale.id} style={styles.line} testID="bill-sale">
            <Pressable
              accessibilityRole={correct ? 'button' : undefined}
              accessibilityLabel={[title, details, amount].filter(Boolean).join(' · ')}
              accessibilityState={correct ? { expanded } : undefined}
              aria-expanded={correct ? expanded : undefined}
              disabled={!correct}
              onPress={() => setOpen(expanded ? undefined : sale.id)}
              style={styles.row}
            >
              <ProductPhoto api={api} salon={salon} cardId={cardId(sale.productId)} />
              <View style={styles.text}>
                <Text style={styles.name}>{title}</Text>
                {details ? <Text style={styles.muted}>{details}</Text> : null}
              </View>
              <Text style={styles.amount}>{amount}</Text>
            </Pressable>
            {expanded ? correct?.(sale) : null}
          </View>
        );
      })}
      {onSell ? (
        <View style={[styles.line, styles.row]}>
          <Text aria-hidden style={[styles.name, { flexShrink: 1 }]}>
            {words.sale}
          </Text>
          <View style={{ marginLeft: 'auto' }}>
            <StepButton label={words.sale} sign="+" disabled={disabled} onPress={onSell} />
          </View>
        </View>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  line: { borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: 8 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
  },
  text: { flexGrow: 1, flexShrink: 1, flexBasis: 110, minWidth: 0 },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  amount: { marginLeft: 'auto', fontSize: 16, fontWeight: '700', color: colors.ink },
}));
