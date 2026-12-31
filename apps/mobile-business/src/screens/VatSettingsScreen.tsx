import { useEffect, useEffectEvent, useRef, useState, type ComponentRef } from 'react';
import { BackHandler, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type VatSettings } from '../api';
import { parsePercent } from '../commissions';
import {
  readVat,
  saveVat,
  vatBases,
  vatChange,
  vatRates,
  vatRateText,
  type VatEdits,
} from '../dayNet';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { FieldError } from '../formFields';
import { FormGroup, FormScrollView } from '../FormScrollView';
import type { Dictionary } from '../i18n';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { Rows } from './DayNetSummary';
import { dayMoneyWords } from './dayMoneyWords';
import { dayNetWords } from './dayNetWords';
import { withNetworkTimeout } from './HistoryScreen';
import { inventoryCache } from './ProductSalesSection';
import type { SalonChoice } from './SalonsScreen';

type VatRate = (typeof vatRates)[number];
const noEdits: VatEdits = {};

function validSettings(settings: VatSettings | null | undefined): settings is VatSettings {
  return (
    !!settings &&
    typeof settings.firstDay === 'boolean' &&
    typeof settings.configured === 'boolean' &&
    (settings.configured ? typeof settings.vatPayer === 'boolean' : settings.vatPayer === null) &&
    vatBases.every((key) => settings[key] === 'gross' || settings[key] === 'net') &&
    vatRates.every((key) => {
      const rate = settings[key];
      return rate === null
        ? !settings.vatPayer
        : typeof rate === 'number' && rate >= 0 && rate <= 100 && Number.isInteger(rate * 10);
    })
  );
}

// Compare numbers on reopen, but preserve intermediate input such as "8," while typing.
export function remainingVatEdits(saved: VatSettings, edits: VatEdits, typingLocale?: Locale) {
  const draft = { ...edits };
  if (draft.vatPayer === saved.vatPayer) delete draft.vatPayer;
  for (const key of vatBases) {
    if (draft[key] === saved[key]) delete draft[key];
  }
  for (const key of vatRates) {
    const text = draft[key];
    if (text === undefined) continue;
    const matches = typingLocale
      ? text === vatRateText(saved, noEdits, key, typingLocale)
      : parsePercent(text) === saved[key];
    if (matches) delete draft[key];
  }
  return draft;
}

function Choice<T extends string | boolean>(props: {
  label: string;
  value: T | null;
  options: readonly (readonly [T, string])[];
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={props.label} style={s.choice}>
      {props.options.map(([value, label], index) => {
        const on = value === props.value;
        return (
          <Pressable
            key={label}
            accessibilityRole="radio"
            accessibilityLabel={props.label + ', ' + label}
            accessibilityState={{ checked: on, disabled: props.disabled }}
            aria-checked={on}
            disabled={props.disabled}
            onPress={() => props.onChange(value)}
            style={[s.option, index > 0 && s.divider, on && s.optionOn]}
          >
            <Text style={[s.bold, on && { color: colors.card }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** "VAT и проценты": the owner decides how the net of the day and the commissions are counted. */
export function VatSettingsScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  backLabel: string;
  onBack: () => void;
  /** To the team, where each specialist's percent is set. */
  onTeam?: () => void;
}) {
  const { api, t, locale, salon, onBack, onTeam } = props;
  const w = dayNetWords[locale];
  const names = dayMoneyWords[locale];
  const [saved, setSaved] = useState<VatSettings | null>(null);
  const [edits, setEdits, resetEdits] = useFormDraft('vat.' + salon.locationId, noEdits);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [checked, setChecked] = useState(false);
  const [rejected, setRejected] = useState<VatRate[]>([]);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const inputs = useRef<Partial<Record<VatRate, ComponentRef<typeof TextInput>>>>({});

  const acceptSettings = useEffectEvent((settings: VatSettings) => {
    // A previous save may have reached the server even if its reply was lost.
    const pending = remainingVatEdits(settings, edits);
    if (Object.keys(pending).length < Object.keys(edits).length) {
      if (Object.keys(pending).length) setEdits(pending);
      else resetEdits();
    }
    setSaved(settings);
  });

  useEffect(() => {
    let active = true;
    withNetworkTimeout(readVat(api, salon)).then(
      (settings) => {
        if (!active) return;
        if (validSettings(settings)) acceptSettings(settings);
        else setError(t.error.generic);
      },
      (e) => {
        if (active) setError(errorText(e, t) || t.error.network);
      },
    );
    return () => {
      active = false;
    };
  }, [api, salon, t, attempt]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!busy) onBack();
      return true;
    });
    return () => sub.remove();
  }, [busy, onBack]);

  const change = saved && vatChange(saved, edits);
  const payer = edits.vatPayer ?? saved?.vatPayer ?? null;

  function edit(next: VatEdits) {
    if (!saved) return;
    setRejected((keys) =>
      keys.filter((key) => next[key] === undefined && next.vatPayer === undefined),
    );
    setEdits((current) => remainingVatEdits(saved, { ...current, ...next }, locale));
    setError('');
    setInfo('');
  }

  function discard() {
    resetEdits();
    setRejected([]);
    setChecked(false);
    setError('');
  }

  async function save() {
    if (!change || busy) return;
    setError('');
    if (change.invalid.length) {
      setChecked(true);
      inputs.current[change.invalid[0]!]?.focus();
      return;
    }
    setRejected([]);
    setBusy(true);
    try {
      // Saving the same settings again changes nothing, so a lost answer is safe to repeat.
      const settings = await withNetworkTimeout(saveVat(api, salon, change.body));
      // Only a reply confirming the submitted fields can clear the draft.
      const { body } = change;
      if (
        !validSettings(settings) ||
        settings.vatPayer !== body.vatPayer ||
        [...vatRates, ...vatBases].some(
          (key) => body[key] !== undefined && body[key] !== settings[key],
        )
      ) {
        setError(t.error.generic);
        return;
      }
      setSaved(settings);
      // The product list carries the rate for the margin.
      inventoryCache.clear(salon);
      resetEdits();
      setChecked(false);
      setInfo(t.salon.saved);
    } catch (e) {
      const fields =
        change.body.vatPayer && e instanceof ApiError && e.code === 'VALIDATION_ERROR'
          ? vatRates.filter((key) => e.details.some((detail) => detail.path === key))
          : [];
      if (fields.length) setRejected(fields);
      else setError(errorText(e, t) || t.error.network);
    } finally {
      setBusy(false);
    }
  }

  const rate = (key: VatRate, label: string) => {
    const invalid = rejected.includes(key) || (checked && !!change?.invalid.includes(key));
    return (
      <FormGroup key={key} style={s.line}>
        <View style={s.row}>
          <Text aria-hidden style={s.label}>
            {label}
          </Text>
          <Pressable
            accessible={false}
            tabIndex={-1}
            disabled={busy}
            onPress={() => inputs.current[key]?.focus()}
            style={[s.rate, invalid && { borderColor: colors.danger }]}
          >
            <TextInput
              ref={(input) => {
                inputs.current[key] = input ?? undefined;
              }}
              accessibilityLabel={label + ' %'}
              accessibilityHint={invalid ? w.invalid : undefined}
              aria-invalid={invalid}
              aria-describedby={invalid ? key : undefined}
              keyboardType="decimal-pad"
              selectTextOnFocus
              editable={!busy}
              value={vatRateText(saved!, edits, key, locale)}
              onChangeText={(text) => edit({ [key]: text })}
              onBlur={() => {
                const text = edits[key];
                if (text !== undefined && parsePercent(text) === saved![key]) {
                  edit({ [key]: vatRateText(saved!, noEdits, key, locale) });
                }
              }}
              style={s.input}
            />
            <Text aria-hidden style={s.bold}>
              %
            </Text>
          </Pressable>
        </View>
        <FieldError nativeID={key} message={invalid ? w.invalid : undefined} />
      </FormGroup>
    );
  };

  return (
    <View style={s.screen} testID="vat-settings">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.backLabel}
        disabled={busy}
        onPress={onBack}
        style={s.back}
      >
        <Text style={s.bold}>‹ {props.backLabel}</Text>
      </Pressable>
      <FormScrollView contentContainerStyle={s.content}>
        <Text accessibilityRole="header" style={s.title}>
          {w.settings}
        </Text>
        {info ? (
          <Text role="status" style={s.label}>
            {info}
          </Text>
        ) : null}
        {!saved ? (
          error ? (
            <>
              <ErrorText>{error}</ErrorText>
              <Button
                label={t.retry}
                onPress={() => {
                  setError('');
                  setAttempt((n) => n + 1);
                }}
              />
            </>
          ) : (
            <Text accessibilityRole="progressbar" accessibilityLabel={t.loading} style={s.hint}>
              {t.loading}
            </Text>
          )
        ) : (
          <>
            <Rows>
              <View style={s.row}>
                <Text style={s.label}>{w.pays}</Text>
                <Choice
                  label={w.pays}
                  value={payer}
                  options={[
                    [true, w.yes],
                    [false, w.no],
                  ]}
                  disabled={busy}
                  onChange={(vatPayer) => edit({ vatPayer })}
                />
              </View>
              {payer && rate('serviceVatPercent', w.servicesRate)}
              {payer && rate('productVatPercent', w.productsRate)}
            </Rows>
            <Rows>
              {payer && (
                <>
                  <Text accessibilityRole="header" style={[s.bold, { paddingVertical: 10 }]}>
                    {w.base}
                  </Text>
                  {vatBases.map((key) => {
                    const label = key === 'serviceCommissionBase' ? names.services : names.products;
                    return (
                      <View key={key} style={[s.row, s.line]}>
                        <Text style={s.label}>{label}</Text>
                        <Choice
                          label={w.base + ': ' + label}
                          value={edits[key] ?? saved[key]}
                          options={[
                            ['gross', w.withVat],
                            ['net', w.noVat],
                          ]}
                          disabled={busy}
                          onChange={(base) => edit({ [key]: base })}
                        />
                      </View>
                    );
                  })}
                </>
              )}
              <Pressable
                accessibilityRole="button"
                disabled={busy || !onTeam}
                onPress={onTeam}
                style={[s.row, payer && s.line]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={s.label}>{w.percents}</Text>
                  <Text style={s.hint}>{w.percentsHint}</Text>
                </View>
                <Text aria-hidden style={s.bold}>
                  ›
                </Text>
              </Pressable>
            </Rows>
            {(payer || !saved.firstDay) && (
              <Text style={[s.hint, { paddingHorizontal: 4 }]}>
                {saved.firstDay ? w.firstTime : w.later}
              </Text>
            )}
          </>
        )}
      </FormScrollView>
      {change && (
        <View style={s.saveBar}>
          {error ? <ErrorText>{error}</ErrorText> : null}
          <View style={s.saveActions}>
            <Text accessibilityLiveRegion="polite" style={s.bold}>
              {t.navigation.unsaved}
            </Text>
            <View style={s.buttons}>
              <Button
                compact
                kind="secondary"
                label={t.navigation.discard}
                disabled={busy}
                onPress={discard}
              />
              <Button compact label={t.salon.save} busy={busy} onPress={save} />
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  back: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, alignSelf: 'flex-start' },
  content: { padding: 12, paddingTop: 0, paddingBottom: 32, gap: 12 },
  title: { fontSize: 26, fontWeight: '700', color: colors.ink },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    alignContent: 'center',
    gap: 8,
    paddingVertical: 9,
  },
  line: { borderTopWidth: 1, borderColor: colors.line },
  label: { color: colors.ink, fontSize: 16, flexShrink: 1 },
  bold: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  hint: { color: colors.muted, fontSize: 14 },
  choice: {
    flexDirection: 'row',
    maxWidth: '100%',
    marginLeft: 'auto',
    borderWidth: 1,
    borderColor: colors.ink,
    borderRadius: 10,
    overflow: 'hidden',
  },
  option: { paddingHorizontal: 13, alignItems: 'center', justifyContent: 'center', flexShrink: 1 },
  optionOn: { backgroundColor: colors.ink },
  divider: { borderLeftWidth: 1, borderColor: colors.ink },
  rate: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
    minWidth: 58,
    maxWidth: '100%',
    paddingHorizontal: 14,
    borderWidth: 2,
    borderColor: colors.ink,
    borderRadius: 10,
  },
  input: {
    minHeight: 40,
    minWidth: 12,
    flexShrink: 1,
    padding: 0,
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
    textAlign: 'right',
    ...Platform.select({ web: { fieldSizing: 'content' } }),
  },
  saveBar: {
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    padding: 8,
    gap: 6,
  },
  saveActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, maxWidth: '100%' },
});
