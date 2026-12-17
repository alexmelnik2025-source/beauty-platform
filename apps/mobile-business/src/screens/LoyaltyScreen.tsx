import { FormScrollView as ScrollView } from '../FormScrollView';
import { loyaltyCount, loyaltyWords } from '../loyaltyWords';
import { LoyaltyCloseLabel, Setting, styles } from './LoyaltyControls';
import { LoyaltySpendSheet } from './LoyaltySpendSheet';
import { FormField } from '../formFields';
import { useFormDraft } from '../formDrafts';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, type ScrollViewInstance, Text, View } from 'react-native';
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
  loyaltyMoney,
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

type LoyaltyProps = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  onBack: () => void;
};
export function LoyaltyScreen(props: LoyaltyProps) {
  return (
    <LoyaltyCloseLabel.Provider value={props.t.visit.close}>
      <LoyaltyContent {...props} />
    </LoyaltyCloseLabel.Provider>
  );
}
function LoyaltyContent(props: LoyaltyProps) {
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
  const [section, setSection] = useState<'tiers' | 'promos' | 'main'>('main');
  const scroll = useRef<ScrollViewInstance>(null);
  const [editing, setEditing] = useState(false);
  const expanded = editing || Object.keys(changes).some((key) => key !== 'enabled');
  const switchOnly = !expanded && changes.enabled !== undefined;
  const [spend, setSpend] = useState<'services' | 'products'>();
  const w = loyaltyWords[props.locale];
  const main = section === 'main';
  function open(next: typeof section) {
    setSection(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }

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
        if (active) setLoadError(errorText(cause, t) || t.offline.title);
      });
    return () => {
      active = false;
    };
  }, [api, salon, t, attempt]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (main) onBack();
      else setSection('main');
      return true;
    });
    return () => sub.remove();
  }, [main, onBack]);

  const form = program && { ...cashbackForm(program), ...changes };
  function edit(patch: Partial<CashbackForm>) {
    setChanges((current) => ({ ...current, ...patch }));
    setError('');
    setInfo('');
    if (problem && Object.hasOwn(patch, problem)) setProblem(undefined);
  }
  async function save(values: CashbackForm) {
    if (!program || !form || pending.current) return;
    const result = cashbackToSave(values, program.version);
    if (!result.body) {
      if (spend)
        edit({
          spendServices: values.spendServices,
          spendProducts: values.spendProducts,
          spendServiceIds: values.spendServiceIds,
          spendProductIds: values.spendProductIds,
        });
      setSpend(undefined);
      setEditing(true);
      return setProblem(result.field);
    }
    pending.current = true;
    setBusy(true);
    setInfo('');
    try {
      setProgram(await api.saveLoyaltyProgram(salon.orgId, result.body));
      setError('');
      clearSubmitted();
      setSpend(undefined);
      setEditing(false);
      setProblem(undefined);
      setInfo(l.rulesSaved);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setError(l.conflict);
        setAttempt((n) => n + 1);
      } else setError(errorText(cause, t) || (spend ? t.offline.title : ''));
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
        disabled={busy}
        label={l[key]}
        value={form[key]}
        decimal={key === 'minBalance'}
        error={problem === key ? message : undefined}
        onChange={(value) => edit({ [key]: value })}
      />
    );
  }

  function summary(allowed: boolean, ids: string[], products = false) {
    return !allowed
      ? w.disabled
      : ids.length
        ? loyaltyCount(props.locale, products ? 'products' : 'selected', ids.length)
        : w.all;
  }
  function choose(next: typeof spend) {
    if (!busy) {
      setError('');
      setInfo('');
      setSpend(next);
    }
  }
  const saveError = !spend && error ? <ErrorText>{error}</ErrorText> : null;
  const toggleLabel = form?.enabled ? l.on : l.off;
  return (
    <ScrollView ref={scroll} contentContainerStyle={{ padding: 18, gap: 12 }}>
      <View style={styles.row}>
        <Button
          kind="link"
          label={main ? l.back : '‹ ' + l.title}
          onPress={() => (main ? onBack() : open('main'))}
        />
      </View>
      <Heading>{main ? l.title : section === 'tiers' ? l.tiers : w.promos}</Heading>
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
          {main && (
            <>
              <Card>
                <Pressable
                  accessibilityRole="switch"
                  aria-checked={form.enabled}
                  accessibilityLabel={toggleLabel}
                  accessibilityHint={form.enabled ? w.on : w.off}
                  disabled={busy}
                  accessibilityState={{ checked: form.enabled, disabled: busy }}
                  onPress={() => edit({ enabled: !form.enabled })}
                  style={styles.row}
                >
                  <View style={styles.flex}>
                    <Text style={styles.bold}>{toggleLabel}</Text>
                    <Text style={styles.muted}>{form.enabled ? w.on : w.off}</Text>
                  </View>
                  <View
                    style={[
                      { backgroundColor: colors.muted, borderRadius: 17, width: 52, padding: 3 },
                      form.enabled && styles.black,
                    ]}
                  >
                    <View
                      style={{
                        backgroundColor: colors.card,
                        width: 25,
                        height: 25,
                        borderRadius: 13,
                        alignSelf: form.enabled ? 'flex-end' : 'flex-start',
                      }}
                    />
                  </View>
                </Pressable>
                {switchOnly && (
                  <>
                    {saveError}
                    <Button label={l.rulesSave} busy={busy} onPress={() => save(form)} />
                  </>
                )}
              </Card>
              <EarnRulesSection
                api={api}
                t={t}
                locale={props.locale}
                salon={salon}
                program={program}
                services={services}
                general={form.cashback}
                field={expanded && field('cashback', 50)}
                saveGeneral={async (cashback) => {
                  const body = cashbackToSave(
                    { ...cashbackForm(program), cashback },
                    program.version,
                  ).body;
                  if (!body) throw new Error();
                  try {
                    setProgram(await api.saveLoyaltyProgram(salon.orgId, body));
                    setInfo(l.rulesSaved);
                  } catch (e) {
                    if (e instanceof ApiError && e.status === 409) setAttempt((n) => n + 1);
                    throw e;
                  }
                }}
                disabled={busy}
                onSaved={(next) => {
                  setProgram(next);
                  setInfo(l.earnSaved);
                }}
              />
              <Text role="heading" style={styles.section}>
                {w.spend}
              </Text>
              <Text style={styles.muted}>{w.spendHint}</Text>
              <Card>
                <Setting
                  label={t.services.title}
                  value={summary(form.spendServices, form.spendServiceIds)}
                  onPress={() => choose('services')}
                />
                <Setting
                  label={t.products.title}
                  value={summary(form.spendProducts, form.spendProductIds, true)}
                  onPress={() => choose('products')}
                />
                {spend && (
                  <LoyaltySpendSheet
                    t={t}
                    locale={props.locale}
                    form={form}
                    services={services}
                    products={products}
                    startProducts={spend === 'products'}
                    close={() => choose(undefined)}
                    busy={busy}
                    error={error}
                    save={save}
                  />
                )}
                {expanded ? (
                  <>
                    {field('spendCap', 100)}
                    {field('minBalance', 100000)}
                    {field('months', 1200)}
                  </>
                ) : (
                  <>
                    <Setting
                      label={w.cap}
                      value={form.spendCap + '%'}
                      onPress={() => setEditing(true)}
                    />
                    <Setting
                      label={w.balance}
                      value={loyaltyMoney(Number(form.minBalance), salon.currency, props.locale)}
                      onPress={() => setEditing(true)}
                    />
                    <Setting
                      label={w.expiry}
                      value={form.months ? fill(w.months, { n: form.months }) : w.unlimited}
                      onPress={() => setEditing(true)}
                    />
                  </>
                )}
              </Card>
              {expanded && (
                <>
                  {saveError}
                  <Button label={l.rulesSave} busy={busy} onPress={() => save(form)} />
                  <Button
                    kind="link"
                    label={l.cancel}
                    disabled={busy}
                    onPress={() => {
                      clearSubmitted();
                      setEditing(false);
                      setProblem(undefined);
                      setError('');
                    }}
                  />
                </>
              )}
              {!expanded && !switchOnly && saveError}
              {info && (
                <Text role="status" style={styles.info}>
                  {info}
                </Text>
              )}
              <Text role="heading" style={styles.section}>
                {w.more}
              </Text>
            </>
          )}
          <View
            style={
              main
                ? { backgroundColor: colors.card, paddingHorizontal: 16, borderRadius: 16 }
                : undefined
            }
          >
            <View style={{ display: section === 'promos' ? 'none' : 'flex' }}>
              <TiersSection
                api={api}
                t={t}
                locale={props.locale}
                salon={salon}
                open={section === 'tiers'}
                onOpen={() => open('tiers')}
              />
            </View>
            <View style={{ display: section === 'tiers' ? 'none' : 'flex' }}>
              <BonusRulesSection
                api={api}
                t={t}
                locale={props.locale}
                salon={salon}
                open={section === 'promos'}
                onOpen={() => open('promos')}
                general={program.cashbackPercent ?? 5}
              />
            </View>
          </View>
          {main && (
            <>
              <Text style={styles.section} role="heading">
                {l.history}
              </Text>
              {operations.length === 0 ? (
                <Text style={styles.muted}>{l.noHistory}</Text>
              ) : (
                operations.map((entry) => (
                  <Card key={entry.id}>
                    <Text style={styles.text}>{operationTitle(entry, t)}</Text>
                    <Text style={styles.muted}>
                      {operationLine(entry, t, props.locale, props.timeZone, salon.currency)}
                    </Text>
                    {entry.note ? <Text style={styles.muted}>{entry.note}</Text> : null}
                  </Card>
                ))
              )}
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}

function Field(props: {
  disabled: boolean;
  label: string;
  value: string;
  decimal?: boolean;
  error?: string;
  onChange: (value: string) => void;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={styles.bold}>{props.label}</Text>
      <FormField
        editable={!props.disabled}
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
