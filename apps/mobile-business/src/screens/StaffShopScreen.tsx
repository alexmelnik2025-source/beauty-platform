import { useEffect, useState } from 'react';
import { BackHandler } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import { FormScrollView as ScrollView } from '../FormScrollView';
import type { Dictionary } from '../i18n';
import { useTabPage } from '../tabPage';
import { Button, ErrorText, Heading } from '../ui';
import { CounterProductList, saleStyles } from './CounterProductList';
import { BackLink, CounterSaleScreen } from './CounterSaleScreen';
import { counterSaleWords } from './counterSaleWords';
import { LoadingSkeleton } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';
import { useCounterProducts } from './useCounterProducts';

/** The shop of a specialist: what the salon sells and "Sprzedaż". Nothing can be changed here. */
export function StaffShopScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  mayFindClients: boolean;
  onBack: () => void;
}) {
  const { api, t, locale, salon, onBack } = props;
  const [selling, setSelling] = useState(false);
  const active = useTabPage(selling);
  const {
    products,
    error: loadError,
    load,
  } = useCounterProducts(api, t, salon, active && !selling);
  const malformed =
    products !== null &&
    (!Array.isArray(products) ||
      products.some(
        (product) =>
          !product?.id ||
          typeof product.name !== 'string' ||
          !Number.isFinite(product.priceGrosze) ||
          (product.available !== null && !Number.isFinite(product.available)),
      ));
  const error = loadError ?? (malformed ? t.error.generic : null);
  useEffect(() => {
    if (!active || selling) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [active, selling, onBack]);
  if (selling) return <CounterSaleScreen {...props} onBack={() => setSelling(false)} />;
  return (
    <ScrollView contentContainerStyle={saleStyles.screen} keyboardShouldPersistTaps="handled">
      <BackLink label={t.shop.back} onPress={onBack} />
      <Heading>{t.shop.title}</Heading>
      <Button label={counterSaleWords[locale].title} onPress={() => setSelling(true)} />
      {error ? (
        <>
          <ErrorText>{error}</ErrorText>
          <Button
            kind="secondary"
            label={t.retry}
            onPress={async () => {
              await load();
            }}
          />
        </>
      ) : products ? (
        <CounterProductList api={api} t={t} locale={locale} salon={salon} products={products} />
      ) : error === null ? (
        <LoadingSkeleton label={t.loading} />
      ) : null}
    </ScrollView>
  );
}
