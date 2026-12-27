import { useState } from 'react';
import { Text, View } from 'react-native';
import type { ClientVoucher, Locale } from '../../api';
import { shareSalon } from '../../share';
import { Button, colors } from '../../ui';
import { spacedCode, voucherShare } from '../../voucherBuy';
import { shareTools } from '../shareTools';
import { buyWords } from './buyWords';

/** "Send the card" with the phone's share sheet, and "Copy the code". */
export function ShareVoucher({ voucher, locale }: { voucher: ClientVoucher; locale: Locale }) {
  const words = buyWords[locale];
  const [info, setInfo] = useState('');
  async function send() {
    setInfo('');
    const result = await shareSalon(voucherShare(voucher, locale), shareTools(), 'message');
    if (result === 'copied') setInfo(words.copied);
    else if (result === 'failed') setInfo(words.shareFailed);
  }
  async function copy() {
    try {
      const tool = shareTools().copy;
      if (!tool) throw new Error('No clipboard');
      await tool(spacedCode(voucher.code));
      setInfo(words.copied);
    } catch {
      // The code is on the card and can be selected there.
      setInfo('');
    }
  }
  return (
    <View style={{ gap: 10 }}>
      {voucher.canGive ? <Button label={words.send} onPress={() => void send()} /> : null}
      <Button kind="secondary" label={words.copy} onPress={() => void copy()} />
      {info ? (
        <Text role="status" style={{ color: colors.muted, fontSize: 14, textAlign: 'center' }}>
          {info}
        </Text>
      ) : null}
    </View>
  );
}
