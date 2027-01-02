import { useContext, useEffect, useRef, useState } from 'react';
import { BackHandler, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type ReferralSettings } from '../api';
import { percentText } from '../commissions';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import type { Dictionary } from '../i18n';
import { inCurrencies } from '../loyalty';
import { currencySign } from '../money';
import { screenRead } from '../network';
import {
  FRIEND_PERCENTS,
  referralDraft,
  referralMoney,
  referralTerms,
  REWARD_AMOUNTS,
  type ReferralDraft,
  type ReferralProblem,
} from '../referral';
import { referralWords } from '../referralWords';
import { BusinessNetworkContext, Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { useInlineError } from './SalonDraft';
import type { SalonChoice } from './SalonsScreen';
import { VisitActionLayout } from './VisitActionLayout';
import { themedStyles } from '../theme';

type Props = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  onBack: () => void;
};

/**
 * "Akcje → Poleć znajomego" (owner 26.12.2026, docs/mockups/2026-12-26-kod-drug.png): the switch,
 * the friend's discount, the reward and two counters. Nothing else is set here.
 */
export function ReferralScreen({ api, t, locale, salon, onBack }: Props) {
  const { orgId } = salon;
  const w = referralWords[locale];
  const [settings, setSettings] = useState<ReferralSettings>();
  const [draft, setDraft] = useState<ReferralDraft>();
  const [attempt, retry] = useState(0);
  const [loadFailure, setLoadError] = useState('');
  const [failure, setError] = useState('');
  const inlineError = useInlineError(useContext(BusinessNetworkContext), t.error.network);
  const error = inlineError(failure);
  const loadError = inlineError(loadFailure);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<ReferralProblem>();
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const rejected = useRef<{ draft: ReferralDraft; original: ReferralDraft } | null>(null);

  function show(next: ReferralSettings, previousVersion?: number) {
    // Validate before replacing the draft. Missing amounts on read can still be corrected.
    if (
      !next ||
      typeof next.loyaltyEnabled !== 'boolean' ||
      (next.loyaltyEnabled &&
        (typeof next.enabled !== 'boolean' ||
          !Number.isSafeInteger(next.version) ||
          next.version < 0 ||
          (next.currency != null && typeof next.currency !== 'string') ||
          (next.friendsCame != null && !Number.isSafeInteger(next.friendsCame)))) ||
      (previousVersion !== undefined &&
        (!Number.isSafeInteger(next.version) ||
          next.version <= previousVersion ||
          'problem' in referralTerms(referralDraft(next))))
    )
      throw new ApiError(502, 'Invalid referral settings');

    setSettings(next);
    const fresh = referralDraft(next);
    if (rejected.current && previousVersion === undefined) {
      // Preserve typed amounts across retries. The switch and preset chips show the latest choices.
      const { draft, original } = rejected.current;
      if (draft.percent === 'other' && draft.percentText !== original.percentText) {
        fresh.percent = 'other';
        fresh.percentText = draft.percentText;
      }
      if (draft.reward === 'other' && draft.rewardText !== original.rewardText) {
        fresh.reward = 'other';
        fresh.rewardText = draft.rewardText;
      }
    }
    rejected.current = null;
    setDraft(fresh);
  }
  useEffect(() => {
    setLoadError('');
    const controller = screenRead(() => retry((n) => n + 1));
    const { signal } = controller;
    void api
      .referral(orgId, signal)
      .then((next) => {
        if (!signal.aborted) show(next);
      })
      .catch((e: unknown) => {
        if (!signal.aborted) setLoadError(errorText(e, t) || t.error.network);
      });
    return () => controller.abort();
  }, [api, orgId, t, attempt]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!saving.current) onBack();
      return true;
    });
    return () => sub.remove();
  });

  function change(fields: Partial<ReferralDraft>) {
    if (!draft || saving.current) return;
    setDraft({ ...draft, ...fields });
    if (
      (problem === 'badPercent' && ('percent' in fields || 'percentText' in fields)) ||
      (problem === 'badReward' && ('reward' in fields || 'rewardText' in fields))
    )
      setProblem(undefined);
    setError('');
    setNote('');
  }
  async function save() {
    if (!draft || !settings || saving.current) return;
    const check = referralTerms(draft);
    if ('problem' in check) {
      setProblem(check.problem);
      return;
    }
    saving.current = true;
    setBusy(true);
    setError('');
    setNote('');
    try {
      show(
        await api.saveReferral(orgId, { ...check.terms, version: settings.version }),
        settings.version,
      );
      setNote(w.saved);
    } catch (e) {
      if (
        e instanceof ApiError &&
        (e.code === 'VERSION_CONFLICT' || e.code === 'REFERRAL_NEEDS_LOYALTY')
      ) {
        // The rejected version is no longer editable, even if the refresh fails.
        setSettings(undefined);
        if (e.code === 'VERSION_CONFLICT')
          rejected.current = { draft, original: referralDraft(settings) };
        else setDraft(undefined);
        setError(e.code === 'VERSION_CONFLICT' ? w.changed : w.needsLoyalty);
        retry((n) => n + 1);
      } else setError(errorText(e, t) || t.error.network);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const currencies = settings?.currencies?.length
    ? settings.currencies
    : [settings?.currency ?? salon.currency];
  const reward = (value: number) =>
    inCurrencies(currencies, (currency) => referralMoney(value, currency, locale));
  const rewardLabel = w.otherReward.replace('{currency}', inCurrencies(currencies, currencySign));
  const ready = settings && draft && settings.loyaltyEnabled;
  return (
    <VisitActionLayout
      contentStyle={s.body}
      error={
        ready && (error || note) ? (
          error ? (
            <ErrorText>{error}</ErrorText>
          ) : (
            <Text role="status" accessibilityLiveRegion="polite" style={s.muted}>
              {note}
            </Text>
          )
        ) : null
      }
      action={ready ? <Button label={t.happyHours.save} busy={busy} onPress={save} /> : null}
    >
      <View style={s.row}>
        <Button
          kind="link"
          label={'‹ ' + t.happyHours.title}
          onPress={() => {
            if (!saving.current) onBack();
          }}
          disabled={busy}
        />
      </View>
      <Heading>{w.title}</Heading>
      {!settings || !draft ? (
        loadError ? (
          <>
            <ErrorText>{loadError}</ErrorText>
            <Button
              label={t.retry}
              onPress={() => {
                setLoadError('');
                retry((n) => n + 1);
              }}
            />
          </>
        ) : loadFailure ? null : (
          <Text style={s.muted}>{t.loading}</Text>
        )
      ) : !settings.loyaltyEnabled ? (
        <Card>
          <Text testID="referral-needs-loyalty" style={s.text}>
            {w.needsLoyalty}
          </Text>
        </Card>
      ) : (
        <>
          {error === w.changed && (
            <Text style={s.text}>
              {w.current} · {percentText(settings.friendPercent, locale)} ·{' '}
              {reward(settings.rewardGrosze)}
            </Text>
          )}
          <Card>
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel={w.toggle}
              disabled={busy}
              accessibilityState={{ checked: draft.enabled, disabled: busy }}
              aria-checked={draft.enabled}
              onPress={() => change({ enabled: !draft.enabled })}
              style={s.toggle}
            >
              <View style={s.grow}>
                <Text style={s.title}>{w.toggle}</Text>
                <Text style={s.muted}>{w.toggleHint}</Text>
              </View>
              <View
                style={[
                  s.track,
                  {
                    backgroundColor: draft.enabled ? colors.accent : colors.line,
                    alignItems: draft.enabled ? 'flex-end' : 'flex-start',
                  },
                ]}
              >
                <View style={s.knob} />
              </View>
            </Pressable>
          </Card>
          <Card>
            <View style={s.group}>
              <Text role="heading" aria-level={2} style={s.title}>
                {w.discount}
              </Text>
              <Chips
                disabled={busy}
                label={w.discount}
                options={FRIEND_PERCENTS.map((value) => ({
                  value,
                  label: percentText(value, locale),
                }))}
                other={w.other}
                value={draft.percent}
                onChange={(percent) => change({ percent })}
              />
              {draft.percent === 'other' && (
                <FormField
                  accessibilityLabel={w.otherPercent}
                  placeholder={w.otherPercent}
                  placeholderTextColor={colors.muted}
                  style={s.input}
                  editable={!busy}
                  keyboardType="number-pad"
                  maxLength={3}
                  value={draft.percentText}
                  onChangeText={(percentText) => change({ percentText })}
                  error={problem === 'badPercent' ? w.badPercent : undefined}
                />
              )}
              <Text style={s.muted}>{w.discountHint}</Text>
            </View>
          </Card>
          <Card>
            <View style={s.group}>
              <Text role="heading" aria-level={2} style={s.title}>
                {w.reward}
              </Text>
              <Chips
                disabled={busy}
                label={w.reward}
                options={REWARD_AMOUNTS.map((value) => ({
                  value,
                  label: reward(value),
                }))}
                other={w.other}
                value={draft.reward}
                onChange={(reward) => change({ reward })}
              />
              {draft.reward === 'other' && (
                <FormField
                  accessibilityLabel={rewardLabel}
                  placeholder={rewardLabel}
                  placeholderTextColor={colors.muted}
                  style={s.input}
                  editable={!busy}
                  keyboardType="decimal-pad"
                  maxLength={12}
                  value={draft.rewardText}
                  onChangeText={(rewardText) => change({ rewardText })}
                  error={problem === 'badReward' ? w.badReward : undefined}
                />
              )}
              <Text style={s.muted}>{w.rewardHint}</Text>
              {currencies.length > 1 && <Text style={s.muted}>{t.loyalty.sameNumber}</Text>}
            </View>
          </Card>
          <Card>
            <View testID="referral-counters">
              <View style={s.counter}>
                <Text style={[s.text, s.grow]}>{w.friendsCame}</Text>
                <Text style={s.number}>{settings.friendsCame ?? '—'}</Text>
              </View>
              <View style={[s.counter, s.divided]}>
                <Text style={[s.text, s.grow]}>{w.bonusesGiven}</Text>
                <Text style={s.number}>
                  {(
                    settings.bonusesGiven ?? [
                      { currency: currencies[0]!, amountGrosze: settings.bonusesGivenGrosze },
                    ]
                  )
                    .map((sum) => referralMoney(sum.amountGrosze, sum.currency, locale))
                    .join(' · ')}
                </Text>
              </View>
            </View>
          </Card>
        </>
      )}
    </VisitActionLayout>
  );
}

/** One choice of a few: the usual numbers and "other". */
function Chips<T extends number>(props: {
  label: string;
  disabled: boolean;
  options: { value: T; label: string }[];
  other: string;
  value: number | 'other';
  onChange: (value: T | 'other') => void;
}) {
  const all = [...props.options, { value: 'other' as const, label: props.other }];
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={props.label} style={s.chips}>
      {all.map((option) => {
        const selected = props.value === option.value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            disabled={props.disabled}
            accessibilityState={{ checked: selected, disabled: props.disabled }}
            aria-checked={selected}
            onPress={() => props.onChange(option.value)}
            style={[s.chip, selected && s.chipOn]}
          >
            <Text style={[s.chipText, selected && { color: colors.onAccent }]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const s = themedStyles(() => ({
  body: { padding: 18, gap: 12, flexGrow: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  group: { gap: 10 },
  grow: { flex: 1, minWidth: 0 },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  text: { fontSize: 16, color: colors.ink, flexShrink: 1 },
  muted: { fontSize: 14, color: colors.muted },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  track: { width: 48, padding: 3, borderRadius: 18 },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.card },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexGrow: 1,
    flexBasis: 64,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 16, color: colors.ink, textAlign: 'center' },
  input: {
    backgroundColor: colors.background,
    padding: 12,
    borderRadius: 12,
    color: colors.ink,
    fontSize: 16,
  },
  counter: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  divided: { borderTopWidth: 1, borderTopColor: colors.line },
  number: { fontSize: 17, fontWeight: '700', color: colors.ink },
}));
