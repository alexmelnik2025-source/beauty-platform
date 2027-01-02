import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Seller, type SellerProfile } from '../api';
import { errorText } from '../errors';
import { FormField, FieldGroup } from '../formFields';
import { fill, type Dictionary } from '../i18n';
import { screenRead } from '../network';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { withNetworkTimeout } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';
import { fields, sellerFields, sellerSubmission, type Field } from './sellerProfile';
import { themedStyles } from '../theme';

type Props = { api: BusinessApi; salon: SalonChoice; t: Dictionary };

export function SellerProfileCard(props: Props & { subtitle: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.t.sellerProfile.title}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={() => setOpen(!open)}
        style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 }}
      >
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '600', color: colors.ink, fontSize: 16 }}>
            {props.t.sellerProfile.title}
          </Text>
          <Text style={{ color: colors.muted }}>{props.subtitle}</Text>
        </View>
        <Text aria-hidden style={{ color: colors.muted, fontSize: 20 }}>
          {open ? '⌄' : '›'}
        </Text>
      </Pressable>
      {open && <Shops {...props} />}
    </>
  );
}

function nonBlank(value: unknown) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validSeller(seller: Seller, orgId: string) {
  return (
    seller != null &&
    (seller.organizationId === undefined || seller.organizationId === orgId) &&
    nonBlank(seller.id) &&
    nonBlank(seller.name) &&
    Array.isArray(seller.locationIds) &&
    seller.locationIds.every(nonBlank)
  );
}

function hasWriteMetadata(seller: Seller) {
  return (
    nonBlank(seller.organizationId) && Number.isSafeInteger(seller.version) && seller.version > 0
  );
}

function availableAt(seller: Seller, locationId: string) {
  return !seller.locationIds.length || seller.locationIds.includes(locationId);
}

function validProfile(
  data: SellerProfile,
  orgId: string,
  id: string,
  locationId: string,
  t: Dictionary,
) {
  if (!data || !validSeller(data.seller, orgId) || data.seller.id !== id) return false;
  const { seller, profile, agreementVersion, countries, permittedCountries } = data;
  return (
    availableAt(seller, locationId) &&
    (hasWriteMetadata(seller) || (seller.status === 'draft' && profile === null)) &&
    Object.hasOwn(t.sellerProfile.statuses, seller.status) &&
    nonBlank(agreementVersion) &&
    Array.isArray(countries) &&
    countries.every((c) => nonBlank(c?.iso2) && nonBlank(c.name)) &&
    Array.isArray(permittedCountries) &&
    permittedCountries.every(nonBlank) &&
    (profile === null ||
      (nonBlank(profile?.acceptedAt) &&
        nonBlank(profile.agreementVersion) &&
        fields.every(
          (field) => nonBlank(profile[field]) || (field === 'vatId' && profile[field] === null),
        )))
  );
}

function Shops({ api, salon, t }: Props) {
  const { orgId, locationId, locationName } = salon;
  const s = t.sellerProfile;
  const [shops, setShops] = useState<Seller[]>();
  const [id, setId] = useState<string>();
  const [data, setData] = useState<SellerProfile>();
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const reload = () => setAttempt((n) => n + 1);

  useEffect(() => {
    const controller = screenRead(reload);
    const { signal } = controller;
    setError('');
    setData(undefined);
    async function read() {
      if (id) {
        const result = await withNetworkTimeout(api.sellerProfile(orgId, id, signal), signal);
        if (signal.aborted) return;
        if (!validProfile(result, orgId, id, locationId, t)) return setError(t.error.generic);
        setData(result);
      } else {
        const list = await withNetworkTimeout(api.sellers(orgId, signal), signal);
        if (signal.aborted) return;
        if (!Array.isArray(list) || !list.every((shop) => validSeller(shop, orgId)))
          return setError(t.error.generic);
        const available = list.filter((shop) => availableAt(shop, locationId));
        setShops(available);
        if (available.length === 1 && available[0]!.locationIds.length) setId(available[0]!.id);
      }
    }
    void read().catch((cause) => {
      if (!signal.aborted) setError(errorText(cause, t));
    });
    return () => controller.abort();
  }, [api, orgId, locationId, id, attempt, t]);

  async function create() {
    setCreating(true);
    setError('');
    try {
      const draft = await withNetworkTimeout(api.createSeller(orgId, locationId, locationName));
      if (!validSeller(draft, orgId) || !draft.locationIds.includes(locationId))
        return setError(t.error.generic);
      setShops((current) => [...(current ?? []), draft]);
      setId(draft.id);
    } catch (cause) {
      setError(errorText(cause, t));
    } finally {
      setCreating(false);
    }
  }
  const linked = shops?.some((shop) => shop.locationIds.length);
  return (
    <View style={styles.group}>
      {shops &&
        (shops.length > 1 || !linked) &&
        shops.map((shop) => (
          <Button
            key={shop.id}
            kind="secondary"
            label={shop.name}
            selected={id === shop.id}
            disabled={creating}
            onPress={() => {
              if (shop.id !== id) {
                setData(undefined);
                setId(shop.id);
              }
            }}
          />
        ))}
      {shops && !linked && (
        <Button label={fill(s.create, { name: locationName })} busy={creating} onPress={create} />
      )}
      {error ? (
        <>
          <ErrorText>{error}</ErrorText>
          <Button label={t.retry} kind="link" onPress={reload} />
        </>
      ) : !shops || (id && !data) ? (
        <Text style={{ color: colors.text }} role="status">
          {t.loading}
        </Text>
      ) : null}
      {data && data.seller.id === id && (
        <ProfileForm
          key={id}
          locationId={locationId}
          api={api}
          data={data}
          t={t}
          reload={reload}
          onSaved={(updated) =>
            setData((current) => (current?.seller.id === updated.seller.id ? updated : current))
          }
        />
      )}
    </View>
  );
}

function ProfileForm({
  locationId,
  api,
  data,
  t,
  reload,
  onSaved,
}: {
  api: BusinessApi;
  locationId: string;
  data: SellerProfile;
  t: Dictionary;
  reload: () => void;
  onSaved: (data: SellerProfile) => void;
}) {
  const s = t.sellerProfile;
  const { seller, profile, permittedCountries } = data;
  const blocked = seller.status === 'blocked';
  const [values, setValues] = useState(() => sellerFields(profile));
  const needsReview =
    seller.status !== 'verified' ||
    !profile ||
    (['legalName', 'registrationNumber', 'vatId', 'registrationCountry'] as const).some(
      (key) => values[key].trim() !== (profile[key] ?? ''),
    );
  const [accepted, setAccepted] = useState(false);
  const [choice, setChoice] = useState<Field>();
  const [errors, setErrors] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  function change(field: Field, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => current.filter((key) => key !== field));
    setChoice(undefined);
    setSaved(false);
  }

  async function submit() {
    const missing: string[] = fields.filter((field) => field !== 'vatId' && !values[field].trim());
    if (!accepted) missing.push('acceptAgreement');
    setErrors(missing);
    setError('');
    const body = sellerSubmission(data, values, accepted);
    if (!body || missing.length) return;
    setSaving(true);
    try {
      const result = await withNetworkTimeout(
        api.submitSellerProfile(seller.organizationId, seller.id, body),
      );
      // A draft may have no profile on read, but a successful submission must return it.
      if (!validProfile(result, seller.organizationId, seller.id, locationId, t) || !result.profile)
        return setError(t.error.generic);
      setValues(sellerFields(result.profile));
      setAccepted(false);
      setSaved(true);
      onSaved(result);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) setStale(true);
      else if (
        cause instanceof ApiError &&
        cause.code === 'VALIDATION_ERROR' &&
        cause.details.length
      ) {
        const paths = cause.details.map((detail) => detail.path);
        setErrors(paths);
        const visibleFields: readonly string[] = [...fields, 'acceptAgreement'];
        if (paths.some((path) => !visibleFields.includes(path))) setError(t.error.generic);
      } else setError(errorText(cause, t));
    } finally {
      setSaving(false);
    }
  }

  const consentError = errors.includes('acceptAgreement') ? s.consent : undefined;
  const countries = data.countries.map((c) => [c.iso2, c.name] as const);
  return (
    <View style={styles.group}>
      <Text style={styles.heading}>{seller.name}</Text>
      <Text style={{ color: colors.text }} role="status">
        {fill(s.status, { status: s.statuses[seller.status] })}
      </Text>
      <Text style={{ color: colors.text }}>
        {fill(s.permits, { countries: permittedCountries.join(', ') || s.none })}
      </Text>
      {profile && (
        <Text style={{ color: colors.text }}>
          {fill(s.accepted, {
            version: profile.agreementVersion,
            date: profile.acceptedAt.slice(0, 10),
          })}
        </Text>
      )}
      {fields.map((field) => {
        const label = s.fields[field];
        const problem = errors.includes(field) ? s.invalid : undefined;
        const options =
          field === 'sellerType'
            ? Object.entries(s.types)
            : field === 'registrationCountry' || field === 'returnCountry'
              ? countries
              : null;
        const value = values[field];
        const selected = options?.find(([key]) => key === value)?.[1];
        return (
          <View key={field} style={{ gap: 4 }}>
            <Text style={styles.label}>{label}</Text>
            {options ? (
              <FieldGroup error={problem}>
                <Button
                  kind="secondary"
                  label={selected || s.choose}
                  a11yLabel={label + ' · ' + (selected || s.choose)}
                  disabled={blocked || saving}
                  expanded={choice === field}
                  onPress={() => setChoice(choice === field ? undefined : field)}
                />
                {choice === field &&
                  options.map(([key, name]) => (
                    <Button
                      key={key}
                      label={name}
                      kind="link"
                      selected={value === key}
                      disabled={saving}
                      onPress={() => change(field, key)}
                    />
                  ))}
              </FieldGroup>
            ) : (
              <FormField
                style={styles.input}
                value={value}
                editable={!blocked && !saving}
                accessibilityLabel={label}
                error={problem}
                autoCapitalize={field === 'contactEmail' ? 'none' : 'sentences'}
                keyboardType={
                  field === 'contactPhone'
                    ? 'phone-pad'
                    : field === 'contactEmail'
                      ? 'email-address'
                      : 'default'
                }
                multiline={field === 'returnAddress' || field === 'legalAddress'}
                onChangeText={(text) => change(field, text)}
              />
            )}
          </View>
        );
      })}
      {!blocked && (
        <>
          {seller.status === 'verified' && needsReview && (
            <Text style={{ color: colors.text }} role="alert" accessibilityLiveRegion="polite">
              {s.warning}
            </Text>
          )}
          <FieldGroup error={consentError}>
            <Pressable
              accessibilityRole="checkbox"
              aria-invalid={!!consentError}
              accessibilityHint={consentError}
              accessibilityState={{ checked: accepted, disabled: saving }}
              disabled={saving}
              style={styles.consent}
              onPress={() => {
                setAccepted(!accepted);
                setSaved(false);
                setErrors((current) => current.filter((key) => key !== 'acceptAgreement'));
              }}
            >
              <Text aria-hidden style={styles.checkbox}>
                {accepted ? '✓' : ''}
              </Text>
              <Text style={{ color: colors.text, flex: 1 }}>
                {fill(s.agreement, { version: data.agreementVersion })}
              </Text>
            </Pressable>
          </FieldGroup>
          {error ? <ErrorText>{error}</ErrorText> : null}
          {saved && (
            <Text style={{ color: colors.text }} accessibilityLiveRegion="polite" role="status">
              {seller.status === 'verified' ? s.saved : s.sentForReview}
            </Text>
          )}
          {stale || !hasWriteMetadata(seller) ? (
            <>
              <ErrorText>{s.reload}</ErrorText>
              <Button label={t.retry} onPress={reload} />
            </>
          ) : (
            <Button
              label={needsReview ? s.submitForReview : s.submit}
              onPress={submit}
              busy={saving}
              disabled={saved}
            />
          )}
        </>
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  group: { gap: 12, paddingTop: 10 },
  heading: { fontSize: 18, fontWeight: '700', color: colors.ink },
  label: { fontSize: 15, fontWeight: '600', color: colors.ink },
  input: {
    padding: 10,
    fontSize: 16,
    color: colors.ink,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 10,
  },
  consent: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  checkbox: {
    borderWidth: 1,
    borderRadius: 4,
    borderColor: colors.accent,
    minWidth: 22,
    minHeight: 22,
    textAlign: 'center',
    color: colors.ink,
  },
}));
