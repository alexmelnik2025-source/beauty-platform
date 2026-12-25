import { useTabPage } from '../tabPage';
import { useEffect } from 'react';
import { BackHandler, ScrollView } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import type { Dictionary } from '../i18n';
import { Button } from '../ui';
import type { WaitlistEntry } from '../waitlist';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { ShopOrdersScreen } from './ShopOrdersScreen';
import { WaitlistSection } from './WaitlistSection';

export type DetailPage = 'orders' | 'waitlist';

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
  reload: number;
  onBook: (entry: WaitlistEntry) => void;
}) {
  const { page, onBack, t } = props;
  const active = useTabPage();
  const salonKey = JSON.stringify([
    props.salon.orgId,
    props.salon.locationId,
    salonSelectionKey(props.salon),
  ]);
  useEffect(() => {
    if (!active) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [active, onBack]);
  if (!active) return null;
  if (page === 'orders') return <ShopOrdersScreen key={salonKey} {...props} />;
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
