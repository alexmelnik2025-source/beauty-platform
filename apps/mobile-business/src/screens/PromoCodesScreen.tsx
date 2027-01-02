import { plainLocale } from '../american';
import { useContext, useEffect, useRef, useState } from 'react';
import { currencySign } from '../money';
import { BackHandler, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type PromoCodeList } from '../api';
import { namesText } from '../happyHours';
import { parseValidUntil } from '../vouchers';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import type { Dictionary } from '../i18n';
import { screenRead } from '../network';
import {
  promoDraft,
  refreshPromoDraft,
  promoMoney,
  promoTerms,
  promoUses,
  type Draft,
  type Promo,
} from '../promoCodes';
import { promoWords } from '../promoWords';
import { BusinessNetworkContext, Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { useInlineError } from './SalonDraft';
import type { SalonChoice } from './SalonsScreen';
import { Toggle } from './ProductPurchase';
import { VisitActionLayout } from './VisitActionLayout';
import { themedStyles } from '../theme';

type Props = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  services: Map<string, string> | null;
  onBack: () => void;
};

export function PromoCodesScreen({ api, t, locale, salon, services, onBack }: Props) {
  const { orgId, locationId, currency } = salon;
  const w = promoWords[locale];
  const h = t.happyHours;
  const [codes, setCodes] = useState<PromoCodeList>();
  const [conflict, setConflict] = useState(false);
  const [attempt, retry] = useState(0);
  const [draft, setDraft] = useState<Draft>();
  const [pick, setPick] = useState<'services' | 'date'>();
  const [confirm, setConfirm] = useState(false);
  const [failure, setError] = useState('');
  const inlineError = useInlineError(useContext(BusinessNetworkContext), t.error.network);
  const error = inlineError(failure);
  const [problem, setProblem] = useState<
    'invalid' | 'duplicate' | 'badPercent' | 'badAmount' | 'badDate' | 'badLimit'
  >();
  const [busy, setBusy] = useState(false);
  // Browser text autosizing can enlarge labels independently of the system font scale.
  const [largeText, setLargeText] = useState(false);
  const saving = useRef(false);
  useEffect(() => {
    const controller = screenRead(() => {
      setError('');
      retry((n) => n + 1);
    });
    const { signal } = controller;
    void api
      .promoCodes(orgId, locationId, signal)
      .then((rows) => {
        if (signal.aborted) return;
        setCodes(rows);
        setDraft((previous) => {
          if (!previous?.current) return previous;
          const latest = rows.find((row) => row.id === previous.current?.id);
          return latest ? refreshPromoDraft(previous, latest) : previous;
        });
      })
      .catch((e: unknown) => {
        if (!signal.aborted) setError(errorText(e, t) || t.error.network);
      });
    return () => controller.abort();
  }, [api, orgId, locationId, t, attempt]);

  function show(next?: Draft) {
    setConflict(false);
    setDraft(next);
    setConfirm(false);
    setProblem(undefined);
    setError('');
    setPick(undefined);
  }
  function back() {
    if (!saving.current) {
      if (confirm) setConfirm(false);
      else if (draft) {
        show();
        if (!codes && failure) retry((n) => n + 1);
      } else onBack();
    }
  }
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  });
  function change(fields: Partial<Draft>) {
    if (!draft || saving.current || !codes) return;
    setDraft({ ...draft, ...fields });
    setProblem(undefined);
    setError('');
  }
  const latest = conflict && draft ? codes?.find((row) => row.id === draft.current?.id) : undefined;
  const blocked = conflict && (!latest || latest.status === 'stopped');
  async function save() {
    if (!draft || saving.current || blocked) return;
    const check = promoTerms(draft);
    if (!confirm && 'problem' in check) {
      if (check.problem === 'badDate') setPick('date');
      setProblem(check.problem);
      return;
    }
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      if (confirm && draft.current)
        setCodes(await api.stopPromoCode(orgId, locationId, draft.current));
      else if ('terms' in check)
        setCodes(await api.savePromoCode(orgId, locationId, check.terms, draft.current));
      show();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PROMO_DUPLICATE') setProblem('duplicate');
      else if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
        // Reload the list without replaying the edit or stop against a newer version.
        setConfirm(false);
        setCodes(undefined);
        setConflict(true);
        retry((n) => n + 1);
      } else setError(errorText(e, t) || t.error.network);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  const names = (ids: string[]) => namesText(ids, services, w.all, h.missingService);
  const date = (day: string) =>
    new Intl.DateTimeFormat(plainLocale(locale), {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(day));
  const value = (p: Promo) =>
    p.percent ? `${p.percent} %` : promoMoney(p.amountGrosze!, currency, locale);
  const validity = (p: Promo) =>
    p.status === 'stopped'
      ? w.stopped
      : p.validUntil
        ? (p.status === 'expired' ? w.expired : w.until) + ' ' + date(p.validUntil)
        : w.forever;
  function renderCode(p: Promo) {
    const ended = p.status !== 'active';
    const stopped = p.status === 'stopped';
    // Next to an unsaved form the other version is only for reading: a tap would wipe the form.
    const locked = stopped || busy || (conflict && !!draft);
    const summary =
      '−' + value(p) + ' ' + w.on + ' ' + (p.serviceIds.length ? names(p.serviceIds) : w.allLabel);
    const usage = validity(p) + ' · ' + promoUses(p, locale);
    const limits =
      conflict && draft
        ? [
            w.firstVisitOnly + ' · ' + (p.firstVisitOnly ? t.visit.yes : t.visit.no),
            w.oncePerClient + ' · ' + (p.oncePerClient ? t.visit.yes : t.visit.no),
          ].join('\n')
        : '';
    return (
      <Pressable
        accessibilityRole="button"
        disabled={locked}
        accessibilityState={{ disabled: locked }}
        accessibilityLabel={p.code + ', ' + summary + ', ' + usage + (limits ? ', ' + limits : '')}
        key={p.id}
        style={ended && { opacity: 0.6 }}
        onPress={() => show(promoDraft(p))}
      >
        <Card>
          <View style={s.row}>
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <Text style={s.name}>{p.code}</Text>
              <Text style={s.text}>{summary}</Text>
              <Text style={s.muted}>{usage}</Text>
              {limits ? <Text style={s.muted}>{limits}</Text> : null}
            </View>
            {!stopped && !(conflict && draft) && (
              <Text aria-hidden style={s.muted}>
                ›
              </Text>
            )}
          </View>
        </Card>
      </Pressable>
    );
  }
  const heading = draft ? (draft.current ? w.edit : w.add) : w.title;
  return (
    <VisitActionLayout
      key={heading + attempt}
      contentStyle={s.body}
      error={draft && codes && error ? <ErrorText>{error}</ErrorText> : null}
      action={
        draft ? (
          <Button label={confirm ? w.stop : h.save} busy={busy} disabled={blocked} onPress={save} />
        ) : (
          <Button label={'+ ' + w.add} disabled={!codes} onPress={() => show(promoDraft())} />
        )
      }
    >
      <View style={s.row}>
        <Button
          kind="link"
          label={'‹ ' + (draft ? w.title : h.title)}
          onPress={back}
          disabled={busy}
        />
      </View>
      <Heading>{heading}</Heading>
      {conflict && codes && <ErrorText>{t.rights.changedMeanwhile}</ErrorText>}
      {conflict &&
        draft &&
        codes &&
        (latest ? renderCode(latest) : <ErrorText>{w.empty}</ErrorText>)}
      {!codes && error ? (
        <>
          <ErrorText>{error}</ErrorText>
          <Button
            label={t.retry}
            onPress={() => {
              setError('');
              retry((n) => n + 1);
            }}
          />
        </>
      ) : !codes && failure ? null : !codes ? (
        <Text style={s.muted}>{t.loading}</Text>
      ) : draft ? null : !codes.length ? (
        <Text style={s.muted}>{w.empty}</Text>
      ) : (
        codes.map(renderCode)
      )}
      {draft ? (
        <>
          {confirm ? (
            <Card>
              <Text style={s.name}>{draft.current?.code}</Text>
              <Text style={s.text}>{w.confirm}</Text>
              <Text style={s.muted}>{h.onlyNew}</Text>
              <Button
                kind="secondary"
                label={h.cancel}
                onPress={() => setConfirm(false)}
                disabled={busy}
              />
            </Card>
          ) : (
            <>
              <Card>
                <View style={{ gap: 8 }}>
                  <Text
                    style={s.muted}
                    onLayout={(e) => setLargeText(e.nativeEvent.layout.height > 24)}
                  >
                    {w.code}
                  </Text>
                  <FormField
                    style={[s.input, { fontWeight: '700' }]}
                    accessibilityLabel={w.code}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    multiline
                    numberOfLines={largeText ? 4 : undefined}
                    editable={!busy && !!codes}
                    maxLength={100}
                    value={draft.code}
                    onChangeText={(code) => change({ code })}
                    error={
                      problem === 'invalid' || problem === 'duplicate' ? w[problem] : undefined
                    }
                  />
                  <Text style={s.muted}>{w.discount}</Text>
                  <View style={s.row}>
                    <FormField
                      containerStyle={{ flexBasis: largeText ? '100%' : 120, flexGrow: 1 }}
                      accessibilityLabel={w.discount}
                      style={s.input}
                      editable={!busy && !!codes}
                      keyboardType="decimal-pad"
                      value={draft.value}
                      onChangeText={(value) => change({ value })}
                      error={
                        problem === 'badAmount' || problem === 'badPercent' ? w[problem] : undefined
                      }
                    />
                    <View style={[s.segment, largeText && { minHeight: 54 }]}>
                      {[true, false].map((percent) => {
                        const active = draft.percent === percent;
                        return (
                          <Pressable
                            key={String(percent)}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            style={[s.unit, active && { backgroundColor: colors.accent }]}
                            onPress={() => change({ percent })}
                          >
                            <Text
                              style={[
                                s.text,
                                { fontWeight: '700', color: active ? colors.onAccent : colors.ink },
                              ]}
                            >
                              {percent ? '%' : currencySign(currency)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                  <Text style={s.muted}>{w.scope}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: pick === 'services' }}
                    style={s.selector}
                    onPress={() => setPick(pick === 'services' ? undefined : 'services')}
                  >
                    <Text style={s.text}>
                      {draft.serviceIds.length ? names(draft.serviceIds) : w.all}
                    </Text>
                    <Text style={{ color: colors.text }} aria-hidden>
                      ›
                    </Text>
                  </Pressable>
                  {pick === 'services' && (
                    <>
                      <Button
                        kind="secondary"
                        label={w.all}
                        selected={!draft.serviceIds.length}
                        onPress={() => change({ serviceIds: [] })}
                      />
                      {Array.from(services ?? [], ([id, name]) => {
                        const selected = draft.serviceIds.includes(id);
                        return (
                          <Pressable
                            key={id}
                            style={s.row}
                            accessibilityRole="checkbox"
                            accessibilityLabel={name}
                            accessibilityState={{ checked: selected }}
                            onPress={() =>
                              change({
                                serviceIds: selected
                                  ? draft.serviceIds.filter((x) => x !== id)
                                  : [...draft.serviceIds, id],
                              })
                            }
                          >
                            <Text style={{ color: colors.text }} aria-hidden>
                              {selected ? '☑' : '☐'}
                            </Text>
                            <Text style={s.text}>{name}</Text>
                          </Pressable>
                        );
                      })}
                    </>
                  )}
                  <Text style={s.muted}>{w.until}</Text>
                  {pick === 'date' ? (
                    <>
                      <FormField
                        accessibilityLabel={w.until}
                        style={s.input}
                        editable={!busy && !!codes}
                        placeholder={w.date}
                        value={draft.until}
                        onChangeText={(until) => change({ until })}
                        error={problem === 'badDate' ? w.badDate : undefined}
                      />
                      <Button
                        kind="link"
                        label={w.forever}
                        onPress={() => {
                          change({ until: '' });
                          setPick(undefined);
                        }}
                      />
                    </>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      style={s.selector}
                      onPress={() => setPick('date')}
                    >
                      <Text style={s.text}>
                        {draft.until
                          ? parseValidUntil(draft.until)
                            ? date(draft.until.trim())
                            : draft.until
                          : w.forever}
                      </Text>
                      <Text style={{ color: colors.text }} aria-hidden>
                        ›
                      </Text>
                    </Pressable>
                  )}
                  <Toggle
                    label={w.firstVisitOnly}
                    value={draft.firstVisitOnly}
                    onChange={(firstVisitOnly) => change({ firstVisitOnly })}
                  />
                  <Toggle
                    label={w.oncePerClient}
                    value={draft.oncePerClient}
                    onChange={(oncePerClient) => change({ oncePerClient })}
                  />
                  <Text style={s.muted}>{w.maxUses}</Text>
                  <FormField
                    accessibilityLabel={w.maxUses}
                    style={s.input}
                    editable={!busy && !!codes}
                    keyboardType="number-pad"
                    maxLength={7}
                    value={draft.maxUses}
                    onChangeText={(maxUses) => change({ maxUses })}
                    error={problem === 'badLimit' ? w.badLimit : undefined}
                  />
                </View>
              </Card>
              <Text style={s.muted}>{w.hint}</Text>
              {draft.current && (
                <>
                  <Text style={s.muted}>{h.onlyNew}</Text>
                  <Button
                    label={w.stop}
                    kind="secondary"
                    disabled={busy || blocked}
                    onPress={() => {
                      setConfirm(true);
                      setError('');
                    }}
                  />
                </>
              )}
            </>
          )}
        </>
      ) : null}
    </VisitActionLayout>
  );
}
const s = themedStyles(() => ({
  body: { padding: 18, gap: 12, flexGrow: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  name: { fontSize: 18, fontWeight: '700', color: colors.ink },
  text: { fontSize: 16, color: colors.ink, flexShrink: 1 },
  muted: { fontSize: 14, color: colors.muted },
  input: {
    backgroundColor: colors.background,
    padding: 12,
    borderRadius: 12,
    color: colors.ink,
    fontSize: 16,
  },
  segment: {
    flexDirection: 'row',
    flexGrow: 1,
    backgroundColor: colors.soft,
    padding: 3,
    borderRadius: 12,
  },
  unit: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    paddingHorizontal: 8,
  },
  selector: {
    backgroundColor: colors.background,
    padding: 12,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
}));
