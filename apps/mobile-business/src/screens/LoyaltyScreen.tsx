import { FormScrollView as ScrollView } from '../FormScrollView';
import { loyaltyResultsWords } from '../loyaltyResultsWords';
import { loyaltyCount, loyaltyWords } from '../loyaltyWords';
import { LoyaltySaveError, LoyaltyCloseLabel, Setting, styles } from './LoyaltyControls';
import { LoyaltyResults } from './LoyaltyResults';
import { LoyaltySpendSheet } from './LoyaltySpendSheet';
import { FormField } from '../formFields';
import { useFormDraft } from '../formDrafts';
import { loyaltySections, useLoyaltyLoad, validProgramBase } from './useLoyaltyLoad';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, type ScrollViewInstance, Text, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type LoyaltyProgram,
  type LoyaltyProgramSave,
} from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { currencySign } from '../money';
import {
  inCurrencies,
  loyaltyMoney,
  cashbackForm,
  cashbackToSave,
  mayManageLoyalty,
  operationLine,
  operationTitle,
  type CashbackForm,
} from '../loyalty';
import { BonusRulesSection } from './BonusRulesSection';
import { EarnRulesSection } from './EarnRulesSection';
import { TiersSection } from './TiersSection';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import type { SalonChoice } from './SalonsScreen';

function hasProgramSettings(program: LoyaltyProgram) {
  return (
    validProgramBase(program) &&
    Array.isArray(program.earnRules) &&
    program.earnRules.every(
      (rule) =>
        typeof rule?.serviceId === 'string' &&
        typeof rule.locationId === 'string' &&
        typeof rule.serviceName === 'string' &&
        Number.isInteger(rule.points),
    )
  );
}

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
  const sections = loyaltySections(api, salon);
  const rules = useLoyaltyLoad(sections.program, t, l.title);
  const program = rules.data && hasProgramSettings(rules.data) ? rules.data : null;
  const history = useLoyaltyLoad(sections.history, t, l.history);
  const services = useLoyaltyLoad(sections.services, t, t.services.title);
  const products = useLoyaltyLoad(sections.products, t, t.products.title);
  const [changes, setChanges, clearSubmitted] = useFormDraft<Partial<CashbackForm>>(
    `loyalty.cashback.${salon.orgId}.${salon.locationId}`,
    {},
  );

  const [openedExtras, setOpenedExtras] = useState(false);
  const [section, setSection] = useState<'tiers' | 'promos' | 'results' | 'main'>('main');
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

  // Branches in two currencies share the numbers of the program: both are named.
  const currencies = program?.currencies?.length
    ? program.currencies
    : [program?.currency ?? salon.currency];
  const form = program && { ...cashbackForm(program), ...changes };
  function edit(patch: Partial<CashbackForm>) {
    // On return, apply the draft over the latest version of the untouched fields.
    sections.program.invalidate();
    setChanges((current) => ({ ...current, ...patch }));
    setError('');
    setInfo('');
    if (problem && Object.hasOwn(patch, problem)) setProblem(undefined);
  }
  function saveProgram(body: LoyaltyProgramSave) {
    return rules.commit(
      api.saveLoyaltyProgram(salon.orgId, body).then((saved) => {
        if (!hasProgramSettings(saved)) throw new ApiError(502, 'Incomplete loyalty program');
        return saved;
      }),
    );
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
      if (!(await saveProgram(result.body))) return;
      if (!active.current) return;
      if (expanded && !spend) sections.program.invalidate();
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
        label={fill(l[key], { currency: inCurrencies(currencies, currencySign) })}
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
  // The offline banner retries all pending reads together. Let the catalog
  // recover separately, but never wait for the program or block an explicit open.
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
      <Heading>
        {
          {
            main: l.title,
            tiers: l.tiers,
            promos: w.promos,
            results: loyaltyResultsWords[props.locale].title,
          }[section]
        }
      </Heading>
      {rules.notice}
      {rules.data && !program && !rules.notice && (
        <>
          <ErrorText>{t.error.generic}</ErrorText>
          <Button
            kind="secondary"
            label={t.day.refresh}
            a11yLabel={t.day.refresh + ' · ' + l.title}
            onPress={rules.refresh}
          />
        </>
      )}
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
                  if (!(await saveProgram(body))) return;
                  if (!active.current) return;
                  setInfo(l.rulesSaved);
                }}
                disabled={busy}
                onSaved={() => {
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
                      value={inCurrencies(currencies, (currency) =>
                        loyaltyMoney(Number(form.minBalance), currency, props.locale),
                      )}
                      onPress={() => setEditing(true)}
                    />
                    <Setting
                      label={w.expiry}
                      value={form.months ? fill(w.months, { n: form.months }) : w.unlimited}
                      onPress={() => setEditing(true)}
                    />
                  </>
                )}
                {currencies.length > 1 && <Text style={styles.muted}>{l.sameNumber}</Text>}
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
        </>
      )}
      <View
        style={
          !program
            ? { display: 'none' }
            : main
              ? { backgroundColor: colors.card, paddingHorizontal: 16, borderRadius: 16 }
              : undefined
        }
      >
        <View style={{ display: main || section === 'tiers' ? 'flex' : 'none' }}>
          {loadingCatalog && !openedExtras ? (
            <Setting label={l.tiers} value="" onPress={() => open('tiers')} />
          ) : (
            <TiersSection
              api={api}
              t={t}
              locale={props.locale}
              salon={salon}
              currencies={currencies}
              cashback={program?.cashbackPercent}
              open={section === 'tiers'}
              onOpen={() => open('tiers')}
            />
          )}
        </View>
        <View style={{ display: main || section === 'promos' ? 'flex' : 'none' }}>
          {loadingCatalog && !openedExtras ? (
            <Setting label={w.promos} value="" onPress={() => open('promos')} />
          ) : (
            <BonusRulesSection
              api={api}
              t={t}
              locale={props.locale}
              salon={salon}
              currencies={currencies}
              open={section === 'promos'}
              onOpen={() => open('promos')}
              general={program?.cashbackPercent ?? 5}
            />
          )}
        </View>
        {/* The salon's money: the server refuses it to a specialist with these settings. */}
        {main && mayManageLoyalty(salon.role) ? (
          <Setting
            label={loyaltyResultsWords[props.locale].row}
            value=""
            onPress={() => open('results')}
          />
        ) : null}
        {section === 'results' ? (
          <LoyaltyResults api={api} t={t} locale={props.locale} salon={salon} />
        ) : null}
      </View>
      {program && main && (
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
                  {operationLine(
                    entry,
                    t,
                    props.locale,
                    props.timeZone,
                    entry.currency ?? currencies[0],
                  )}
                </Text>
                {entry.note ? <Text style={styles.muted}>{entry.note}</Text> : null}
              </Card>
            ))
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
