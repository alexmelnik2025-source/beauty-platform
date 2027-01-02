import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ApiError, type ClientApi, type Locale, type ShippingOrder } from '../api';
import { buyAgain, type BoughtAgain } from '../buyAgain';
import { useSalonMarket } from '../clientMarket';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { ErrorText } from '../ui';
import { SoftButton } from './booking/SoftButton';
import { buyAgainWords } from './buyAgainWords';

/** "Buy again" under a finished order: what is still sold goes to the basket at today's price. */
export function BuyAgain(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  order: ShippingOrder;
  onBought: (again: BoughtAgain) => void;
  onSessionEnded: () => void;
  /** Not inside a card: with a border. */
  outline?: boolean;
}) {
  const { api, t, locale, order } = props;
  const words = buyAgainWords[locale];
  const { country } = useSalonMarket(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const working = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function press() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      const again = await buyAgain(api, order, country);
      if (!mounted.current) return;
      if (again.rows.length) props.onBought(again);
      else setMessage(fill(words.gone, { names: again.gone.join(', ') }));
    } catch (e) {
      if (!mounted.current) return;
      if (e instanceof ApiError && e.status === 401) props.onSessionEnded();
      else setMessage(errorText(e, t));
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <View style={{ gap: 6 }}>
      <SoftButton
        outline={props.outline}
        label={words.again}
        a11yLabel={`${words.again}: ${order.items.map((item) => item.name).join(', ')}`}
        busy={busy}
        onPress={() => void press()}
      />
      {message ? <ErrorText>{message}</ErrorText> : null}
    </View>
  );
}
