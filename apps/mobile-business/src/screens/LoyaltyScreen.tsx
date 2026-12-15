import { loyaltyInfo } from '../locales/loyaltyInfo';
import { chipStyles } from './chipStyles';
import { FormField } from '../formFields';
import { useFormDraft } from '../formDrafts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type LoyaltyProgram,
  type LoyaltyTransaction,
} from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import {
  cashbackForm,
  cashbackToSave,
  operationLine,
  operationTitle,
  type CashbackForm,
} from '../loyalty';
import { BonusRulesSection } from './BonusRulesSection';
import { EarnRulesSection } from './EarnRulesSection';
import { TiersSection } from './TiersSection';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';

export function LoyaltyScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  onBack: () => void;
}) {
  const { api, t, salon, onBack } = props;
  const l = t.loyalty;
  const [program, setProgram] = useState<LoyaltyProgram | null>(null);

  const [operations, setOperations] = useState<LoyaltyTransaction[]>([]);
  const [services, setServices] = useState<{ id: string; name: string }[]>([]);
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);
  const [changes, setChanges, clearSubmitted] = useFormDraft<Partial<CashbackForm>>(
    `loyalty.cashback.${salon.orgId}.${salon.locationId}`,
    {},
  );
  const [helpOpen, setHelpOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    let active = true;
    setLoadError('');
    void Promise.all([
      api.loyaltyProgram(salon.orgId),
      api.loyaltyTransactions(salon.orgId, 100),
      api.services(salon.orgId, salon.locationId),
      api.products(salon.orgId, salon.locationId),
    ])
      .then(([next, history, services, catalog]) => {
        if (!active) return;
        setProgram(next);
        setOperations(history);
        setServices(services.filter((s) => s.active));
        setProducts(catalog.products);
      })
      .catch((cause) => {
        if (active) setLoadError(errorText(cause, t));
      });
    return () => {
      active = false;
    };
  }, [api, salon, t, attempt]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const form = program && { ...cashbackForm(program), ...changes };
  function edit(patch: Partial<CashbackForm>) {
    setChanges((current) => ({ ...current, ...patch }));
    setError('');
    setInfo('');
    if (problem && Object.hasOwn(patch, problem)) setProblem(undefined);
  }
  async function save() {
    if (!program || !form || pending.current) return;
    const result = cashbackToSave(form, program.version);
    if (!result.body) {
      if (result.field !== 'cashback') setAdvanced(true);
      return setProblem(result.field);
    }
    pending.current = true;
    setBusy(true);
    setError('');
    setInfo('');
    try {
      setProgram(await api.saveLoyaltyProgram(salon.orgId, result.body));
      clearSubmitted();
      setInfo(l.rulesSaved);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setError(l.conflict);
        setAttempt((n) => n + 1);
      } else setError(errorText(cause, t));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function field(key: 'cashback' | 'months' | 'minBalance' | 'spendCap', max: number) {
    if (!form) return null;
    const message =
      key === 'minBalance'
        ? t.day.tillInvalid
        : fill(l.numberRange, { min: key === 'months' ? '1' : '0', max: String(max) });
    return (
      <Field
        label={l[key]}
        value={form[key]}
        decimal={key === 'minBalance'}
        error={problem === key ? message : undefined}
        onChange={(value) => edit({ [key]: value })}
      />
    );
  }
  function choices(
    label: string,
    category: 'spendServices' | 'spendProducts',
    ids: 'spendServiceIds' | 'spendProductIds',
    items: { id: string; name: string }[],
  ) {
    if (!form) return null;
    const selected = form[ids];
    return (
      <View style={{ gap: 6 }}>
        <Chip
          label={label}
          on={form[category]}
          onPress={() => edit({ [category]: !form[category] })}
        />
        {form[category] && items.length > 0 && (
          <View style={styles.row}>
            {items.map((item) => (
              <Chip
                key={item.id}
                label={item.name}
                on={selected.includes(item.id)}
                onPress={() =>
                  edit({
                    [ids]: selected.includes(item.id)
                      ? selected.filter((id) => id !== item.id)
                      : [...selected, item.id],
                  })
                }
              />
            ))}
          </View>
        )}
      </View>
    );
  }
  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <View style={styles.row}>
        <Button kind="link" label={l.back} onPress={onBack} />
      </View>
      <View style={styles.row}>
        <Heading>{l.title}</Heading>
        <Button
          kind="link"
          label="i"
          a11yLabel={loyaltyInfo[props.locale]}
          expanded={helpOpen}
          onPress={() => setHelpOpen(!helpOpen)}
        />
      </View>
      {loadError ? (
        <>
          <ErrorText>{loadError}</ErrorText>
          <Button label={t.day.refresh} onPress={() => setAttempt((n) => n + 1)} />
        </>
      ) : !form ? (
        <Text>{t.loading}</Text>
      ) : null}
      {program && form && (
        <>
          <Card>
            <Chip
              label={form.enabled ? l.on : l.off}
              on={form.enabled}
              onPress={() => edit({ enabled: !form.enabled })}
            />
            {field('cashback', 50)}
            {helpOpen && (
              <Card>
                <Text style={styles.label}>{l.spendOn}</Text>
                <Text style={styles.muted}>{l.selectedOnly}</Text>
                <Text style={styles.muted}>{l.earnHint}</Text>
                <Text style={styles.muted}>{l.tiersHint}</Text>
                <Text style={styles.muted}>{l.bonusRulesHint}</Text>
              </Card>
            )}
            <Button
              kind="secondary"
              label={l.moreSettings + (advanced ? ' ▾' : ' ▸')}
              expanded={advanced}
              onPress={() => setAdvanced(!advanced)}
            />
            {advanced && (
              <>
                <Text style={styles.section}>{l.spendOn}</Text>
                {choices(t.services.title, 'spendServices', 'spendServiceIds', services)}
                {choices(t.products.title, 'spendProducts', 'spendProductIds', products)}
                {field('spendCap', 100)}
                {field('minBalance', 100000)}
                {field('months', 1200)}
              </>
            )}
            <Button label={l.rulesSave} busy={busy} onPress={save} />
            {error && <ErrorText>{error}</ErrorText>}
            {info && (
              <Text role="status" style={styles.info}>
                {info}
              </Text>
            )}
          </Card>
          <Disclosure label={l.tiers}>
            <TiersSection api={api} t={t} locale={props.locale} salon={salon} />
          </Disclosure>
          <Disclosure label={l.bonusRules}>
            <BonusRulesSection api={api} t={t} locale={props.locale} salon={salon} />
          </Disclosure>
          <Disclosure label={l.earn}>
            <EarnRulesSection
              api={api}
              t={t}
              salon={salon}
              program={program}
              services={services}
              onSaved={setProgram}
            />
          </Disclosure>
          {operations.length > 0 && (
            <Disclosure label={l.history}>
              {operations.map((entry) => (
                <Card key={entry.id}>
                  <Text style={styles.text}>{operationTitle(entry, t)}</Text>
                  <Text style={styles.muted}>
                    {operationLine(entry, t, props.locale, props.timeZone, salon.currency)}
                  </Text>
                  {entry.note ? <Text style={styles.muted}>{entry.note}</Text> : null}
                </Card>
              ))}
            </Disclosure>
          )}
        </>
      )}
    </ScrollView>
  );
}

function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        kind="secondary"
        label={label + (open ? ' ▾' : ' ▸')}
        expanded={open}
        onPress={() => setOpen(!open)}
      />
      {open && children}
    </>
  );
}

function Field(props: {
  label: string;
  value: string;
  decimal?: boolean;
  error?: string;
  onChange: (value: string) => void;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={styles.label}>{props.label}</Text>
      <FormField
        error={props.error}
        accessibilityLabel={props.label}
        value={props.value}
        onChangeText={props.onChange}
        keyboardType={props.decimal ? 'decimal-pad' : 'number-pad'}
        style={styles.input}
      />
    </View>
  );
}

function Chip(props: { label: string; on: boolean; onPress: () => void; a11yLabel?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.a11yLabel ?? props.label}
      aria-pressed={props.on}
      accessibilityState={{ selected: props.on }}
      onPress={props.onPress}
      style={[styles.chip, props.on && styles.chipOn]}
    >
      <Text style={[styles.chipText, props.on && { color: '#fff' }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 12 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  name: { fontSize: 17, fontWeight: '600', color: colors.ink },
  section: { fontSize: 20, fontWeight: '700', color: colors.ink, marginTop: 12 },
  text: { fontSize: 15, color: colors.ink },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted },
  muted: { color: colors.muted, fontSize: 15 },
  info: { color: '#2e7d32', fontSize: 15 },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  chip: {
    ...chipStyles.button,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { ...chipStyles.label, fontSize: 15, color: colors.ink },
});
