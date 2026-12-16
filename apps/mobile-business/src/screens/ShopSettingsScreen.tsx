import { FormScrollView as ScrollView } from '../FormScrollView';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Location } from '../api';
import { reservationDaysValue } from '../businessMenu';
import { canSeeBase } from '../baseStatus';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import type { Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading } from '../ui';
import { ShippingSettingsCard } from './ShippingSettingsCard';
import { BaseStatusCard } from './BaseStatusCard';
import type { SalonChoice } from './SalonsScreen';

export function ShopSettingsScreen({
  api,
  salon,
  t,
  canEdit,
  onBack,
  header,
  onSynced,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  canEdit: boolean;
  onBack: () => void;
  header?: ReactNode;
  onSynced?: () => void;
}) {
  const m = t.businessMenu;
  const [location, setLocation] = useState<Location | null>(null);
  const [days, setDays] = useState('');
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = useRef(false);
  const submitting = useRef(false);
  const [loading, setLoading] = useState(true);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    api.location(salon.orgId, salon.locationId).then(
      (next) => {
        if (current) {
          setLoading(false);
          setLocation(next);
          if (!dirty.current) setDays(String(next.shopReservationDays));
        }
      },
      (cause) => {
        if (current) {
          setLoading(false);
          setError(errorText(cause, t));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [api, salon.orgId, salon.locationId, t, attempt]);
  const value = reservationDaysValue(days);
  const unchanged = value === location?.shopReservationDays;

  async function save() {
    if (!location || !canEdit || loading || error || unchanged || submitting.current) return;
    if (value === null) {
      setFieldError(m.reservationDaysInvalid);
      return;
    }
    setError('');
    setFieldError('');
    setSaved(false);
    submitting.current = true;
    setBusy(true);
    try {
      const next = await api.updateLocation(salon.orgId, salon.locationId, location.version, {
        shopReservationDays: value,
      });
      setLocation(next);
      setDays(String(next.shopReservationDays));
      dirty.current = false;
      setSaved(true);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setError(errorText(cause, t));
      } else {
        setFieldError(errorText(cause, t));
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      {header ?? <Button kind="link" label={t.shop.back} onPress={onBack} />}
      <Heading>{m.shopSettings}</Heading>
      <Card>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <Text style={{ flexShrink: 1, fontSize: 16, fontWeight: '700', color: colors.ink }}>
            {m.reservationDays}
          </Text>
          {location &&
            (canEdit ? (
              <FormField
                accessibilityLabel={m.reservationDays}
                containerStyle={error || fieldError ? { width: '100%' } : { width: 68 }}
                keyboardType="number-pad"
                value={days}
                editable={!busy}
                error={error || fieldError}
                onChangeText={(value) => {
                  dirty.current = reservationDaysValue(value) !== location.shopReservationDays;
                  setDays(value);
                  setFieldError('');
                  setSaved(false);
                }}
                style={{
                  padding: 12,
                  minHeight: 44,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: colors.line,
                }}
              />
            ) : (
              <Text>{location.shopReservationDays}</Text>
            ))}
        </View>
        {location && canEdit && (
          <>
            <Button
              label={t.salon.save}
              busy={busy}
              disabled={loading || !!error || unchanged}
              onPress={save}
            />
            {saved && (
              <Text role="status" accessibilityLiveRegion="polite">
                {t.salon.saved}
              </Text>
            )}
          </>
        )}
        {!location && !error && (
          <Text role="status" accessibilityLiveRegion="polite">
            {t.loading}
          </Text>
        )}
        {error && (
          <>
            {(!location || !canEdit) && <ErrorText>{error}</ErrorText>}
            <Button label={t.day.refresh} onPress={() => retry((n) => n + 1)} />
          </>
        )}
      </Card>
      {location && (
        <ShippingSettingsCard
          api={api}
          salon={salon}
          t={t}
          location={location}
          canEdit={canEdit && !loading && !error}
          onSaved={setLocation}
          onRefresh={() => retry((n) => n + 1)}
        />
      )}
      {canSeeBase(salon.role) && (
        <BaseStatusCard api={api} t={t} salon={salon} onSynced={onSynced ?? (() => {})} />
      )}
    </ScrollView>
  );
}
