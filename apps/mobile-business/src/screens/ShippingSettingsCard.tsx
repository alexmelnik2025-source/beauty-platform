import { money } from '../loyalty';
import { currencySign } from '../money';
import { simpleShopWords } from './simpleShopWords';
import { locationCache } from '../salonReadCache';
import { useScreenLifetime } from './HistoryScreen';
import { matchesSettings, useInlineError } from './SalonDraft';
import { OfflineError } from '../network';
import { useContext, useRef, useState } from 'react';
import { Platform, Switch, Text, View, useWindowDimensions } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type Location } from '../api';
import { errorText } from '../errors';
import { FieldError, FormField } from '../formFields';
import type { Dictionary } from '../i18n';
import { shippingAmount, shippingAmountErrors } from '../shipping';
import { BusinessNetworkContext, Button, colors, Pressable, switchTouchTarget } from '../ui';
import type { SalonChoice } from './SalonsScreen';

export function shippingSaveErrors(cause: unknown, enabled: boolean, t: Dictionary) {
  const fields: Record<string, string> = {};
  if (enabled && cause instanceof ApiError && cause.status === 400) {
    for (const { path } of cause.details) {
      if (path === 'shippingPriceGrosze' || path === 'freeShippingFromGrosze')
        fields[path] = t.shipping.invalidAmount;
      if (path === 'shippingNote') fields[path] = t.error.generic;
    }
  }
  return Object.keys(fields).length ? fields : { form: errorText(cause, t) || t.error.network };
}

// A failed request keeps the draft for an explicit retry. The switch reflects the server.
export function shippingSwitchState(confirmed: boolean, draft: boolean | null, failed: boolean) {
  const enabled = draft ?? confirmed;
  return {
    enabled,
    checked: failed ? confirmed : enabled,
    retryToggle: failed && enabled !== confirmed,
  };
}

function hasVersion(location: Location) {
  return Number.isSafeInteger(location?.version) && location.version > 0;
}

function amountText(amount: number | null | undefined, saved?: string) {
  if (amount == null) return '';
  if (saved !== undefined && shippingAmount(saved) === amount) return saved;
  return money(amount);
}

export function ShippingSettingsCard({
  locale,
  api,
  salon,
  location,
  canEdit,
  onSaved,
  onRefresh,
  validateLocation,
  initiallyOpen = false,
  t,
}: {
  locale: Locale;
  api: BusinessApi;
  salon: SalonChoice;
  location: Location;
  canEdit: boolean;
  onSaved: (location: Location) => void;
  onRefresh: () => void;
  validateLocation?: (value: Location) => boolean;
  initiallyOpen?: boolean;
  t: Dictionary;
}) {
  const s = t.shipping;
  const { fontScale } = useWindowDimensions();
  const words = simpleShopWords[locale];
  const inlineError = useInlineError(useContext(BusinessNetworkContext), t.error.network);
  const [draft, setDraft] = useState<boolean | null>(null);
  const [expanded, setExpanded] = useState(initiallyOpen);
  // Keep only local edits so a version refresh updates the other fields before retry.
  const [priceDraft, setPrice] = useState<string>();
  const [thresholdDraft, setThreshold] = useState<string>();
  const [noteDraft, setNote] = useState<string>();
  const [savedAmounts, setSavedAmounts] = useState<{ price: string; threshold: string }>();
  const price = priceDraft ?? amountText(location.shippingPriceGrosze ?? 0, savedAmounts?.price);
  const threshold =
    thresholdDraft ?? amountText(location.freeShippingFromGrosze, savedAmounts?.threshold);
  const note = noteDraft ?? location.shippingNote ?? '';
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const lifetime = useScreenLifetime(salon);
  const uncertain = useRef(false);
  const editable = canEdit && !busy;
  const hasErrors = Object.values(errors).some(Boolean);
  const confirmed = location.shopFulfillment?.includes('shipping') ?? false;
  const { enabled, checked, retryToggle } = shippingSwitchState(
    confirmed,
    draft,
    errors.form !== undefined,
  );
  const toggleError = retryToggle ? inlineError(errors.form ?? '') || t.offline.title : '';
  const changed = enabled !== confirmed;
  const showDetails = expanded;
  const unsaved =
    priceDraft !== undefined || thresholdDraft !== undefined || noteDraft !== undefined;
  function edit(field?: string) {
    setErrors((previous) => (field ? { ...previous, [field]: undefined, form: undefined } : {}));
    setSaved(false);
  }
  async function save() {
    if (!editable || lock.current) return;
    edit();
    const cost = shippingAmount(price);
    const free = shippingAmount(threshold);
    if (enabled) {
      const invalid = shippingAmountErrors(price, threshold, s.invalidAmount);
      if (invalid.shippingPriceGrosze || invalid.freeShippingFromGrosze) {
        setExpanded(true);
        setErrors(invalid);
        return;
      }
    }
    const signal = lifetime.current!.signal;
    lock.current = true;
    setBusy(true);
    try {
      const shopFulfillment: NonNullable<Location['shopFulfillment']> = enabled
        ? ['pickup_at_salon', 'shipping']
        : ['pickup_at_salon'];
      const changes = {
        shopFulfillment,
        ...(enabled &&
          cost !== null && {
            shippingPriceGrosze: cost,
            freeShippingFromGrosze: free,
            shippingNote: note.trim() || null,
          }),
      };
      let base = location;
      let confirmed = false;
      if (uncertain.current) {
        base = await api.location(salon.orgId, salon.locationId, signal);
        if (signal.aborted) return;
        if (
          !hasVersion(base) ||
          validateLocation?.(base) === false ||
          !Array.isArray(base.shopFulfillment)
        ) {
          throw new ApiError(200, 'Incomplete location response');
        }
        uncertain.current = false;
        confirmed = matchesSettings(base, changes);
        if (!confirmed && base.version !== location.version) {
          onSaved(base);
          setDraft(enabled);
          setErrors({ form: t.salon.changedMeanwhile });
          return;
        }
      }
      const updated = confirmed
        ? base
        : await api.updateLocation(salon.orgId, salon.locationId, base.version, changes);
      if (signal.aborted) return;
      if (!hasVersion(updated)) throw new ApiError(200, 'Missing location version');
      // A partial PATCH response can omit the fulfillment modes we just saved.
      const next = {
        ...base,
        ...changes,
        ...updated,
        shopFulfillment: updated.shopFulfillment ?? shopFulfillment,
      };
      if (validateLocation?.(next) === false) throw new ApiError(200, 'Invalid shop settings');
      setDraft(null);
      if (enabled) {
        setSavedAmounts({ price, threshold });
        setPrice(undefined);
        setThreshold(undefined);
        setNote(undefined);
      }
      onSaved(next);
      setSaved(true);
    } catch (cause) {
      if (signal.aborted) return;
      setDraft(enabled);
      // A failed verification read cannot resolve an earlier uncertain write.
      uncertain.current ||=
        cause instanceof OfflineError ||
        cause instanceof TypeError ||
        (cause instanceof ApiError && cause.status >= 200 && cause.status < 300);
      setExpanded(true);
      setErrors(shippingSaveErrors(cause, enabled, t));
      if (cause instanceof ApiError && cause.status === 409) onRefresh();
    } finally {
      locationCache.clear(salon);
      lock.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      <Pressable
        style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10 }}
        accessibilityRole="button"
        accessibilityLabel={Platform.OS === 'web' ? s.title : words.courier}
        accessibilityHint={words.courierHint}
        accessibilityState={{ expanded: showDetails }}
        aria-expanded={showDetails}
        // An unsaved change or its error must stay in sight.
        disabled={showDetails && (changed || hasErrors || busy)}
        onPress={() => setExpanded(!showDetails)}
      >
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '600', fontSize: 16, color: colors.ink }}>
            {words.courier}
          </Text>
          <Text style={{ fontSize: 14, color: colors.muted }}>{words.courierHint}</Text>
        </View>
        <Text aria-hidden style={{ fontSize: 20, color: colors.muted }}>
          {showDetails ? '⌄' : '›'}
        </Text>
      </Pressable>
      {showDetails && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <View
            style={{
              flexGrow: 1,
              flexBasis: fontScale >= 1.5 ? '100%' : 0,
              minWidth: 'auto',
              maxWidth: '100%',
            }}
          >
            <Text style={{ fontSize: 16, color: colors.ink }}>{s.enable}</Text>
          </View>
          <Switch
            trackColor={{ true: colors.accent, false: colors.line }}
            ios_backgroundColor={colors.line}
            thumbColor={checked ? colors.onAccent : colors.knob}
            style={switchTouchTarget}
            accessibilityLabel={toggleError ? s.enable + '. ' + toggleError : s.enable}
            value={checked}
            disabled={!editable}
            onValueChange={(value) => {
              edit();
              setDraft(value);
              setExpanded(true);
            }}
          />
        </View>
      )}
      {showDetails &&
        retryToggle &&
        (errors.form ? (
          <FieldError message={inlineError(errors.form ?? '')} />
        ) : (
          <Text style={{ color: colors.danger }}>{t.retry}</Text>
        ))}
      {showDetails && (enabled || changed) && (
        <>
          {(
            [
              [
                'shippingPriceGrosze',
                s.price + ' (' + currencySign(salon.currency) + ')',
                price,
                setPrice,
              ],
              [
                'freeShippingFromGrosze',
                s.threshold + ' (' + currencySign(salon.currency) + ')',
                threshold,
                setThreshold,
              ],
              ['shippingNote', s.note, note, setNote],
            ] as const
          ).map(([field, label, value, change]) => (
            <ShippingField
              key={field}
              label={label}
              value={value}
              note={field === 'shippingNote'}
              editable={editable && enabled}
              error={errors[field]}
              onChange={(next) => {
                edit(field);
                change(next);
              }}
            />
          ))}
          <Text style={{ color: colors.muted }}>{s.returns}</Text>
        </>
      )}
      {showDetails && !retryToggle && <FieldError message={inlineError(errors.form ?? '')} />}
      {(showDetails || unsaved) && canEdit && (enabled || changed) && (
        <Button
          label={retryToggle ? s.save + ' · ' + (enabled ? t.visit.yes : t.visit.no) : s.save}
          busy={busy}
          onPress={save}
        />
      )}
      {showDetails && saved && (
        <Text style={{ color: colors.text }} role="status" accessibilityLiveRegion="polite">
          {t.salon.saved}
        </Text>
      )}
    </>
  );
}

function ShippingField({
  label,
  value,
  onChange,
  note,
  editable,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  note: boolean;
  editable: boolean;
  error?: string;
}) {
  return (
    <>
      <Text style={{ color: colors.text }}>{label}</Text>
      <FormField
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        editable={editable}
        keyboardType={note ? 'default' : 'decimal-pad'}
        multiline={note}
        maxLength={note ? 250 : undefined}
        style={{
          padding: 12,
          minHeight: 44,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.line,
        }}
        error={error}
      />
    </>
  );
}
