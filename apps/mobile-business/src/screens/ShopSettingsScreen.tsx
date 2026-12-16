import { FormScrollView as ScrollView } from '../FormScrollView';
import { useEffect, useState, type ReactNode } from 'react';
import { Text } from 'react-native';
import type { BusinessApi, Location } from '../api';
import { canSeeBase } from '../baseStatus';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Button, colors, ErrorText, Heading } from '../ui';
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
  const [error, setError] = useState('');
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
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      {header ?? <Button kind="link" label={t.shop.back} onPress={onBack} />}
      <Heading>{m.shopSettings}</Heading>
      {!location && !error && (
        <Text role="status" accessibilityLiveRegion="polite">
          {t.loading}
        </Text>
      )}
      {error && (
        <>
          <ErrorText>{error}</ErrorText>
          <Button label={t.day.refresh} onPress={() => retry((n) => n + 1)} />
        </>
      )}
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
