import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { BackHandler, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type Organization } from '../api';
import {
  CURRENCIES,
  currencyName,
  regionForTimeZone,
  salonTimeZones,
  salonZoneOf,
} from '../country';
import { errorText } from '../errors';
import { useClearFormDraft, useFormDraft } from '../formDrafts';
import type { Dictionary } from '../i18n';
import {
  emptyNewSalon,
  newSalonBodies,
  withTimeZone,
  type NewSalonForm,
  type NewSalonProblem,
} from '../newSalon';
import { Button, Card, colors, ErrorText, Heading } from '../ui';
import { ChoiceList } from './SalonScreen';

type TextKey = 'orgName' | 'locationName' | 'addressLine' | 'city' | 'postalCode';
export type PendingOrganization = Pick<Organization, 'id' | 'name'>;

interface NewSalonProps {
  api: BusinessApi;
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

/**
 * Task 350, "Załóż salon": the company and its first salon for a person who has none yet (they
 * registered on the website and skipped its first step). After saving, the app opens the new
 * salon's day like after sign-in; services, team and hours are set as usual.
 */
export function NewSalonScreen(props: NewSalonProps) {
  const { api, t, organization, onOrganizationCreated } = props;
  const [restoring, setRestoring] = useState(api.signedIn && !organization);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!restoring || organization) return;
    let active = true;
    async function restore() {
      const ids = await pendingIds();
      if (ids.length && active) {
        const { organizations } = await api.me();
        if (!active) return;
        const owned = organizations.find((org) => org.role === 'owner' && ids.includes(org.id));
        if (owned) onOrganizationCreated({ id: owned.id, name: owned.name });
      }
      if (active) setRestoring(false);
    }
    void restore().catch((cause: unknown) => {
      if (active) setFailure({ cause });
    });
    return () => {
      active = false;
    };
  }, [api, organization, onOrganizationCreated, restoring, attempt]);

  if (restoring && !organization) {
    return (
      <View style={styles.screen}>
        <Button kind="link" label={t.salon.back} onPress={props.onBack} />
        {failure ? (
          <>
            <ErrorText>{errorText(failure.cause, t)}</ErrorText>
            <Button
              label={t.day.refresh}
              onPress={() => {
                setFailure(null);
                setAttempt((n) => n + 1);
              }}
            />
          </>
        ) : (
          <Text accessibilityRole="progressbar">{t.loading}</Text>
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
    (key) => !(key === 'orgName' && organization) && form[key] !== initial[key],
  );
}

function NewSalonFormScreen(props: NewSalonProps) {
  const { t, locale, onBack } = props;
  const n = t.newSalon;
  const [initial] = useState(() => ({
    ...emptyNewSalon(salonZoneOf(Intl.DateTimeFormat().resolvedOptions().timeZone)),
    orgName: props.organization?.name ?? '',
  }));
  const [draft, setForm] = useFormDraft('newSalon.form', initial);
  const form = props.organization ? { ...draft, orgName: props.organization.name } : draft;
  const clearDraft = useClearFormDraft('newSalon.');
  const [confirmLeave, setConfirmLeave] = useState(false);
  const inputs = useRef<Partial<Record<TextKey, ComponentRef<typeof TextInput> | null>>>({});
  const [problem, setProblem] = useState<NewSalonProblem | null>(null);
  const [error, setError] = useState('');
  const creating = useRef(false);
  const [busy, setBusy] = useState(false);
  const poland = regionForTimeZone(form.timezone) === 'PL';
  const dirty = hasUnsavedSalonFields(form, initial, props.organization);

  // Discarding unsaved fields leaves the organization already created on the server intact.
  const goBack = useCallback(() => {
    if (creating.current) return;
    if (confirmLeave) setConfirmLeave(false);
    else if (dirty) setConfirmLeave(true);
    else onBack();
  }, [confirmLeave, dirty, onBack]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      goBack();
      return true;
    });
    return () => sub.remove();
  }, [goBack]);

  const { timezone, currency } = form;
  const countryChoices = useMemo(
    () => (
      <Card>
        <Text style={styles.section}>{t.salon.country}</Text>
        <ChoiceList
          disabled={busy}
          t={t}
          label={t.salon.timeZone}
          hint={t.salon.timeZoneHint}
          value={timezone}
          options={salonTimeZones(locale).map((z) => ({ value: z.timeZone, label: z.label }))}
          onChange={(timezone) => {
            setForm((current) => withTimeZone(current, timezone));
            setProblem((current) => (current === 'postalCode' ? null : current));
          }}
        />
        <ChoiceList
          disabled={busy}
          t={t}
          label={t.salon.currency}
          hint={t.newSalon.currencyHint}
          value={currency}
          options={CURRENCIES.map((c) => ({ value: c, label: currencyName(c, locale) }))}
          onChange={(currency) =>
            setForm((current) => ({ ...current, currency, currencyChosen: true }))
          }
        />
      </Card>
    ),
    [t, locale, timezone, currency, setForm, busy],
  );

  const problems: Record<NewSalonProblem, string> = {
    orgName: n.badOrgName,
    locationName: n.badLocationName,
    address: t.salon.badAddress,
    city: t.salon.badCity,
    postalCode: poland ? n.badPostalCodePl : t.salon.badPostalCode,
  };

  function showProblem(next: NewSalonProblem) {
    setProblem(next);
    inputs.current[next === 'address' ? 'addressLine' : next]?.focus();
  }

  async function create() {
    if (creating.current) return;
    setError('');
    const bodies = newSalonBodies(form, locale);
    if ('problem' in bodies) {
      showProblem(bodies.problem);
      return;
    }
    creating.current = true;
    setBusy(true);
    setProblem(null);
    let orgId = props.organization?.id;
    try {
      if (!orgId) {
        const org = await props.api.createOrganization(bodies.organization);
        orgId = org.id;
        props.onOrganizationCreated({ id: orgId, name: org.name ?? bodies.organization.name });
        await rememberPending(orgId, true);
      }
      await props.api.createLocation(orgId, bodies.location);
      await rememberPending(orgId, false);
      clearDraft();
      props.onCreated();
    } catch (e) {
      creating.current = false;
      setBusy(false);
      const path = e instanceof ApiError && e.code === 'VALIDATION_ERROR' && e.details[0]?.path;
      if (path === 'name') showProblem(orgId ? 'locationName' : 'orgName');
      else if (path === 'addressLine') showProblem('address');
      else if (path === 'city' || path === 'postalCode') showProblem(path);
      else setError(errorText(e, t));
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
      <View style={styles.field}>
        <Text nativeID={`${fieldId}-label`} style={styles.label}>
          {label}
        </Text>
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
        {options.hint ? (
          <Text nativeID={hintId} style={styles.small}>
            {options.hint}
          </Text>
        ) : null}
      </View>
    );
  };

  if (confirmLeave) {
    return (
      <ScrollView contentContainerStyle={styles.screen}>
        <Heading>{t.navigation.unsaved}</Heading>
        <Button label={t.salon.back} onPress={goBack} />
        <Button
          label={t.navigation.discard}
          kind="secondary"
          onPress={() => {
            clearDraft();
            onBack();
          }}
        />
      </ScrollView>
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
        {field('addressLine', t.salon.address, { maxLength: 200 })}
        {field('city', t.salon.city, { maxLength: 100 })}
        {field('postalCode', t.salon.postalCode, {
          maxLength: 12,
          numeric: poland,
          placeholder: poland ? '00-000' : undefined,
        })}
      </Card>
      {countryChoices}
      <Text style={styles.small}>{n.after}</Text>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button label={n.create} busy={busy} onPress={create} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 12 },
  field: { gap: 4, marginBottom: 10 },
  label: { fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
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
});
