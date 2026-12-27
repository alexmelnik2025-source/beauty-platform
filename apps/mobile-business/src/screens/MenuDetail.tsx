import { useTabPage } from '../tabPage';
import { useEffect } from 'react';
import { BackHandler, ScrollView } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import type { Dictionary } from '../i18n';
import { Button } from '../ui';
import type { WaitlistEntry } from '../waitlist';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { ShopOrdersScreen } from './ShopOrdersScreen';
import { StaffShopScreen } from './StaffShopScreen';
import { WaitlistSection } from './WaitlistSection';

export type DetailPage = 'orders' | 'waitlist' | 'shop';

export function MenuDetail(props: {
  page: DetailPage;
  api: BusinessApi;
  locale: Locale;
  t: Dictionary;
  salon: SalonChoice;
  onBack: () => void;
  date: string;
  today: string;
  timeZone: string;
  mayFindClients: boolean;
  reload: number;
  onBook: (entry: WaitlistEntry) => void;
}) {
  const { page, onBack, t } = props;
  const active = useTabPage();
  const shop = page === 'shop';
  const salonKey = JSON.stringify([
    props.salon.orgId,
    props.salon.locationId,
    salonSelectionKey(props.salon),
  ]);
  useEffect(() => {
    // The shop has steps of its own to go back through.
    if (!active || shop) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [active, onBack, shop]);
  if (!active) return null;
  if (page === 'orders') return <ShopOrdersScreen key={salonKey} {...props} />;
  if (page === 'shop') return <StaffShopScreen key={salonKey} {...props} />;
  return (
    <ScrollView
      style={{ minWidth: 0, maxWidth: '100%' }}
      contentContainerStyle={{ width: '100%', padding: 16, gap: 12 }}
    >
      <Button label={t.shop.back} kind="link" onPress={onBack} />
      <WaitlistSection {...props} standalone />
    </ScrollView>
  );
}
