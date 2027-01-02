import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { BusinessApi, Locale, Product } from '../api';
import { monthTitle, todayIn } from '../day';
import { errorText } from '../errors';
import { FormButton, FormView } from '../FormScrollView';
import { fill, type Dictionary } from '../i18n';
import { screenRead } from '../network';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { themedStyles } from '../theme';
import type { SalonChoice } from './SalonsScreen';
import { StockGroup, StockRow, type StockNumbers } from './StockParts';
import { simpleShopWords } from './simpleShopWords';
import { stockWorkWords } from './stockWorkWords';

export interface InternalUseDraft {
  quantity: number;
  /** null = for everybody. */
  staffId: string | null;
}

/** N71 "Do pracy": how many pieces leave the shelf for work, and for whom. */
export function InternalUseForm({
  api,
  t,
  locale,
  salon,
  timeZone,
  product,
  numbers,
  money,
  draft,
  busy,
  locked,
  onChange,
  onSave,
  onCancel,
}: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone?: string;
  product: Product;
  numbers: StockNumbers;
  money: (hundredths: number) => string;
  draft: InternalUseDraft;
  busy: boolean;
  locked: boolean;
  onChange: (draft: InternalUseDraft) => void;
  onSave: (quantity: number) => void;
  onCancel: () => void;
}) {
  const w = stockWorkWords[locale];
  const free = numbers.toSell ?? 0;
  const quantity = Math.min(Math.max(1, draft.quantity), Math.max(1, free));
  const [staff, setStaff] = useState<{ id: string; displayName: string }[] | null>(null);
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const read = screenRead(() => setAttempt((n) => n + 1));
    setFailed('');
    api.staff(salon.orgId, salon.locationId, read.signal).then(
      (list) => !read.signal.aborted && setStaff(list.filter((x) => x.active)),
      (cause) => !read.signal.aborted && setFailed(errorText(cause, t) || t.error.network),
    );
    return () => read.abort();
  }, [api, salon.orgId, salon.locationId, attempt, t]);
  const month = monthTitle(todayIn(timeZone), locale);
  const people = [
    { id: null as string | null, displayName: w.everyone as string },
    ...(staff ?? []),
  ];
  const step = (by: 1 | -1) => onChange({ ...draft, quantity: quantity + by });
  return (
    <FormView style={{ gap: 12 }} testID="internal-use">
      <View>
        <Text role="heading" aria-level={2} style={styles.title}>
          {w.give}
        </Text>
        <Text style={styles.muted}>{fill(w.onShelf, { n: String(free) })}</Text>
      </View>
      <View style={[styles.card, styles.count]}>
        <Text style={[styles.name, { flexGrow: 1 }]}>{w.howMany}</Text>
        <View style={styles.stepper}>
          <Step
            sign="−"
            label={simpleShopWords[locale].fewer}
            disabled={quantity <= 1}
            onPress={() => step(-1)}
          />
          <Text
            style={styles.number}
            accessibilityLabel={`${w.howMany}: ${quantity}`}
            accessibilityLiveRegion="polite"
            testID="internal-use-quantity"
          >
            {quantity}
          </Text>
          <Step
            sign="+"
            label={simpleShopWords[locale].moreStock}
            disabled={quantity >= free}
            onPress={() => step(1)}
          />
        </View>
      </View>
      <Text role="heading" aria-level={3} style={styles.name}>
        {w.forWhom}
      </Text>
      <View role="group" accessibilityLabel={w.forWhom} style={styles.people}>
        {people.map(({ id, displayName }) => {
          const on = draft.staffId === id;
          return (
            <Pressable
              key={id ?? '*'}
              accessibilityRole="button"
              accessibilityLabel={displayName}
              accessibilityState={{ selected: on }}
              onPress={() => onChange({ ...draft, staffId: id })}
              style={[styles.person, on && styles.personOn]}
            >
              <Text style={[styles.name, on && { color: colors.onAccent }]}>{displayName}</Text>
            </Pressable>
          );
        })}
      </View>
      {failed ? (
        <View>
          <ErrorText>{failed}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
        </View>
      ) : null}
      <StockGroup>
        <StockRow label={w.toSell} value={`${free} → ${Math.max(0, free - quantity)}`} />
        <StockRow
          label={w.work}
          sub={w.days30}
          value={`${numbers.work} → ${numbers.work + quantity}`}
        />
        <StockRow
          last
          testID="internal-use-cost"
          label={w.cost}
          sub={month}
          value={
            product.purchasePriceGrosze === null
              ? w.noCost
              : `+${money(product.purchasePriceGrosze * quantity)}`
          }
        />
      </StockGroup>
      {product.active && (product.inMarketplace || product.inSalonShop) ? (
        <Text style={styles.muted}>{w.fewer}</Text>
      ) : null}
      <FormButton
        label={w.confirm}
        busy={busy}
        disabled={locked || free < 1}
        onPress={() => onSave(quantity)}
      />
      <Button kind="link" label={t.products.cancel} disabled={busy} onPress={onCancel} />
    </FormView>
  );
}

function Step({
  sign,
  label,
  disabled,
  onPress,
}: {
  sign: string;
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.step, disabled && { opacity: 0.4 }]}
    >
      <Text aria-hidden style={styles.sign}>
        {sign}
      </Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  title: { fontSize: 22, fontWeight: '700', color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  card: {
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  count: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 12, marginLeft: 'auto' },
  step: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sign: { fontSize: 22, fontWeight: '600', color: colors.ink },
  number: {
    minWidth: 32,
    textAlign: 'center',
    fontSize: 20,
    fontWeight: '700',
    color: colors.ink,
  },
  people: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  person: {
    minHeight: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  personOn: { backgroundColor: colors.accent, borderColor: colors.accent },
}));
