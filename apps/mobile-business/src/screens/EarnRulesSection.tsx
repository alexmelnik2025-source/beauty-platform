import { useCallback, useMemo, useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, Text, useWindowDimensions, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type LoyaltyProgram } from '../api';
import { toggled } from '../bonusRules';
import {
  earnRows,
  earnServices,
  earnToSave,
  hasSavedEarnRules,
  MAX_EARN,
  type EarnRulesSave,
  type EarnRows,
  type EarnService,
} from '../earnRules';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { FormField } from '../formFields';
import { fill, type Dictionary } from '../i18n';
import { earnGroups, loyaltyMoney, replaceEarnGroup } from '../loyalty';
import { groupHintWithoutRate, loyaltyWords, loyaltyCount } from '../loyaltyWords';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import { AddButton, CatalogChoice, LoyaltySheet, styles } from './LoyaltyControls';
import { loyaltySections } from './useLoyaltyLoad';
import type { SalonChoice } from './SalonsScreen';

type Draft = { base?: boolean; previous: number | null; rate: string; ids: string[] };

export function EarnRulesSection(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  program: LoyaltyProgram;
  services: EarnService[] | null;
  onConflict: () => void;
  refreshNotice: ReactNode;
  onSaved: () => void;
  general: string;
  field: ReactNode;
  saveGeneral: (cashback: string) => Promise<void>;
  disabled: boolean;
}) {
  const { api, t, locale, salon, program, general } = props;
  const { width, fontScale } = useWindowDimensions();
  const stackRate = width <= 320 || fontScale >= 1.5;
  const w = loyaltyWords[locale];
  const l = t.loyalty;
  const [draft, setDraft, clear] = useFormDraft<Draft | null>(
    `loyaltyGroup.${salon.orgId}.${salon.locationId}`,
    null,
  );
  const base = draft?.base;
  const [search, setSearch] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const services = useMemo(
    () => earnServices(program, salon.locationId, props.services ?? []),
    [program, salon.locationId, props.services],
  );
  const overrides = useMemo(() => earnRows(program, salon.locationId), [program, salon.locationId]);
  const groups = useMemo(() => earnGroups(services, overrides), [services, overrides]);
  const query = search.trim().toLocaleLowerCase(locale);
  const names = useMemo(
    () => services.map((s) => s.name.toLocaleLowerCase(locale)),
    [services, locale],
  );
  const results = useMemo(
    () => (query ? services.filter((_, index) => names[index]!.includes(query)) : services),
    [services, names, query],
  );
  const selected = useMemo(
    () =>
      new Set(
        base ? services.filter((s) => overrides[s.id] === undefined).map((s) => s.id) : draft?.ids,
      ),
    [base, services, overrides, draft?.ids],
  );
  const toggle = useCallback(
    (id: string) => setDraft((current) => current && { ...current, ids: toggled(current.ids, id) }),
    [setDraft],
  );
  if (!props.services)
    return (
      <>
        <Text role="heading" style={styles.section}>
          {w.earn}
        </Text>
        {props.field}
      </>
    );
  const money = (amount: number) => loyaltyMoney(amount, salon.currency, locale);
  const generalRate =
    /^\d+$/.test(general.trim()) && Number(general) <= MAX_EARN ? Number(general) : null;
  const other = groups.find((g) => g.rate && g.rate !== generalRate);
  function serviceHint(id: string) {
    const rate = overrides[id];
    if (rate !== undefined && rate !== String(draft?.previous)) return rate + '%';
    return generalRate === null ? l.earnGeneral : generalRate + '%';
  }
  function close() {
    if (busy) return;
    setSearch('');
    setInvalid(false);
    setError('');
    clear();
  }
  async function save() {
    if (!draft || pending.current || props.refreshNotice || props.disabled) return;
    setError('');
    const rate = draft.rate.trim();
    if (!/^\d{1,6}$/.test(rate) || Number(rate) > MAX_EARN) return setInvalid(true);

    pending.current = true;
    setBusy(true);
    try {
      if (base) await props.saveGeneral(rate);
      else {
        const next = replaceEarnGroup(overrides, draft.previous, rate, draft.ids);
        const checked = checkEarnRows(next, services);
        if ('invalidId' in checked) return setInvalid(true);
        if (
          !(await loyaltySections(api, salon).program.save(
            api.saveLoyaltyEarnRules(salon.orgId, salon.locationId, checked.save).then((saved) => {
              // Do not publish an incomplete program or discard the draft.
              if (!hasSavedEarnRules(saved)) throw new Error('Invalid earn rules');
              return saved;
            }),
          ))
        )
          return;
        if (active.current) props.onSaved();
      }
      if (active.current) close();
    } catch (e) {
      if (!active.current) return;
      if (e instanceof ApiError && e.status === 409) {
        setError(l.conflict);
        props.onConflict();
      } else setError(errorText(e, t) || t.offline.title);
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }
  return (
    <>
      <Text role="heading" style={styles.section}>
        {w.earn}
      </Text>
      <Text style={styles.muted}>{w.earnHint}</Text>
      <Card>
        {groups.map(({ rate, services: items }) => {
          const title =
            rate === null
              ? w.general
              : rate === 0
                ? w.zero
                : loyaltyCount(locale, 'services', items.length);
          const value = rate ?? generalRate;
          const percent = value === null ? '—' : value + '%';
          const names = items.map((s) => s.name).join(', ');
          return (
            <View key={rate ?? 'general'}>
              <Pressable
                accessibilityRole="button"
                disabled={props.disabled || (rate === null && !!props.field)}
                accessibilityHint={names || undefined}
                accessibilityLabel={w.change + ' · ' + title + ' · ' + percent}
                onPress={() =>
                  setDraft({
                    base: rate === null,
                    previous: rate,
                    rate: rate === null ? general : String(rate),
                    ids: items.map((s) => s.id),
                  })
                }
                style={[styles.row, styles.wrap, styles.line]}
              >
                <View
                  style={[
                    styles.badge,
                    rate === 0
                      ? {
                          backgroundColor: colors.card,
                          borderStyle: 'dashed',
                          borderColor: colors.line,
                          borderWidth: 1,
                        }
                      : rate !== null && styles.black,
                  ]}
                >
                  <Text style={[styles.rate, rate ? styles.white : null]}>{percent}</Text>
                </View>
                <View style={styles.details}>
                  <Text style={styles.bold}>{title}</Text>
                  {names ? <Text style={styles.muted}>{names}</Text> : null}
                </View>
                {!(rate === null && props.field) && (
                  <Text style={[styles.bold, styles.pill]}>{w.change}</Text>
                )}
              </Pressable>
              {rate === null && props.field}
            </View>
          );
        })}
        {!services.length && <Text style={styles.muted}>{l.noServices}</Text>}
        {generalRate !== null && (
          <Text style={styles.example}>
            {fill(w.example, { price: money(100), bonus: money(generalRate) })}
            {other && ` (${other.services[0]!.name} — ${money(other.rate!)})`}
          </Text>
        )}
      </Card>
      {!!services.length && (
        <AddButton
          disabled={props.disabled}
          label={w.newGroup}
          onPress={() => setDraft({ previous: null, rate: '', ids: [] })}
        />
      )}
      {draft && (
        <LoyaltySheet
          title={base ? w.general : w.group}
          cancel={l.cancel}
          close={close}
          footer={
            <>
              {props.refreshNotice}
              {error && <ErrorText>{error}</ErrorText>}
              <Button
                label={w.save + ' · ' + loyaltyCount(locale, 'services', selected.size)}
                disabled={
                  !!props.refreshNotice || (!base && draft.previous === null && !draft.ids.length)
                }
                busy={busy}
                onPress={save}
              />
            </>
          }
        >
          <View style={stackRate ? { gap: 10 } : styles.row}>
            <FormField
              accessibilityLabel={w.rate}
              editable={!busy}
              value={draft.rate}
              onChangeText={(rate) => {
                setDraft({ ...draft, rate });
                setInvalid(false);
              }}
              keyboardType="number-pad"
              error={invalid ? fill(l.numberRange, { min: '0', max: String(MAX_EARN) }) : undefined}
              containerStyle={{ width: stackRate ? '100%' : 100 }}
              style={[styles.input, styles.rate, { textAlign: 'center' }]}
            />
            <Text style={[!stackRate && styles.flex, styles.muted]}>{w.rate}</Text>
          </View>
          <FormField
            accessibilityLabel={w.search}
            placeholder={w.search}
            value={search}
            onChangeText={setSearch}
            style={styles.input}
          />
          <View>
            {results.map((s) => (
              <CatalogChoice
                id={s.id}
                key={s.id}
                disabled={busy || base}
                label={s.name}
                checked={selected.has(s.id)}
                toggle={toggle}
                hint={selected.has(s.id) ? undefined : serviceHint(s.id)}
              />
            ))}
            {!results.length && <Text style={styles.muted}>{w.noResults}</Text>}
          </View>
          {/* Collapse spaces at line breaks in the web preview. */}
          <Text style={{ ...styles.muted, ...(Platform.OS === 'web' && { whiteSpace: 'normal' }) }}>
            {base
              ? w.generalHint
              : generalRate === null
                ? groupHintWithoutRate[locale]
                : fill(w.groupHint, { rate: String(generalRate) })}
          </Text>
        </LoyaltySheet>
      )}
    </>
  );
}
/** Keep the field identity even when two services share a name. */
export function checkEarnRows(
  rows: EarnRows,
  services: EarnService[],
): { invalidId: string } | { save: EarnRulesSave } {
  const save: EarnRulesSave = { rules: [] };
  for (const service of services) {
    const value = (rows[service.id] ?? '').trim();
    if (/\s/.test(value)) return { invalidId: service.id };
    const checked = earnToSave({ [service.id]: value }, [service]);
    if (!checked.ok) return { invalidId: service.id };
    save.rules.push(...checked.save.rules);
  }
  return { save };
}
