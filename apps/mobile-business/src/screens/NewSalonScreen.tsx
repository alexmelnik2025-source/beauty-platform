import { stateWords } from '../stateWords';
import { US_STATE_OPTIONS } from '../american';
import { FormGroup, FormScrollView as ScrollView } from '../FormScrollView';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  useWindowDimensions,
  Modal,
  Platform,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ApiError, type BusinessApi, type Locale, type Organization } from '../api';
import { currencyName, matching, phoneCountry, salonTimeZones } from '../country';
import { useSalonCountries } from '../useSalonCountries';
import { errorText } from '../errors';
import { useBackButton, useLeaveCheck } from './SaveBar';
import { useClearFormDraft, useFormDraft } from '../formDrafts';
import { addressWords, fill, type Dictionary } from '../i18n';
import {
  recoveredOrganization,
  type OrganizationAttempt,
  emptyNewSalon,
  newSalonBodies,
  withState,
  withTimeZone,
  withCountry,
  type NewLocationBody,
  type NewSalonForm,
  type NewSalonProblem,
} from '../newSalon';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { withNetworkTimeout } from './HistoryScreen';
import { newSalonLabels } from './newSalonLabels';
import { themedStyles } from '../theme';

type TextKey = 'orgName' | 'locationName' | 'addressLine' | 'city' | 'postalCode';
export type PendingOrganization = Pick<Organization, 'id' | 'name'> & {
  submitted?: NewLocationBody;
};

interface NewSalonProps {
  api: BusinessApi;
  offlineBanner?: boolean;
  organizationAttempt?: { current: OrganizationAttempt | null };
  t: Dictionary;
  locale: Locale;
  organization: PendingOrganization | null;
  onOrganizationCreated: (organization: PendingOrganization) => void;
  onCreated: () => void;
  onBack: () => void;
}

const pendingKey = 'beauty.business.pendingSalonOrganizations';

// Remember only server-issued IDs. The signed-in owner's membership supplies the name.
async function pendingIds(): Promise<string[]> {
  try {
    if (Platform.OS === 'web') {
      const prefix = pendingKey + '.';
      return Object.keys(globalThis.localStorage)
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length));
    }
    const storage = await import('expo-secure-store');
    const raw = await storage.getItemAsync(pendingKey);
    if (!raw) return [];
    const ids: unknown = JSON.parse(raw);
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

async function rememberPending(id: string, pending: boolean) {
  try {
    if (Platform.OS === 'web') {
      // Separate keys let tabs finish different organizations independently.
      const key = pendingKey + '.' + id;
      if (pending) globalThis.localStorage.setItem(key, '1');
      else globalThis.localStorage.removeItem(key);
      return;
    }
    const storage = await import('expo-secure-store');
    const ids = new Set(await pendingIds());
    if (pending) ids.add(id);
    else ids.delete(id);
    if (ids.size) await storage.setItemAsync(pendingKey, JSON.stringify([...ids]));
    else await storage.deleteItemAsync(pendingKey);
  } catch {
    // If device storage is unavailable the current session still keeps the organization.
  }
}

// Startup can go straight to the calendar without mounting the setup form.
export async function clearCompletedSalons(ownedIds: string[]) {
  if (!ownedIds.length) return;
  for (const id of await pendingIds()) {
    if (ownedIds.includes(id)) await rememberPending(id, false);
  }
}

/**
 * Task 350, "Załóż salon": the company and its first salon for a person who has none yet (they
 * registered on the website and skipped its first step). After saving, the app opens the new
 * salon's day like after sign-in; services, team and hours are set as usual.
 */
export function NewSalonScreen(props: NewSalonProps) {
  const { api, t, organization, onOrganizationCreated, onCreated } = props;
  const [restoring, setRestoring] = useState(api.signedIn && !organization);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!restoring || organization) return;
    let active = true;
    async function restore() {
      const ids = await pendingIds();
      if (ids.length && active) {
        const { organizations } = await withNetworkTimeout(api.me());
        if (!active) return;
        const owned = organizations.find((org) => org.role === 'owner' && ids.includes(org.id));
        if (owned) {
          const locations = await withNetworkTimeout(api.locations(owned.id));
          if (!Array.isArray(locations)) throw new Error('Invalid location list');
          if (locations.length) {
            await rememberPending(owned.id, false);
            if (active) onCreated();
            return;
          }
          if (active) onOrganizationCreated({ id: owned.id, name: owned.name });
        }
      }
      if (active) setRestoring(false);
    }
    void restore().catch((cause: unknown) => {
      if (active) setFailure({ cause });
    });
    return () => {
      active = false;
    };
  }, [api, organization, onOrganizationCreated, onCreated, restoring, attempt]);

  if (restoring && !organization) {
    return (
      <View style={styles.screen}>
        <Button kind="link" label={t.salon.back} onPress={props.onBack} />
        {failure ? (
          <>
            <ErrorText>
              {errorText(failure.cause, t) || (props.offlineBanner ? '' : t.error.network)}
            </ErrorText>
            <Button
              label={t.retry}
              onPress={() => {
                setFailure(null);
                setAttempt((n) => n + 1);
              }}
            />
          </>
        ) : (
          <Text style={{ color: colors.text }} accessibilityRole="progressbar">
            {t.loading}
          </Text>
        )}
      </View>
    );
  }
  return <NewSalonFormScreen {...props} />;
}

export function hasUnsavedSalonFields(
  form: NewSalonForm,
  initial: NewSalonForm,
  organization: PendingOrganization | null,
) {
  return (Object.keys(initial) as (keyof NewSalonForm)[]).some(
    (key) =>
      !((key === 'orgName' || key === 'company') && organization) && form[key] !== initial[key],
  );
}

function HelpButton(props: { label: string; expanded: boolean; toggle: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ expanded: props.expanded }}
      aria-expanded={props.expanded}
      onPress={props.toggle}
      style={styles.help}
    >
      <Text style={styles.helpText}>?</Text>
    </Pressable>
  );
}

type ChoiceKey = 'timezone' | 'country' | 'company' | 'state';

function NewSalonFormScreen(props: NewSalonProps) {
  const { t, locale, onBack } = props;
  const { fontScale } = useWindowDimensions();
  const n = t.newSalon;
  const [initial] = useState(() => ({
    ...emptyNewSalon(),
    orgName: props.organization?.name ?? '',
  }));
  const [draft, setForm] = useFormDraft('newSalon.form', initial);
  const { countries, options, loading, failed, reload } = useSalonCountries(props.api, locale);
  // A salon is usually where its owner's phone is; both countries can still be changed below.
  const [here] = useState(() => phoneCountry(Intl.DateTimeFormat().resolvedOptions().timeZone));
  const sole = countries.length === 1 ? countries[0] : countries.find((c) => c.country === here);
  const market = draft.country ? countries.find((c) => c.country === draft.country) : sole;
  const form = {
    ...draft,
    orgName: props.organization?.name ?? draft.orgName,
    company: draft.company || sole?.country || '',
    country: market?.country ?? '',
    currency: market?.currency ?? '',
    timezone: market ? draft.timezone || market.timezone : '',
    postalCodePattern: market?.postalCodePattern ?? '',
  };
  const labels = t.salonCountry;
  const clearDraft = useClearFormDraft('newSalon.');
  const inputs = useRef<Partial<Record<TextKey, ComponentRef<typeof TextInput> | null>>>({});
  const [problem, setProblem] = useState<NewSalonProblem | ChoiceKey | null>(null);
  const [error, setError] = useState('');
  const localAttempt = useRef<OrganizationAttempt | null>(null);
  const attempt = props.organizationAttempt ?? localAttempt;
  const creating = useRef(false);
  const [busy, setBusy] = useState(false);
  const postalPattern = market && new RegExp(market.postalCodePattern);
  const dashed = !!postalPattern && postalPattern.test('00-000') && !postalPattern.test('ABCDE');
  const dirty = hasUnsavedSalonFields(draft, initial, props.organization);

  // Discarding unsaved fields leaves the organization already created on the server intact.
  const check = useLeaveCheck({
    t,
    dirty,
    what: t.settings.changed.newSalon,
    busy,
    // A new salon opens by itself, so there is nothing left to leave.
    save: () => create(),
    discard: clearDraft,
  });
  function goBack() {
    if (!creating.current) check.leave(onBack);
  }
  useBackButton(goBack);

  const copy = newSalonLabels[locale];
  const [help, setHelp] = useState<TextKey | ChoiceKey | null>(null);
  const [picker, setPicker] = useState<ChoiceKey | null>(null);
  const [query, setQuery] = useState('');
  const zones = useMemo(
    () =>
      salonTimeZones(locale, undefined, market?.country).map((z) => ({
        value: z.timeZone,
        label: z.label,
      })),
    [locale, market?.country],
  );
  const pickerLabel =
    picker === 'state'
      ? stateWords[locale].state
      : picker === 'timezone'
        ? labels.zone
        : picker === 'company'
          ? labels.company
          : labels.location;
  const helpButton = (key: TextKey | ChoiceKey, label: string) => (
    <HelpButton
      label={key === 'orgName' || key === 'locationName' ? copy[key] : `${copy.help}: ${label}`}
      expanded={help === key}
      toggle={() => setHelp((current) => (current === key ? null : key))}
    />
  );

  const place = addressWords(locale, form.country);
  const problems: Record<NewSalonProblem | ChoiceKey, string> = {
    timezone: copy.badZone,
    country: labels.invalid,
    company: labels.choose,
    orgName: n.badOrgName,
    locationName: n.badLocationName,
    address: place.badAddress,
    city: t.salon.badCity,
    state: stateWords[locale].choose,
    postalCode: dashed ? n.badPostalCodePl : place.badPostalCode,
  };

  function showProblem(next: NewSalonProblem) {
    setProblem(next);
    if (next !== 'state') inputs.current[next === 'address' ? 'addressLine' : next]?.focus();
  }

  async function create() {
    if (creating.current) return;
    setError('');
    const bodies = newSalonBodies(form, locale);
    if ('problem' in bodies) {
      showProblem(bodies.problem);
      return;
    }
    if (!props.organization && !countries.some((c) => c.country === form.company)) {
      setProblem('company');
      return;
    }
    if (!market) {
      setProblem('country');
      return;
    }
    creating.current = true;
    setBusy(true);
    setProblem(null);
    let organization = props.organization;
    let orgId = organization?.id;
    try {
      // Only an owner can list every location and create the first one. Refresh
      // memberships on retry just as on startup. The server enforces the role on POST.
      const { organizations } = await withNetworkTimeout(props.api.me());
      if (!orgId) {
        const recovered = attempt.current && recoveredOrganization(attempt.current, organizations);
        if (recovered === 'ambiguous') throw new ApiError(409, 'Ambiguous organization');
        let org = recovered;
        if (!org) {
          attempt.current = {
            name: bodies.organization.name,
            previousIds: organizations.map((item) => item.id),
          };
          try {
            org = await withNetworkTimeout(props.api.createOrganization(bodies.organization));
          } catch (error) {
            // A truncated success response or a timeout can follow a committed write.
            if (
              error instanceof ApiError &&
              error.status >= 400 &&
              error.status < 500 &&
              error.status !== 408
            )
              attempt.current = null;
            throw error;
          }
        }
        if (typeof org?.id !== 'string' || !org.id.trim())
          throw new Error('Missing organization ID');
        attempt.current = null;
        orgId = org.id;
        organization = { id: orgId, name: org.name ?? bodies.organization.name };
        props.onOrganizationCreated(organization);
        await rememberPending(orgId, true);
      }
      const owned = organizations.some((org) => org.id === orgId && org.role === 'owner');
      // Only a freshly created company can be absent from the pre-write membership list.
      if (props.organization && !owned) throw new Error('Unconfirmed organization ownership');
      const locations = owned ? await withNetworkTimeout(props.api.locations(orgId)) : [];
      if (!Array.isArray(locations)) throw new Error('Invalid location list');
      // Compare against the submitted address even if the form changed after a lost reply.
      const submitted = organization?.submitted ?? bodies.location;
      if (
        locations.length &&
        !locations.some(
          (item) =>
            item.name === submitted.name &&
            item.addressLine === submitted.addressLine &&
            item.city === submitted.city &&
            (item.state ?? '') === (submitted.state ?? '') &&
            item.postalCode === submitted.postalCode &&
            item.country === submitted.country,
        )
      ) {
        throw new ApiError(409, 'Unexpected first location');
      }
      if (!locations.length) {
        props.onOrganizationCreated({
          id: orgId,
          name: organization?.name ?? bodies.organization.name,
          submitted: bodies.location,
        });
        const location = await withNetworkTimeout(props.api.createLocation(orgId, bodies.location));
        if (!location?.id?.trim()) throw new Error('Missing location ID');
      }
      await rememberPending(orgId, false);
      clearDraft();
      props.onCreated();
    } catch (e) {
      creating.current = false;
      setBusy(false);
      const path =
        e instanceof ApiError &&
        e.status >= 400 &&
        e.status < 500 &&
        (e.details.find((d) => d.path === 'country' || d.path === 'currency')?.path ??
          e.details.find((d) =>
            ['name', 'addressLine', 'city', 'state', 'postalCode', 'timezone'].includes(d.path),
          )?.path);
      if (path === 'name') showProblem(orgId ? 'locationName' : 'orgName');
      else if (path === 'addressLine') showProblem('address');
      else if (path === 'city' || path === 'state' || path === 'postalCode') showProblem(path);
      else if (path === 'timezone') setProblem(path);
      else if (path === 'currency' || path === 'country') {
        setProblem(orgId ? 'country' : 'company');
        reload();
      } else setError(errorText(e, t) || t.error.network);
    }
  }

  const field = (
    key: TextKey,
    label: string,
    options: { maxLength: number; hint?: string; placeholder?: string; numeric?: boolean },
  ) => {
    const invalid = problem !== null && problem === (key === 'addressLine' ? 'address' : key);
    const fieldId = `new-salon-${key}`;
    const hintId = options.hint ? `${fieldId}-hint` : undefined;
    return (
      <FormGroup style={styles.field}>
        <View style={styles.row}>
          <Text nativeID={`${fieldId}-label`} style={styles.label}>
            {label}
          </Text>
          {options.hint && helpButton(key, label)}
        </View>
        <TextInput
          ref={(input) => {
            inputs.current[key] = input;
          }}
          accessibilityLabel={label}
          aria-labelledby={`${fieldId}-label`}
          accessibilityHint={invalid ? problems[problem] : options.hint}
          editable={!busy && !(key === 'orgName' && props.organization)}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${fieldId}-error` : hintId}
          value={form[key]}
          multiline={key === 'addressLine'}
          numberOfLines={key === 'addressLine' ? 2 : undefined}
          submitBehavior="blurAndSubmit"
          maxLength={options.maxLength}
          keyboardType={options.numeric ? 'numbers-and-punctuation' : undefined}
          placeholder={options.placeholder}
          placeholderTextColor={colors.placeholder}
          onChangeText={(value) => {
            setForm((current) => ({
              ...current,
              [key]: key === 'addressLine' ? value.replace(/[\r\n]+/g, ' ') : value,
            }));
            if (
              invalid ||
              (key === 'orgName' && problem === 'locationName' && !form.locationName.trim())
            )
              setProblem(null);
          }}
          style={[styles.input, invalid && styles.invalid]}
        />
        {invalid ? (
          <Text
            nativeID={`${fieldId}-error`}
            role="alert"
            accessibilityLiveRegion="assertive"
            style={styles.fieldError}
          >
            ! {problems[problem]}
          </Text>
        ) : null}
        {hintId ? (
          <Text
            nativeID={hintId}
            aria-hidden={help !== key}
            style={[styles.small, help !== key && styles.hidden]}
          >
            {options.hint}
          </Text>
        ) : null}
      </FormGroup>
    );
  };

  function choice(key: ChoiceKey, label: string, shortLabel: string, value: string, hint?: string) {
    const missing =
      key === 'country'
        ? draft.country && !market
        : key === 'company' && draft.company && !countries.some((c) => c.country === draft.company);
    const invalid = problem === key || (!!countries.length && !!missing);
    return (
      <View style={styles.field}>
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t.salon.choiceChange}: ${label}`}
            accessibilityValue={{ text: value }}
            accessibilityHint={invalid ? problems[key] : undefined}
            aria-invalid={invalid}
            aria-describedby={invalid ? `new-salon-${key}-error` : undefined}
            disabled={busy || !countries.length || (key === 'timezone' && !market)}
            onPress={() => {
              setQuery('');
              setPicker(key);
            }}
            style={[
              styles.choice,
              ((key !== 'timezone' && key !== 'state') || fontScale >= 1.5) && styles.countryChoice,
              invalid && styles.invalid,
            ]}
          >
            <Text style={styles.shortLabel}>{shortLabel}</Text>
            <Text accessibilityLabel={`${label}: ${value}`} style={styles.selected}>
              {key === 'timezone' ? (value.match(/\(([^()]+)\)$/)?.[1] ?? value) : value}
            </Text>
            {(key === 'timezone' || key === 'state') && (
              <Text style={{ color: colors.text }} accessibilityElementsHidden aria-hidden>
                ›
              </Text>
            )}
          </Pressable>
          {hint && helpButton(key, label)}
        </View>
        {invalid && <ErrorText nativeID={`new-salon-${key}-error`}>! {problems[key]}</ErrorText>}
        {help === key && <Text style={styles.small}>{hint}</Text>}
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <Button kind="link" label={t.salon.back} disabled={busy} onPress={goBack} />
      <Heading>{n.title}</Heading>
      <Text style={styles.muted}>{n.lead}</Text>
      <Card>
        {field('orgName', n.orgName, { maxLength: 120, hint: n.orgNameHint })}
        {field('locationName', n.locationName, { maxLength: 100, hint: n.locationNameHint })}
        {field('addressLine', place.address, { maxLength: 200 })}
        {field('city', t.salon.city, { maxLength: 100 })}
        {form.country === 'US' &&
          choice(
            'state',
            stateWords[locale].state,
            stateWords[locale].state,
            US_STATE_OPTIONS.find((s) => s.value === form.state)?.label ??
              stateWords[locale].choose,
            stateWords[locale].hint,
          )}
        {field('postalCode', place.postalCode, {
          maxLength: 12,
          numeric: dashed,
          placeholder: dashed ? '00-000' : undefined,
        })}
      </Card>
      <Card>
        <Text style={styles.section}>{t.salon.country}</Text>
        {!props.organization &&
          choice(
            'company',
            labels.company,
            labels.company,
            options.find((c) => c.value === form.company)?.label ?? labels.choose,
          )}
        {choice(
          'country',
          labels.location,
          labels.location,
          options.find((c) => c.value === form.country)?.label ?? labels.choose,
          labels.hint,
        )}
        {!loading && !countries.length && (
          <>
            <ErrorText>{failed ? t.error.network : labels.unavailable}</ErrorText>
            <Button label={failed ? t.retry : t.day.refresh} onPress={reload} />
          </>
        )}
        {choice(
          'timezone',
          labels.zone,
          copy.zone,
          zones.find((z) => z.value === form.timezone)?.label ?? form.timezone,
          t.salon.timeZoneHint,
        )}
        <Text
          style={{ color: colors.text }}
          accessibilityLabel={t.salon.currency + ': ' + form.currency}
        >
          {t.salon.currency} · {form.currency ? currencyName(form.currency, locale) : '—'}
        </Text>
      </Card>
      {picker && (
        <Modal
          visible
          presentationStyle="pageSheet"
          accessibilityLabel={pickerLabel}
          onRequestClose={() => setPicker(null)}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={[styles.screen, styles.picker]}
          >
            <Heading>{pickerLabel}</Heading>
            <Button
              kind="link"
              label={t.salon.choiceClose}
              a11yLabel={`${t.salon.choiceClose}: ${pickerLabel}`}
              onPress={() => setPicker(null)}
            />
            <TextInput
              accessibilityLabel={fill(t.salon.choiceSearch, { what: pickerLabel })}
              placeholder={t.salon.choiceSearchPlaceholder}
              value={query}
              onChangeText={setQuery}
              style={styles.input}
            />
            <FlatList
              data={matching(
                picker === 'state' ? US_STATE_OPTIONS : picker === 'timezone' ? zones : options,
                query,
              )}
              keyExtractor={(item) => item.value}
              accessibilityRole="radiogroup"
              accessibilityLabel={pickerLabel}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={<Text style={{ color: colors.text }}>{t.salon.choiceNone}</Text>}
              renderItem={({ item }) => (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityLabel={item.label}
                  accessibilityState={{ checked: form[picker] === item.value }}
                  aria-checked={form[picker] === item.value}
                  onPress={() => {
                    setForm((current) =>
                      picker === 'state'
                        ? withState(current, item.value)
                        : picker === 'timezone'
                          ? withTimeZone(current, item.value)
                          : picker === 'company'
                            ? { ...current, company: item.value }
                            : withCountry(
                                current,
                                countries.find((c) => c.country === item.value)!,
                              ),
                    );
                    setProblem((current) =>
                      current === picker || (picker === 'country' && current === 'postalCode')
                        ? null
                        : current,
                    );
                    setPicker(null);
                  }}
                  style={styles.option}
                >
                  <Text style={{ color: colors.text }}>
                    {form[picker] === item.value ? '✓ ' : ''}
                    {item.label}
                  </Text>
                </Pressable>
              )}
            />
          </KeyboardAvoidingView>
        </Modal>
      )}
      <Text style={styles.small}>{n.after}</Text>
      {error && !(props.offlineBanner && error === t.error.network) ? (
        <ErrorText>{error}</ErrorText>
      ) : null}
      <Button label={n.create} disabled={!countries.length} busy={busy} onPress={create} />
      {check.sheet}
    </ScrollView>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 12 },
  field: { gap: 4, marginBottom: 10 },
  label: { flexShrink: 1, fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  help: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  helpText: { color: colors.muted, fontWeight: '700' },
  choice: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 8,
    gap: 6,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  countryChoice: { flexDirection: 'column', alignItems: 'stretch', paddingVertical: 8 },
  selected: { flexShrink: 1, color: colors.ink, fontWeight: '600' },
  hidden: { display: 'none' },
  shortLabel: { color: colors.muted, flexShrink: 1 },
  picker: { flex: 1, backgroundColor: colors.card },
  option: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  section: { fontSize: 16, color: colors.ink, fontWeight: '700', marginBottom: 10 },
  invalid: { borderColor: colors.danger },
  fieldError: { color: colors.danger, fontSize: 15 },
  input: {
    minWidth: 0,
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
}));
