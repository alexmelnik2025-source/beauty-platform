import { clockText, weekOrder } from '../american';
import { PromoCodesScreen } from './PromoCodesScreen';
import { promoWords } from '../promoWords';
import { ReferralScreen } from './ReferralScreen';
import { referralWords } from '../referralWords';
import { screenRead } from '../network';
import { SalonReadCache } from './HistoryScreen';
import { FormScrollView as ScrollView } from '../FormScrollView';
import { promotionStaffCopy } from './promotionStaffCopy';
import { chipStyles } from './chipStyles';
import { useFormDraft } from '../formDrafts';
import { FormField } from '../formFields';
import { memo, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { AppState, BackHandler, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type ServiceList, type StaffList } from '../api';
import { errorText } from '../errors';
import {
  canAddPromotion,
  daysText,
  namesText,
  newLastMinuteRule,
  newRule,
  parseClock,
  mergePromotion,
  shortWeekday,
  type Rule,
} from '../happyHours';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

// The promotion picker and price list read the same salon catalog.
export const catalogServices = new SalonReadCache<ServiceList>();
export const catalogStaff = new SalonReadCache<StaffList>();

export const promotionList = new SalonReadCache<{ rules: Rule[] }>();

// Reject incomplete lists before caching them so the normal retry can fetch them again.
function checkedCatalog<T extends StaffList | ServiceList>(items: T): T {
  if (!Array.isArray(items) || items.some((item) => !item?.id)) {
    throw new Error('Invalid salon catalog');
  }
  return items;
}

// The API accepts minute precision even though the mobile form uses five-minute steps.
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function validId(id: unknown) {
  return typeof id === 'string' && id.trim().length > 0;
}

function validPromotion(rule: Rule) {
  if (
    !Array.isArray(rule?.staffIds) ||
    !rule.staffIds.every(validId) ||
    !Array.isArray(rule.serviceIds) ||
    !rule.serviceIds.every(validId) ||
    !Number.isInteger(rule.discountPercent) ||
    rule.discountPercent < 1 ||
    rule.discountPercent > 90
  )
    return false;

  if (rule.kind === 'lastMinute') {
    // A write may echo Last Minute without its default weekdays and times.
    const hours = rule.lastMinuteHours;
    return (
      (rule.weekdays == null || Array.isArray(rule.weekdays)) &&
      hours != null &&
      Number.isInteger(hours) &&
      hours >= 1 &&
      hours <= 72
    );
  }
  return (
    Array.isArray(rule.weekdays) &&
    rule.weekdays.length > 0 &&
    rule.weekdays.every((day) => WEEK.includes(day)) &&
    typeof rule.start === 'string' &&
    typeof rule.end === 'string' &&
    CLOCK.test(rule.start) &&
    (rule.end === '24:00' || CLOCK.test(rule.end)) &&
    rule.start < rule.end
  );
}

function checkedPromotions(hours: { rules: Rule[] }) {
  if (!Array.isArray(hours?.rules) || !hours.rules.every(validPromotion)) {
    throw new Error('Invalid promotion list');
  }
  return hours;
}

const WEEK = [1, 2, 3, 4, 5, 6, 7];
const EMPTY_FORM = {
  weekdays: [] as number[],
  start: '',
  hours: '',
  end: '',
  percent: '',
  staffIds: [] as string[],
};

type PromotionDraft = typeof EMPTY_FORM & { kind: 'hours' | 'lastMinute' };

/**
 * Task 99: "Happy hours" — the owner or a manager sees the salon's cheaper hours, adds one
 * (days, from–to, discount, optionally some specialists) and removes one from the phone.
 * Services stay "all" here; a rule for some services only is set in the cabinet.
 */
export function HappyHoursScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  onBack: () => void;
}) {
  const { api, t, salon, onBack } = props;
  const selection = salonSelectionKey(salon);
  const h = t.happyHours;
  const staffCopy = promotionStaffCopy[props.locale];
  const daysErrorId = useId();
  const [rules, setRules] = useState<ReturnType<typeof promotionRows> | null>(null);

  const [staffNames, setStaffNames] = useState<Map<string, string> | null>(null);
  const [serviceNames, setServiceNames] = useState<Map<string, string> | null>(null);
  const [staffOrder, setStaffOrder] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [info, setInfo] = useState('');
  const [largeText, setLargeText] = useState(false);
  const [staffExpanded, setStaffExpanded] = useState(false);
  const [codes, setCodes] = useState(false);
  const [referral, setReferral] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [problem, setProblem] = useState<
    import('../happyHours').RuleProblem | 'lastMinuteHours' | null
  >(null);
  const [form, setForm, resetForm] = useFormDraft<PromotionDraft | null>('promotion.form', null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);

  const [attempt, setAttempt] = useState(0);
  const revision = useRef(0);
  const unconfirmed = useRef<Rule | null>(null);
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    let current = true;
    const version = revision.current;
    setLoadError(null);
    const retry = () => setAttempt(attempt + 1);
    const controllers: AbortController[] = [];
    function read<T>(cache: SalonReadCache<T>, request: (signal: AbortSignal) => Promise<T>) {
      if (attempt) cache.clear(salon);
      const controller = screenRead(retry);
      controllers.push(controller);
      return cache.read(salon, () => request(controller.signal), selection, controller.signal);
    }
    const failed = (e: unknown) => {
      if (current) setLoadError(errorText(e, t));
    };
    const { orgId, locationId } = salon;
    void Promise.all([
      read(promotionList, (signal) =>
        api.happyHours(orgId, locationId, signal).then(checkedPromotions),
      ).then((hours) => {
        if (current && version === revision.current) {
          // Recheck an empty list on return so the first promotion created elsewhere appears.
          if (!hours.rules.length) promotionList.clear(salon);
          unconfirmed.current = null;
          setRules(promotionRows(hours.rules));
        }
      }, failed),
      read(catalogStaff, (signal) =>
        api.staff(orgId, locationId, signal).then(checkedCatalog),
      ).then((staff) => {
        if (!current) return;
        setStaffNames(new Map(staff.map((s) => [s.id, s.displayName])));
        setStaffOrder(
          staff
            .filter((s) => s.active)
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((s) => ({ id: s.id, name: s.displayName })),
        );
      }, failed),
      read(catalogServices, (signal) =>
        api.services(orgId, locationId, signal).then(checkedCatalog),
      ).then((services) => {
        if (current)
          setServiceNames(
            new Map(
              services.map((s) => [
                s.id,
                s.active === false ? s.name + ' · ' + t.services.hidden : s.name,
              ]),
            ),
          );
      }, failed),
    ]);
    return () => {
      current = false;
      controllers.forEach((controller) => controller.abort());
      active.current = false;
    };
  }, [api, salon, selection, t, attempt]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !saving.current) setAttempt((value) => value + 1);
    });
    return () => subscription?.remove();
  }, []);

  useEffect(() => {
    if (codes) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, codes]);

  async function save(
    change: Parameters<typeof mergePromotion>[1],
    done: string,
    onSuccess?: () => void,
  ) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      setInfo('');
      setError('');
      // PUT replaces every rule. Merge with concurrent edits, never with a cached list.
      promotionList.clear(salon);
      const fresh = await api.happyHours(salon.orgId, salon.locationId).then(checkedPromotions);
      if (!active.current) return;
      revision.current++;
      const current =
        'add' in change && !fresh.rules.length && unconfirmed.current
          ? [unconfirmed.current]
          : fresh.rules;
      const next = mergePromotion(current, change);
      // An echoed rule can confirm a retry, but replacing the list needs every original id.
      const ids = fresh.rules.map((rule) => rule.id);
      if (next && (!ids.every(validId) || new Set(ids).size !== ids.length)) {
        throw new Error('Invalid promotion ids');
      }
      if (next && next.length > 20) {
        setRules(promotionRows(fresh.rules));
        setError(t.error.generic);
        return;
      }
      const saved = next
        ? await api.saveHappyHours(salon.orgId, salon.locationId, next, ids)
        : fresh;
      checkedPromotions(saved);
      if (next && saved.rules.length !== next.length) {
        throw new Error('Incomplete promotion save');
      }
      promotionList.clear(salon);
      if (!active.current) return;
      revision.current++;
      // Some responses echo Last Minute without expanding its default weekdays.
      // Keep just our new rule until a read confirms it, never the previous list.
      const added = next && 'add' in change ? saved.rules.at(-1) : null;
      unconfirmed.current =
        added?.kind === 'lastMinute' && !added.weekdays?.length
          ? { ...added, weekdays: WEEK }
          : null;
      if (saved.rules.length && !unconfirmed.current) promotionList.set(salon, saved, selection);
      setRules(promotionRows(saved.rules));
      setInfo(done);
      setError('');
      onSuccess?.();
    } catch (e) {
      if (!active.current) return;
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
        // Refresh without replaying the write or clearing the submitted draft.
        promotionList.clear(salon);
        try {
          const latest = await api
            .happyHours(salon.orgId, salon.locationId)
            .then(checkedPromotions);
          if (!active.current) return;
          revision.current++;
          unconfirmed.current = null;
          setRules(promotionRows(latest.rules));
          setRemoveId(null);
          setError(t.rights.changedMeanwhile);
        } catch (readError) {
          if (active.current) setLoadError(errorText(readError, t));
        }
      } else {
        setError(errorText(e, t) || t.error.network);
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function add() {
    if (!form || !rules || busy) return;
    setError('');
    setProblem(null);
    const checked = form.kind === 'lastMinute' ? newLastMinuteRule(form) : newRule(form);
    if (!checked.ok) {
      setProblem(checked.problem);
      return;
    }
    void save(
      { add: checked.rule },
      form.kind === 'lastMinute' ? h.promotionSaved : h.saved,
      resetForm,
    );
  }

  function startForm(kind: PromotionDraft['kind']) {
    setForm({ ...EMPTY_FORM, kind });
    setStaffExpanded(false);
    setChoosing(false);
    setProblem(null);
    setError('');
  }

  if (codes)
    return (
      <PromoCodesScreen
        {...props}
        key={salon.locationId}
        services={serviceNames}
        onBack={() => setCodes(false)}
      />
    );

  if (referral)
    return <ReferralScreen {...props} key={salon.orgId} onBack={() => setReferral(false)} />;

  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <View style={styles.row}>
        <Button kind="link" label={h.back} onPress={onBack} />
      </View>
      <Heading>{h.title}</Heading>
      {!form && !choosing && (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={promoWords[props.locale].title}
            style={[
              styles.staffToggle,
              { padding: 14, backgroundColor: colors.card, borderRadius: 14 },
            ]}
            onPress={() => setCodes(true)}
          >
            <Text style={[styles.name, { flexShrink: 1 }]}>{promoWords[props.locale].title}</Text>
            <Text aria-hidden style={styles.name}>
              ›
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={referralWords[props.locale].title}
            style={[
              styles.staffToggle,
              { padding: 14, backgroundColor: colors.card, borderRadius: 14 },
            ]}
            onPress={() => setReferral(true)}
          >
            <Text style={[styles.name, { flexShrink: 1 }]}>
              {referralWords[props.locale].title}
            </Text>
            <Text aria-hidden style={styles.name}>
              ›
            </Text>
          </Pressable>
        </>
      )}
      {info ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.info}>
          {info}
        </Text>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {loadError || (loadError === '' && rules) ? (
        <>
          {loadError ? (
            <ErrorText>{loadError}</ErrorText>
          ) : (
            <Text style={{ color: colors.text }}>{t.error.network}</Text>
          )}
          <Button
            kind="secondary"
            label={loadError ? t.offline.retry : t.day.refresh}
            onPress={() => setAttempt(attempt + 1)}
          />
        </>
      ) : null}

      {form ? (
        <Card>
          {/* Browser text scaling can differ from the native font scale. */}
          <Text
            style={styles.name}
            onLayout={({ nativeEvent }) => setLargeText(nativeEvent.layout.height > 26)}
          >
            {form.kind === 'lastMinute' ? h.lastMinute : h.scheduled}
          </Text>
          {form.kind === 'lastMinute' ? (
            <>
              {largeText ? <Text style={styles.label}>{h.lastMinuteHours}</Text> : null}
              <FormField
                error={problem === 'lastMinuteHours' ? h.badLastMinuteHours : undefined}
                accessibilityLabel={h.lastMinuteHours}
                placeholder={largeText ? undefined : h.lastMinuteHours}
                placeholderTextColor={colors.placeholder}
                value={form.hours}
                onChangeText={(hours) => {
                  if (problem === 'lastMinuteHours') setProblem(null);
                  setForm({ ...form, hours });
                }}
                keyboardType="number-pad"
                style={styles.input}
              />
            </>
          ) : (
            <>
              <Text style={styles.label}>{h.days}</Text>
              <View
                role="group"
                accessibilityLabel={h.days}
                aria-invalid={problem === 'days'}
                aria-describedby={problem === 'days' ? daysErrorId : undefined}
                style={problem === 'days' && styles.invalidDays}
              >
                <ScrollView
                  horizontal={!largeText}
                  scrollEnabled={!largeText}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={[styles.daysRow, largeText && styles.wrapDays]}
                >
                  {weekOrder().map((d) => {
                    const on = form.weekdays.includes(d);
                    return (
                      <Chip
                        key={d}
                        compact
                        label={shortWeekday(d, props.locale)}
                        on={on}
                        hint={problem === 'days' ? h.problem.days : undefined}
                        onPress={() => {
                          setForm({ ...form, weekdays: toggled(form.weekdays, d) });
                          if (problem === 'days') setProblem(null);
                        }}
                      />
                    );
                  })}
                </ScrollView>
              </View>
              {problem === 'days' ? (
                <ErrorText nativeID={daysErrorId}>! {h.problem.days}</ErrorText>
              ) : null}
              <View style={largeText ? { gap: 8 } : styles.row}>
                {largeText ? <Text style={styles.label}>{clockText(h.start)}</Text> : null}
                <FormField
                  containerStyle={!largeText && styles.timeField}
                  error={
                    problem === 'clock' && !parseClock(form.start, 'start')
                      ? clockText(h.problem.clock)
                      : undefined
                  }
                  accessibilityLabel={clockText(h.start)}
                  placeholder={largeText ? undefined : clockText(h.start)}
                  placeholderTextColor={colors.placeholder}
                  value={form.start}
                  onChangeText={(start) => {
                    if (problem === 'hours') setProblem(null);
                    setForm({ ...form, start });
                  }}
                  keyboardType="numbers-and-punctuation"
                  style={styles.input}
                />
                {largeText ? <Text style={styles.label}>{clockText(h.end)}</Text> : null}
                <FormField
                  containerStyle={!largeText && styles.timeField}
                  error={
                    problem === 'clock' && !parseClock(form.end)
                      ? clockText(h.problem.clock)
                      : problem === 'hours'
                        ? h.problem.hours
                        : undefined
                  }
                  accessibilityLabel={clockText(h.end)}
                  placeholder={largeText ? undefined : clockText(h.end)}
                  placeholderTextColor={colors.placeholder}
                  value={form.end}
                  onChangeText={(end) => {
                    if (problem === 'hours') setProblem(null);
                    setForm({ ...form, end });
                  }}
                  keyboardType="numbers-and-punctuation"
                  style={styles.input}
                />
              </View>
            </>
          )}
          {largeText ? <Text style={styles.label}>{h.percent}</Text> : null}
          <FormField
            error={problem === 'percent' ? h.problem.percent : undefined}
            accessibilityLabel={h.percent}
            placeholder={largeText ? undefined : h.percent}
            placeholderTextColor={colors.placeholder}
            value={form.percent}
            onChangeText={(percent) => {
              if (problem === 'percent') setProblem(null);
              setForm({ ...form, percent });
            }}
            keyboardType="number-pad"
            style={styles.input}
          />
          {staffOrder.length > 0 ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: staffExpanded }}
                aria-expanded={staffExpanded}
                onPress={() => setStaffExpanded(!staffExpanded)}
                style={styles.staffToggle}
              >
                <Text style={[styles.text, { flexShrink: 1 }]}>
                  {form.staffIds.length
                    ? fill(staffCopy.selected, { count: String(form.staffIds.length) })
                    : staffCopy.everyone}
                </Text>
                <Text style={{ color: colors.text }} aria-hidden>
                  {staffExpanded ? '▴' : '▾'}
                </Text>
              </Pressable>
              {staffExpanded ? (
                <>
                  <View style={styles.row}>
                    {staffOrder.map((s) => (
                      <Chip
                        key={s.id}
                        label={s.name}
                        on={form.staffIds.includes(s.id)}
                        onPress={() => setForm({ ...form, staffIds: toggled(form.staffIds, s.id) })}
                      />
                    ))}
                  </View>
                  <Text style={styles.muted}>{h.staffHint}</Text>
                </>
              ) : null}
            </>
          ) : null}
          <Text style={styles.muted}>{h.onlyNew}</Text>
          <View style={styles.row}>
            <Button label={h.save} busy={busy} disabled={!rules} onPress={add} />
            <Button
              kind="secondary"
              label={h.cancel}
              disabled={busy}
              onPress={() => {
                resetForm();
                setProblem(null);
                setError('');
              }}
            />
          </View>
        </Card>
      ) : choosing ? (
        <Card>
          <Button kind="secondary" label={h.scheduled} onPress={() => startForm('hours')} />
          <Button kind="secondary" label={h.lastMinute} onPress={() => startForm('lastMinute')} />
          <Button kind="link" label={h.cancel} onPress={() => setChoosing(false)} />
        </Card>
      ) : rules ? (
        <Button
          label={h.add}
          disabled={!canAddPromotion(rules)}
          onPress={() => {
            setChoosing(true);
            setInfo('');
            setError('');
          }}
        />
      ) : null}

      {rules === null ? (
        loadError === null ? (
          <Text style={styles.muted}>{t.loading}</Text>
        ) : null
      ) : rules.length === 0 ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
          {h.empty}
        </Text>
      ) : (
        rules.map((rule) => (
          <PromotionRow
            rule={rule}
            key={rule.rowKey}
            rowKey={rule.rowKey}
            t={t}
            locale={props.locale}
            staffNames={staffNames}
            serviceNames={serviceNames}
            select={setRemoveId}
          >
            {removeId === rule.rowKey ? (
              <View style={{ gap: 8 }}>
                <Text style={styles.text}>{h.removeAsk}</Text>
                <View style={styles.row}>
                  <Button
                    label={h.removeYes}
                    busy={busy}
                    onPress={() => save({ remove: rule }, h.removed, () => setRemoveId(null))}
                  />
                  <Button
                    kind="secondary"
                    label={h.removeNo}
                    disabled={busy}
                    onPress={() => setRemoveId(null)}
                  />
                </View>
              </View>
            ) : null}
          </PromotionRow>
        ))
      )}
    </ScrollView>
  );
}

// PUT regenerates every id. Keep identical promotions mounted, including duplicate offers.
export function promotionRows(rules: Rule[]) {
  const counts = new Map<string, number>();
  return rules.map((rule) => {
    const signature = JSON.stringify([
      rule.kind,
      rule.lastMinuteHours,
      rule.weekdays,
      rule.start,
      rule.end,
      rule.discountPercent,
      rule.staffIds,
      rule.serviceIds,
    ]);
    const occurrence = counts.get(signature) ?? 0;
    counts.set(signature, occurrence + 1);
    return { ...rule, rowKey: signature + ':' + occurrence };
  });
}

const PromotionRow = memo(
  function PromotionRow({
    rowKey,
    t,
    locale,
    staffNames,
    serviceNames,
    select,
    children,
    rule,
  }: {
    rowKey: string;
    t: Dictionary;
    locale: Locale;
    staffNames: Map<string, string> | null;
    serviceNames: Map<string, string> | null;
    select: (key: string) => void;
    children: ReactNode;
    rule: Rule;
  }) {
    const h = t.happyHours;
    const summary =
      rule.kind === 'lastMinute' && rule.lastMinuteHours !== null
        ? fill(h.lastMinuteSummary, { hours: String(rule.lastMinuteHours) })
        : `${daysText(rule.weekdays, locale, h.everyDay)} · ${clockText(`${rule.start}–${rule.end}`)}`;
    return (
      <Card>
        <Text style={styles.discount}>{`−${rule.discountPercent}%`}</Text>
        <Text style={styles.name}>{summary}</Text>
        <Text style={styles.muted}>
          {`${h.staff}: ${namesText(rule.staffIds, staffNames, h.allStaff, h.missingStaff)}`}
        </Text>
        <Text style={styles.muted}>
          {`${h.services}: ${namesText(rule.serviceIds, serviceNames, h.allServices, h.missingService)}`}
        </Text>
        {children ?? (
          <Button
            kind="link"
            label={h.remove}
            a11yLabel={fill(h.removeOne, { what: summary })}
            onPress={() => select(rowKey)}
          />
        )}
      </Card>
    );
  },
  (prev, next) =>
    prev.rowKey === next.rowKey &&
    prev.t === next.t &&
    prev.locale === next.locale &&
    prev.staffNames === next.staffNames &&
    prev.serviceNames === next.serviceNames &&
    prev.select === next.select &&
    prev.children === next.children,
);

function toggled<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

function Chip(props: {
  label: string;
  compact?: boolean;
  hint?: string;
  on: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityHint={props.hint}
      accessibilityRole="button"
      aria-pressed={props.on}
      accessibilityState={{ selected: props.on }}
      onPress={props.onPress}
      style={[styles.chip, props.compact && styles.dayChip, props.on && styles.chipOn]}
    >
      <Text style={[styles.chipText, props.on && { color: colors.onAccent }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 12 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  daysRow: { gap: 2 },
  wrapDays: { flexDirection: 'row', flexWrap: 'wrap' },
  dayChip: { paddingHorizontal: 4 },
  staffToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 44,
    minWidth: 44,
  },
  timeField: { flexGrow: 1, flexBasis: 180, minWidth: 0 },
  invalidDays: { borderWidth: 1, borderColor: colors.danger, padding: 8, borderRadius: 12 },
  name: { fontSize: 17, fontWeight: '600', color: colors.ink },
  discount: { fontSize: 22, fontWeight: '700', color: colors.ink },
  text: { fontSize: 15, color: colors.ink },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted },
  muted: { color: colors.muted, fontSize: 15 },
  info: { color: colors.success, fontSize: 15 },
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
    minWidth: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { ...chipStyles.label, fontSize: 15, color: colors.ink },
}));
