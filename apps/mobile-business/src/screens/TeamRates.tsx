import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type StaffCommissions } from '../api';
import { withNetworkTimeout } from './HistoryScreen';
import {
  commissionChanges,
  parsePercent,
  percentInput,
  percentText,
  rateFields,
  type RateDraft,
} from '../commissions';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import { FormScrollView } from '../FormScrollView';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, Pressable } from '../ui';
import { commissionsCache } from './CommissionsSection';
import type { SalonChoice } from './SalonsScreen';

type Rate = keyof RateDraft;
type Props = {
  person: StaffCommissions['staff'][number];
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  locale: Locale;
  onSaved: (result: StaffCommissions) => void;
};

export function TeamRates(props: Props) {
  const { person, salon, t, locale } = props;
  const [editing, edit] = useState<Rate | null>(null);
  if (salon.role === 'staff') return null;
  return (
    <Card>
      <Text role="heading" aria-level={2} style={styles.name}>
        {t.team.earns}
      </Text>
      {rateFields.map((field) => {
        const label = field === 'commissionPercent' ? t.team.services : t.team.products;
        const percent = person[field];
        const value = percent == null ? '—' : percentText(percent, locale);
        const row = (
          <>
            <Text style={styles.label}>{label}</Text>
            <Text style={styles.name}>{value}</Text>
          </>
        );
        return salon.role === 'owner' ? (
          <Pressable
            key={field}
            accessibilityRole="button"
            accessibilityLabel={label + ' ' + value}
            style={styles.row}
            onPress={() => edit(field)}
          >
            {row}
            <Text aria-hidden style={styles.arrow}>
              ›
            </Text>
          </Pressable>
        ) : (
          <View key={field} style={styles.row}>
            {row}
          </View>
        );
      })}
      {editing && salon.role === 'owner' && (
        <RateSheet {...props} initial={editing} close={() => edit(null)} />
      )}
    </Card>
  );
}

function RateSheet({
  person,
  salon,
  api,
  t,
  locale,
  initial,
  close,
  onSaved,
}: Props & { initial: Rate; close: () => void }) {
  const [draft, setDraft] = useState({
    commissionPercent: percentInput(person.commissionPercent, locale),
    productCommissionPercent: percentInput(person.productCommissionPercent ?? 0, locale),
  });
  const [error, setError] = useState<{ field: Rate; message: string }>();
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const result = commissionChanges(person, draft);
  const dismiss = () => {
    if (!writing.current) close();
  };
  async function save() {
    if (writing.current || salon.role !== 'owner') return;
    if (result.invalid)
      return setError({ field: result.invalid, message: t.reports.commissionInvalid });
    writing.current = true;
    setBusy(true);
    setError(undefined);
    try {
      let updated: StaffCommissions;
      try {
        updated = await withNetworkTimeout(
          api.setCommission(salon.orgId, salon.locationId, person.staffId, result.change),
        );
      } catch (e) {
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408) throw e;
        // A missing response does not tell us whether the server applied the change.
        commissionsCache.clear(salon);
        updated = await withNetworkTimeout(api.commissions(salon.orgId, salon.locationId));
      }
      commissionsCache.set(salon, updated);
      onSaved(updated);
      close();
    } catch (e) {
      commissionsCache.clear(salon);
      setError({
        field:
          result.change.commissionPercent !== undefined
            ? 'commissionPercent'
            : 'productCommissionPercent',
        message: errorText(e, t) || t.error.network,
      });
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  function example(field: Rate) {
    const price = field === 'commissionPercent' ? 170 : 100;
    const label = field === 'commissionPercent' ? t.team.haircutExample : t.team.productExample;
    const rate = parsePercent(draft[field]);
    const amount =
      rate === undefined || (rate === null && field === 'commissionPercent')
        ? '—'
        : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
            Math.round(price * (rate ?? 0)) / 100,
          ) +
          ' ' +
          salon.currency;
    return (
      <Text key={field} style={styles.caption}>
        {fill(label, { price: price + ' ' + salon.currency })}{' '}
        <Text style={styles.amount}>{amount}</Text>
      </Text>
    );
  }
  return (
    <Modal transparent animationType="slide" onRequestClose={dismiss}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel={t.team.cancel}
          onPress={dismiss}
        />
        <View style={styles.sheet}>
          <FormScrollView contentContainerStyle={styles.content}>
            <View style={styles.handle} />
            <Text role="heading" style={styles.title}>
              {t.team.earns} {person.displayName}
            </Text>
            <View style={styles.fields}>
              {rateFields.map((field) => {
                const label = field === 'commissionPercent' ? t.team.services : t.team.products;
                return (
                  <View key={field} style={styles.field}>
                    <Text style={styles.caption}>{label}</Text>
                    <View>
                      <FormField
                        accessibilityLabel={label + ' %'}
                        autoFocus={initial === field}
                        selectTextOnFocus
                        keyboardType="decimal-pad"
                        value={draft[field]}
                        editable={!busy}
                        style={styles.input}
                        error={error?.field === field ? error.message : undefined}
                        onChangeText={(value) => {
                          setDraft((current) => ({ ...current, [field]: value }));
                          setError(undefined);
                        }}
                      />
                      <Text pointerEvents="none" aria-hidden style={styles.suffix}>
                        %
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
            <View style={styles.example}>{rateFields.map(example)}</View>
            <Button
              label={t.reports.commissionSave}
              busy={busy}
              disabled={!!result.change && !Object.keys(result.change).length}
              onPress={() => void save()}
            />
          </FormScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  label: { flex: 1, fontSize: 16, color: colors.ink },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  arrow: { fontSize: 20, color: colors.muted },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '95%',
  },
  content: { padding: 16, paddingTop: 10, paddingBottom: 32, gap: 16 },
  handle: {
    backgroundColor: colors.line,
    borderRadius: 2,
    width: 40,
    height: 4,
    alignSelf: 'center',
  },
  title: { fontSize: 21, fontWeight: '700', color: colors.ink },
  fields: { flexDirection: 'row', gap: 12, flexWrap: 'wrap' },
  field: { flexGrow: 1, flexBasis: 120, gap: 6 },
  caption: { fontSize: 15, color: colors.ink },
  input: {
    minHeight: 54,
    fontSize: 20,
    color: colors.ink,
    fontWeight: '600',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    paddingLeft: 10,
    paddingRight: 36,
  },
  suffix: { position: 'absolute', right: 10, top: 14, color: colors.muted, fontSize: 18 },
  example: { backgroundColor: colors.background, padding: 12, borderRadius: 14, gap: 4 },
  amount: { fontWeight: '700' },
});
