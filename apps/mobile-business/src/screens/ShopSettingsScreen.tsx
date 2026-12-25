import { ShopPolicyRows } from './ShopPolicyRows';
import { shopPolicyWords } from './shopPolicyWords';
import { simpleShopWords } from './simpleShopWords';
import { withNetworkTimeout } from './HistoryScreen';
import { screenRead } from '../network';
import { FormScrollView as ScrollView } from '../FormScrollView';
import { useEffect, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { BusinessApi, Location, Locale } from '../api';
import { canSeeBase } from '../baseStatus';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading } from '../ui';
import { SellerProfileCard } from './SellerProfileCard';
import { ShippingSettingsCard } from './ShippingSettingsCard';
import { BaseStatusCard } from './BaseStatusCard';
import type { SalonChoice } from './SalonsScreen';

export function ShopSettingsScreen({
  locale,
  api,
  salon,
  t,
  canEdit,
  onBack,
  header,
  onSynced,
}: {
  locale: Locale;
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  canEdit: boolean;
  onBack: () => void;
  header?: ReactNode;
  onSynced?: () => void;
}) {
  const m = t.businessMenu;
  const key = JSON.stringify([salon.orgId, salon.locationId]);
  const [loaded, setLoaded] = useState<{ key: string; location: Location } | null>(null);
  const location = loaded?.key === key ? loaded.location : null;
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = screenRead(() => retry((n) => n + 1));
    setLoading(true);
    setError(null);
    withNetworkTimeout(
      api.location(salon.orgId, salon.locationId, controller.signal),
      controller.signal,
    ).then(
      (next) => {
        if (!controller.signal.aborted) {
          setLoading(false);
          setLoaded({ key, location: next });
        }
      },
      (cause) => {
        if (!controller.signal.aborted) {
          setLoading(false);
          setError(errorText(cause, t));
        }
      },
    );
    return () => controller.abort();
  }, [api, salon.orgId, salon.locationId, t, attempt, key]);
  const settings = location && {
    locale,
    api,
    salon,
    t,
    location,
    canEdit: canEdit && !loading && error === null,
    onSaved: (saved: Location) => {
      setLoaded({ key, location: saved });
      if (saved.shopLowStockAt !== location.shopLowStockAt) onSynced?.();
    },
    onRefresh: () => retry((n) => n + 1),
  };
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      {header ?? <Button kind="link" label={t.shop.back} onPress={onBack} />}
      {!header && <Heading>{m.shopSettings}</Heading>}
      {!location && loading && (
        <Text role="status" accessibilityLiveRegion="polite">
          {t.loading}
        </Text>
      )}
      {!!error && (
        <>
          <ErrorText>{error}</ErrorText>
          <Button label={t.retry} onPress={() => retry((n) => n + 1)} />
        </>
      )}
      {location?.shopPaused && (
        <View
          role="status"
          accessibilityLiveRegion="polite"
          style={{ backgroundColor: colors.visitWaiting, padding: 14, borderRadius: 14, gap: 4 }}
        >
          <Text style={{ fontWeight: '700', color: colors.ink }}>
            {shopPolicyWords[locale].paused}
          </Text>
          <Text style={{ color: colors.ink }}>{shopPolicyWords[locale].info}</Text>
        </View>
      )}
      {canSeeBase(salon.role) && (
        <BaseStatusCard api={api} t={t} salon={salon} onSynced={onSynced ?? (() => {})} />
      )}
      {settings && (
        <Card key={key}>
          <ShippingSettingsCard {...settings} />
          <ShopPolicyRows {...settings} />
        </Card>
      )}
      {salon.role === 'owner' && (
        <Card>
          <SellerProfileCard
            subtitle={simpleShopWords[locale].company}
            key={key}
            api={api}
            salon={salon}
            t={t}
          />
        </Card>
      )}
    </ScrollView>
  );
}
