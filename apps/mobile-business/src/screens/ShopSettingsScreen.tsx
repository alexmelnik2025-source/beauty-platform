import { ShopPolicyRows } from './ShopPolicyRows';
import { shopPolicyWords } from './shopPolicyWords';
import { simpleShopWords } from './simpleShopWords';
import { withNetworkTimeout } from './HistoryScreen';
import { screenRead } from '../network';
import { FormScrollView as ScrollView } from '../FormScrollView';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { BusinessApi, Location, Locale } from '../api';
import { baseStockWords } from '../../../shared/baseStockWords';
import { inUsa } from '../american';
import { canSeeBase } from '../baseStatus';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { ShopBack } from './ShopBack';
import { SellerProfileCard } from './SellerProfileCard';
import { ShippingSettingsCard } from './ShippingSettingsCard';
import { importWords } from './importWords';
import type { SalonChoice } from './SalonsScreen';

const ProductImportScreen = lazy(() => import('./ProductImportScreen'));
const BaseScreen = lazy(() => import('./BaseScreen'));

function inRange(value: number, min: number, max: number) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

function validShopLocation(location: Location, salon: SalonChoice) {
  if (!location || typeof location !== 'object' || Array.isArray(location)) return false;
  const { id, organizationId, shopFulfillment, shopPaused } = location;
  const {
    shopReservationDays,
    shopLowStockAt,
    shippingPriceGrosze,
    freeShippingFromGrosze,
    shippingNote,
  } = location;
  // Metadata alone can be displayed read-only, but must never enable edits.
  return (
    Object.keys(location).length > 0 &&
    (!Number.isSafeInteger(location.version) ||
      location.version <= 0 ||
      [
        shopFulfillment,
        shopPaused,
        shopReservationDays,
        shopLowStockAt,
        shippingPriceGrosze,
        freeShippingFromGrosze,
        shippingNote,
      ].some((value) => value !== undefined)) &&
    (id === undefined || id === salon.locationId) &&
    (organizationId === undefined || organizationId === salon.orgId) &&
    (shopReservationDays === undefined || inRange(shopReservationDays, 1, 90)) &&
    (shopLowStockAt == null || inRange(shopLowStockAt, 0, 100_000)) &&
    (shippingPriceGrosze === undefined || inRange(shippingPriceGrosze, 0, 10_000_000)) &&
    (freeShippingFromGrosze == null || inRange(freeShippingFromGrosze, 0, 10_000_000)) &&
    (shippingNote == null || typeof shippingNote === 'string') &&
    (shopPaused === undefined || typeof shopPaused === 'boolean') &&
    (shopFulfillment === undefined ||
      (Array.isArray(shopFulfillment) &&
        shopFulfillment.every((method) => method === 'pickup_at_salon' || method === 'shipping')))
  );
}

function Divider() {
  return <View style={{ height: 1, backgroundColor: colors.line }} />;
}

function SettingsRow({
  title,
  hint,
  onPress,
}: {
  title: string;
  hint: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={hint}
      onPress={onPress}
      style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10 }}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '600', fontSize: 16, color: colors.ink }}>{title}</Text>
        <Text style={{ fontSize: 14, color: colors.muted }}>{hint}</Text>
      </View>
      <Text aria-hidden style={{ fontSize: 20, color: colors.muted }}>
        ›
      </Text>
    </Pressable>
  );
}

export function ShopSettingsScreen({
  locale,
  api,
  salon,
  t,
  canEdit,
  onBack,
  onStock,
  onSynced,
  openImport = false,
}: {
  locale: Locale;
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  canEdit: boolean;
  onBack: () => void;
  /** Only the shop itself has the products that the stock tools work with. */
  onStock?: () => void;
  openImport?: boolean;
  onSynced?: () => void;
}) {
  const [importing, setImporting] = useState(openImport);
  const [base, setBase] = useState(false);
  // Base works with Polish marketplaces; a connected salon in the USA sees it under the import.
  const showBase = canSeeBase(salon.role) && !inUsa();
  const w = importWords[locale];
  const words = simpleShopWords[locale];
  const m = t.businessMenu;
  const key = JSON.stringify([salon.orgId, salon.locationId]);
  const [loaded, setLoaded] = useState<{ key: string; location: Location } | null>(null);
  const location = loaded?.key === key ? loaded.location : null;
  const closed = location?.clientShop === false;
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
          if (!validShopLocation(next, salon)) {
            setError(t.error.generic);
            return;
          }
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
    canEdit:
      canEdit &&
      !loading &&
      error === null &&
      Number.isSafeInteger(location.version) &&
      location.version > 0,
    onSaved: (saved: Location) => {
      if (!validShopLocation(saved, salon)) {
        setError(t.error.generic);
        return;
      }
      setLoaded({ key, location: saved });
      if (saved.shopLowStockAt !== location.shopLowStockAt) onSynced?.();
    },
    onRefresh: () => retry((n) => n + 1),
  };
  const content = (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      <ShopBack
        label={onStock ? '‹ ' + t.shop.title : t.shop.back}
        a11yLabel={t.shop.back}
        onPress={onBack}
      />
      <Heading>{m.shopSettings}</Heading>
      {(canSeeBase(salon.role) || onStock) && (
        <Card>
          {canSeeBase(salon.role) && (
            <SettingsRow title={w.entry} hint={w.hint} onPress={() => setImporting(true)} />
          )}
          {showBase && (
            <>
              <Divider />
              <SettingsRow
                title={t.shop.base.title}
                hint={baseStockWords[locale].who}
                onPress={() => setBase(true)}
              />
            </>
          )}
          {canSeeBase(salon.role) && onStock && <Divider />}
          {onStock && <SettingsRow title={words.stock} hint={words.stockHint} onPress={onStock} />}
        </Card>
      )}
      {!location && loading && (
        <Text style={{ color: colors.text }} role="status" accessibilityLiveRegion="polite">
          {t.loading}
        </Text>
      )}
      {!!error && (
        <>
          <ErrorText>{error}</ErrorText>
          <Button label={t.retry} onPress={() => retry((n) => n + 1)} />
        </>
      )}
      {location?.shopPaused && !closed && (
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
      {settings && (
        <Card key={key}>
          {closed ? (
            <Text style={{ fontSize: 14, color: colors.muted }}>{t.salonCountry.shopClosed}</Text>
          ) : (
            <ShippingSettingsCard
              {...settings}
              validateLocation={(value) => validShopLocation(value, salon)}
            />
          )}
          <ShopPolicyRows {...settings} closed={closed} />
        </Card>
      )}
      {salon.role === 'owner' && !closed && (
        <Card>
          <SellerProfileCard subtitle={words.company} key={key} api={api} salon={salon} t={t} />
        </Card>
      )}
    </ScrollView>
  );
  return (
    <>
      {content}
      {base && showBase && (
        <Suspense
          fallback={
            <Text style={{ color: colors.text }} role="status">
              {t.loading}
            </Text>
          }
        >
          <BaseScreen
            key={key}
            api={api}
            salon={salon}
            t={t}
            locale={locale}
            timeZone={location?.timezone}
            onClose={() => setBase(false)}
            onSynced={onSynced}
          />
        </Suspense>
      )}
      {importing && canSeeBase(salon.role) && (
        <Suspense
          fallback={
            <Text style={{ color: colors.text }} role="status">
              {t.loading}
            </Text>
          }
        >
          <ProductImportScreen
            key={key}
            api={api}
            salon={salon}
            t={t}
            locale={locale}
            closed={closed}
            onClose={() => setImporting(false)}
            onSynced={onSynced}
          />
        </Suspense>
      )}
    </>
  );
}
