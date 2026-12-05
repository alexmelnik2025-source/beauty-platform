import { useEffect } from 'react';
import { BackHandler, ScrollView } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import type { Dictionary } from '../i18n';
import { Button, Heading } from '../ui';
import type { WaitlistEntry } from '../waitlist';
import { MyShopScreen } from './MyShopScreen';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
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
  const salonKey = JSON.stringify([
    props.salon.orgId,
    props.salon.locationId,
    salonSelectionKey(props.salon),
  ]);
  useEffect(() => {
    if (page === 'stock') return; // MyShopScreen handles its own hardware back action.
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, page]);
  if (page === 'orders') return <ShopOrdersScreen key={salonKey} {...props} />;
  if (page === 'shopSettings') return <ShopSettingsScreen key={salonKey} {...props} />;
  // The legacy DayScreen destination opens the same catalogue as the shop tab.
  if (page === 'stock') return <MyShopScreen key={salonKey} {...props} />;
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <Button label={t.shop.back} kind="link" onPress={onBack} />
      <Heading>{t.waitlist.title}</Heading>
      <WaitlistSection {...props} />
    </ScrollView>
  );
}
