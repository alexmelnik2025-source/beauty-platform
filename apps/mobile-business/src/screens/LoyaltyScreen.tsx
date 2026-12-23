import { FormScrollView as ScrollView } from '../FormScrollView';
import { loyaltyCount, loyaltyWords } from '../loyaltyWords';
import { LoyaltySaveError, LoyaltyCloseLabel, Setting, styles } from './LoyaltyControls';
import { LoyaltySpendSheet } from './LoyaltySpendSheet';
import { FormField } from '../formFields';
import { useFormDraft } from '../formDrafts';
import { useLoyaltyLoad } from './useLoyaltyLoad';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, type ScrollViewInstance, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale } from '../api';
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
import { Button, Card, colors, Heading, Pressable } from '../ui';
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
      <LoyaltyContent key={props.salon.orgId + '.' + props.salon.locationId} {...props} />
    </LoyaltyCloseLabel.Provider>
  );
}
function LoyaltyContent(props: LoyaltyProps) {
  const { api, t, salon, onBack } = props;
  const l = t.loyalty;
  const { orgId, locationId } = salon;
  const rules = useLoyaltyLoad(
    useCallback((signal: AbortSignal) => api.loyaltyProgram(orgId, signal), [api, orgId]),
    t,
    l.title,
  );
  const { data: program, setData: setProgram } = rules;
  const history = useLoyaltyLoad(
    useCallback((signal: AbortSignal) => api.loyaltyTransactions(orgId, 100, signal), [api, orgId]),
    t,
    l.history,
  );
  const services = useLoyaltyLoad(
    useCallback(
      async (signal: AbortSignal) =>
        (await api.services(orgId, locationId, signal)).filter((s) => s.active),
      [api, orgId, locationId],
    ),
    t,
    t.services.title,
  );
  const products = useLoyaltyLoad(
    useCallback(
      async (signal: AbortSignal) => (await api.products(orgId, locationId, signal)).products,
      [api, orgId, locationId],
    ),
    t,
    t.products.title,
  );
  const [changes, setChanges, clearSubmitted] = useFormDraft<Partial<CashbackForm>>(
    `loyalty.cashback.${salon.orgId}.${salon.locationId}`,
    {},
  );
  const [openedExtras, setOpenedExtras] = useState(false);
  const [section, setSection] = useState<'tiers' | 'promos' | 'main'>('main');
  const scroll = useRef<ScrollViewInstance>(null);
  const [editing, setEditing] = useState(false);
  const expanded = editing || Object.keys(changes).some((key) => key !== 'enabled');
  const switchOnly = !expanded && changes.enabled !== undefined;
  const [spend, setSpend] = useState<'services' | 'products'>();
  const w = loyaltyWords[props.locale];
  const main = section === 'main';
  function open(next: typeof section) {
    setOpenedExtras(true);
    setSection(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }

  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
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
    if (!program || !form || rules.blocked || pending.current) return;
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
      const saved = await api.saveLoyaltyProgram(salon.orgId, result.body);
      if (!active.current) return;
      setProgram(saved);
      setError('');
      clearSubmitted();
      setSpend(undefined);
      setEditing(false);
      setProblem(undefined);
      setInfo(l.rulesSaved);
    } catch (cause) {
      if (!active.current) return;
      if (cause instanceof ApiError && cause.status === 409) {
        setError(l.conflict);
        rules.refresh();
      } else setError(errorText(cause, t) || t.offline.title);
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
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
  const saveError =
    !spend && error ? <LoyaltySaveError message={error} offline={t.offline.title} /> : null;
  // Prioritize the main rules on slow connections. Load the extra sections on demand
  // or prefetch them once the initial catalog requests have settled.
  const loadingCatalog = services.initial || products.initial;
  const catalogOffline = services.offline || products.offline;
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
      {rules.notice}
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
                    <Text style={styles.bold}>
                      {catalogOffline ? null : loadingCatalog ? t.loading : toggleLabel}
                    </Text>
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
                    <Button
                      label={l.rulesSave}
                      disabled={rules.blocked}
                      busy={busy}
                      onPress={() => save(form)}
                    />
                  </>
                )}
              </Card>
              <EarnRulesSection
                api={api}
                t={t}
                locale={props.locale}
                salon={salon}
                program={program}
                services={services.data}
                onConflict={rules.refresh}
                refreshNotice={rules.notice}
                general={form.cashback}
                field={expanded && field('cashback', 50)}
                saveGeneral={async (cashback) => {
                  const body = cashbackToSave(
                    { ...cashbackForm(program), cashback },
                    program.version,
                  ).body;
                  if (!body) throw new Error();
                  const saved = await api.saveLoyaltyProgram(salon.orgId, body);
                  if (!active.current) return;
                  setProgram(saved);
                  setInfo(l.rulesSaved);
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
                {services.data ? (
                  <Setting
                    label={t.services.title}
                    value={summary(form.spendServices, form.spendServiceIds)}
                    onPress={() => choose('services')}
                  />
                ) : (
                  <View>
                    <Text style={styles.bold}>{t.services.title}</Text>
                    {services.notice}
                  </View>
                )}
                {products.data ? (
                  <Setting
                    label={t.products.title}
                    value={summary(form.spendProducts, form.spendProductIds, true)}
                    onPress={() => choose('products')}
                  />
                ) : (
                  <View>
                    <Text style={styles.bold}>{t.products.title}</Text>
                    {products.notice}
                  </View>
                )}
                {spend && (
                  <LoyaltySpendSheet
                    t={t}
                    locale={props.locale}
                    form={form}
                    services={services.data}
                    products={products.data}
                    refreshNotice={rules.notice}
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
                  <Button
                    label={l.rulesSave}
                    disabled={rules.blocked}
                    busy={busy}
                    onPress={() => save(form)}
                  />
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
              {loadingCatalog && !openedExtras ? (
                <Setting label={l.tiers} value="" onPress={() => open('tiers')} />
              ) : (
                <TiersSection
                  api={api}
                  t={t}
                  locale={props.locale}
                  salon={salon}
                  open={section === 'tiers'}
                  onOpen={() => open('tiers')}
                />
              )}
            </View>
            <View style={{ display: section === 'tiers' ? 'none' : 'flex' }}>
              {loadingCatalog && !openedExtras ? (
                <Setting label={w.promos} value="" onPress={() => open('promos')} />
              ) : (
                <BonusRulesSection
                  api={api}
                  t={t}
                  locale={props.locale}
                  salon={salon}
                  open={section === 'promos'}
                  onOpen={() => open('promos')}
                  general={program.cashbackPercent ?? 5}
                />
              )}
            </View>
          </View>
          {main && (
            <>
              <Text style={styles.section} role="heading">
                {l.history}
              </Text>
              {!history.data ? (
                history.notice
              ) : history.data.length === 0 ? (
                <Text style={styles.muted}>{l.noHistory}</Text>
              ) : (
                history.data.map((entry) => (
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
