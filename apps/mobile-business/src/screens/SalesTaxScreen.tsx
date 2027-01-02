import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, Text, TextInput, View } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import { visitMoney } from '../checkout';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { FieldError } from '../formFields';
import { FormGroup, FormScrollView } from '../FormScrollView';
import { fill, type Dictionary } from '../i18n';
import {
  parseTaxPercent,
  readTax,
  saveTax,
  taxOf,
  taxPercentInput,
  type TaxPercents,
  type TaxSettings,
} from '../salesTax';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { MoneyRow, Rows } from './DayNetSummary';
import { withNetworkTimeout } from './HistoryScreen';
import { salesTaxWords } from './salesTaxWords';
import { SaveBar, useBackButton, useLeaveCheck } from './SaveBar';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

type Rate = keyof TaxPercents;
const RATES: readonly Rate[] = ['servicePercent', 'productPercent'];
const noEdits: Partial<Record<Rate, string>> = {};
/** The price of the example, in cents. */
const EXAMPLE = 2_400;

/** A salon in the USA: how much sales tax is added to the prices. Only the owner sets it. */
export function SalesTaxScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  backLabel: string;
  onBack: () => void;
}) {
  const { api, t, locale, salon, onBack } = props;
  const w = salesTaxWords[locale];
  const [saved, setSaved] = useState<TaxSettings | null>(null);
  const [edits, setEdits, resetEdits] = useFormDraft('salesTax.' + salon.locationId, noEdits);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const inputs = useRef<Partial<Record<Rate, ComponentRef<typeof TextInput>>>>({});

  useEffect(() => {
    let active = true;
    withNetworkTimeout(readTax(api, salon)).then(
      (settings) => {
        if (active) setSaved(settings);
      },
      (e) => {
        if (active) setError(errorText(e, t) || t.error.network);
      },
    );
    return () => {
      active = false;
    };
  }, [api, salon, t, attempt]);

  const percentOf = (key: Rate) =>
    edits[key] === undefined ? saved![key] : parseTaxPercent(edits[key]);
  const dirty = !!saved && RATES.some((key) => percentOf(key) !== saved[key]);

  async function save(): Promise<boolean> {
    if (!saved || busy) return false;
    setError('');
    setInfo('');
    const wrong = RATES.find((key) => percentOf(key) === undefined);
    if (wrong) {
      setChecked(true);
      inputs.current[wrong]?.focus();
      return false;
    }
    setBusy(true);
    try {
      // Saving the same percents again changes nothing, so a lost answer is safe to repeat.
      const body = {
        servicePercent: percentOf('servicePercent')!,
        productPercent: percentOf('productPercent')!,
      };
      const settings = await withNetworkTimeout(saveTax(api, salon, body));
      if (RATES.some((key) => settings[key] !== body[key])) {
        setError(t.error.generic);
        return false;
      }
      setSaved(settings);
      resetEdits();
      setChecked(false);
      setInfo(t.salon.saved);
      return true;
    } catch (e) {
      setError(errorText(e, t) || t.error.network);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const check = useLeaveCheck({
    t,
    dirty,
    what: w.changed,
    busy,
    save,
    discard: () => {
      resetEdits();
      setChecked(false);
      setError('');
    },
  });
  const back = () => check.leave(onBack);
  useBackButton(back);

  const rate = (key: Rate, label: string, first = false) => {
    const invalid = checked && percentOf(key) === undefined;
    return (
      <FormGroup key={key} style={!first && s.line}>
        <View style={s.row}>
          <Text aria-hidden style={[s.bold, { flexShrink: 1 }]}>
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
              value={edits[key] ?? taxPercentInput(saved![key], locale)}
              onChangeText={(text) => {
                setEdits((current) => ({ ...current, [key]: text }));
                setError('');
                setInfo('');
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

  const money = (cents: number) => visitMoney(cents, salon.currency, locale);
  const shown = saved ? (percentOf('productPercent') ?? null) : null;
  return (
    <View style={s.screen} testID="sales-tax-settings">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.backLabel}
        disabled={busy}
        onPress={back}
        style={s.back}
      >
        <Text style={s.bold}>‹ {props.backLabel}</Text>
      </Pressable>
      <FormScrollView contentContainerStyle={s.content}>
        <Text accessibilityRole="header" style={s.title}>
          {w.title}
        </Text>
        {info ? (
          <Text role="status" style={s.text}>
            {info}
          </Text>
        ) : null}
        {saved ? (
          <>
            <Rows>
              {rate('servicePercent', w.services, true)}
              {rate('productPercent', w.products)}
            </Rows>
            <Text style={s.hint}>{w.note}</Text>
            {saved.configured ? <Text style={s.hint}>{w.later}</Text> : null}
            {shown === null ? null : (
              <>
                <Text accessibilityRole="header" style={s.bold}>
                  {w.example}
                </Text>
                <Rows>
                  <MoneyRow first label={w.product} value={money(EXAMPLE)} />
                  <MoneyRow
                    label={fill(w.tax, { percent: taxPercentInput(shown, locale) + '%' })}
                    value={money(taxOf(EXAMPLE, shown))}
                  />
                  <MoneyRow bold label={w.pays} value={money(EXAMPLE + taxOf(EXAMPLE, shown))} />
                </Rows>
              </>
            )}
          </>
        ) : error ? (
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
        )}
      </FormScrollView>
      {dirty ? <SaveBar label={t.salon.save} busy={busy} error={error} onSave={save} /> : null}
      {check.sheet}
    </View>
  );
}

const s = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: colors.background },
  back: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, alignSelf: 'flex-start' },
  content: { padding: 12, paddingTop: 0, paddingBottom: 32, gap: 12 },
  title: { fontSize: 26, fontWeight: '700', color: colors.ink },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 9,
  },
  line: { borderTopWidth: 1, borderColor: colors.line },
  text: { color: colors.ink, fontSize: 16 },
  bold: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  hint: { color: colors.muted, fontSize: 14, paddingHorizontal: 4 },
  rate: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
    minWidth: 84,
    maxWidth: '100%',
    paddingHorizontal: 14,
    borderWidth: 2,
    borderColor: colors.accent,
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
}));
