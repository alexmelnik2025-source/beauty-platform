import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, ScrollView } from 'react-native';
import type { BusinessApi, Locale, ProductList } from '../api';
import type { Dictionary } from '../i18n';
import { errorText } from '../errors';
import { Button, ErrorText, Heading } from '../ui';
import type { WaitlistEntry } from '../waitlist';
import { ProductListSection } from './ProductListSection';
import type { SalonChoice } from './SalonsScreen';
import { ShopOrdersScreen } from './ShopOrdersScreen';
import { ShopSettingsScreen } from './ShopSettingsScreen';
import { WaitlistSection } from './WaitlistSection';

export type DetailPage = 'stock' | 'orders' | 'shopSettings' | 'waitlist';

export function MenuDetail(props: {
  page: DetailPage;
  api: BusinessApi;
  locale: Locale;
  t: Dictionary;
  salon: SalonChoice;
  canEdit: boolean;
  onBack: () => void;
  date: string;
  today: string;
  timeZone: string;
  reload: number;
  onBook: (entry: WaitlistEntry) => void;
}) {
  const { page, onBack, t } = props;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);
  if (page === 'orders') return <ShopOrdersScreen {...props} />;
  if (page === 'shopSettings')
    return (
      <ShopSettingsScreen
        key={JSON.stringify([props.salon.orgId, props.salon.locationId])}
        {...props}
      />
    );
  if (page === 'stock') return <StockScreen {...props} />;
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <Button label={t.shop.back} kind="link" onPress={onBack} />
      <Heading>{t.waitlist.title}</Heading>
      <WaitlistSection {...props} />
    </ScrollView>
  );
}

function StockScreen(props: {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  locale: Locale;
  onBack: () => void;
}) {
  const { api, salon, t, onBack } = props;
  const [inventory, setInventory] = useState<ProductList | null>(null);
  const [error, setError] = useState('');
  const revision = useRef(0);
  const load = useCallback(async () => {
    const request = ++revision.current;
    setError('');
    try {
      const result = await api.products(salon.orgId, salon.locationId);
      if (request === revision.current) setInventory(result);
    } catch (cause) {
      if (request === revision.current) setError(errorText(cause, t));
    }
  }, [api, salon, t]);

  useEffect(() => {
    void load();
    return () => {
      revision.current++;
    };
  }, [load]);

  return (
    <ProductListSection
      {...props}
      catalogCards={{}}
      inventory={inventory}
      loadFailed={Boolean(error)}
      onProductsChanged={(products) => {
        revision.current++;
        setInventory((current) => current && { ...current, products });
      }}
      onReload={load}
      header={
        <>
          <Button label={t.shop.back} kind="link" onPress={onBack} />
          <Heading>{t.navigation.inventory}</Heading>
          {error && (
            <>
              <ErrorText>{error}</ErrorText>
              <Button label={t.day.refresh} onPress={load} />
            </>
          )}
        </>
      }
    />
  );
}
