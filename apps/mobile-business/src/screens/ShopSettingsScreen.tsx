import { useEffect, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import type { BusinessApi, Location } from '../api';
import { canSeeBase } from '../baseStatus';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import type { Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading } from '../ui';
import { BaseStatusCard } from './BaseStatusCard';
import type { SalonChoice } from './SalonsScreen';

export function ShopSettingsScreen({
  api,
  salon,
  t,
  canEdit,
  onBack,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  canEdit: boolean;
  onBack: () => void;
}) {
  const m = t.businessMenu;
  const [location, setLocation] = useState<Location | null>(null);
  const [days, setDays] = useState('');
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    setError('');
    api.location(salon.orgId, salon.locationId).then(
      (next) => {
        if (current) {
          setLocation(next);
          setDays(String(next.shopReservationDays));
        }
      },
      (cause) => {
        if (current) setError(errorText(cause, t));
      },
    );
    return () => {
      current = false;
    };
  }, [api, salon, t, attempt]);
  async function save() {
    if (!location || !canEdit) return;
    if (!/^\d{1,2}$/.test(days.trim()) || Number(days) < 1 || Number(days) > 90) {
      setFieldError(m.reservationDaysInvalid);
      return;
    }
    setError('');
    setBusy(true);
    try {
      const next = await api.updateLocation(salon.orgId, salon.locationId, location.version, {
        shopReservationDays: Number(days),
      });
      setLocation(next);
      setDays(String(next.shopReservationDays));
      setSaved(true);
    } catch (cause) {
      setError(errorText(cause, t));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <Button kind="link" label={t.shop.back} onPress={onBack} />
      <Heading>{m.shopSettings}</Heading>
      <Card>
        <Text>{m.reservationDays}</Text>
        {location ? (
          canEdit ? (
            <>
              <FormField
                accessibilityLabel={m.reservationDays}
                keyboardType="number-pad"
                value={days}
                editable={!busy}
                error={fieldError}
                onChangeText={(value) => {
                  setDays(value);
                  setFieldError('');
                  setSaved(false);
                  setError('');
                }}
                style={{ padding: 8, borderWidth: 1, borderColor: colors.line }}
              />
              <Button label={t.salon.save} busy={busy} onPress={save} />
              {saved && <Text accessibilityLiveRegion="polite">{t.salon.saved}</Text>}
            </>
          ) : (
            <Text>{location.shopReservationDays}</Text>
          )
        ) : (
          !error && <Text>{t.loading}</Text>
        )}
        {error && (
          <>
            <ErrorText>{error}</ErrorText>
            <Button label={t.day.refresh} onPress={() => retry((n) => n + 1)} />
          </>
        )}
      </Card>
      {canSeeBase(salon.role) && (
        <BaseStatusCard api={api} t={t} salon={salon} onSynced={() => {}} />
      )}
    </ScrollView>
  );
}
