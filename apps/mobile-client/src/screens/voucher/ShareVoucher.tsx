import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { ClientVoucher, Locale } from '../../api';
import { shareSalon } from '../../share';
import { Button, colors } from '../../ui';
import { spacedCode, voucherShare } from '../../voucherBuy';
import { voucherLookupCode } from '../../voucherCode';
import { shareTools } from '../shareTools';
import { isVoucherAmount, voucherExpiry, voucherText } from './GiftCard';
import { buyWords } from './buyWords';

type Props = { voucher: ClientVoucher; locale: Locale };

export function ShareVoucher(props: Props) {
  const code = props.voucher?.code;
  if (typeof code !== 'string' || !voucherLookupCode(code)) return null;
  return <VoucherActions key={`${props.voucher.id}:${code}`} {...props} />;
}

function VoucherActions({ voucher, locale }: Props) {
  const words = buyWords[locale];
  const [info, setInfo] = useState<'copied' | 'copyFailed' | 'shareFailed'>();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);

  async function run(action: 'send' | 'copy') {
    // Sending can also write to the clipboard when sharing is unavailable.
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setInfo(undefined);
    try {
      const tools = shareTools();
      if (action === 'send') {
        const { gift } = voucher;
        const content = voucherShare(
          {
            ...voucher,
            salonName: voucherText(voucher.salonName) || '—',
            validUntil: voucherExpiry(voucher.validUntil),
            gift: gift
              ? {
                  to: voucherText(gift.to) || '—',
                  from: voucherText(gift.from) || null,
                  message: voucherText(gift.message) || null,
                }
              : null,
          },
          locale,
        );
        const result = await shareSalon(content, tools, 'message');
        if (result === 'copied') setInfo('copied');
        else if (result === 'failed') setInfo('shareFailed');
      } else if (tools.copy) {
        await tools.copy(spacedCode(voucher.code));
        setInfo('copied');
      } else {
        setInfo('copyFailed');
      }
    } catch {
      setInfo(action === 'copy' ? 'copyFailed' : 'shareFailed');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 10 }}>
      {voucher.canGive === true && isVoucherAmount(voucher.amountGrosze) ? (
        <Button label={words.send} disabled={busy} onPress={() => void run('send')} />
      ) : null}
      <Button
        kind="secondary"
        label={words.copy}
        disabled={busy}
        onPress={() => void run('copy')}
      />
      {info ? (
        <Text
          role={info === 'copied' ? 'status' : 'alert'}
          accessibilityLiveRegion="polite"
          style={{ color: colors.muted, fontSize: 14, textAlign: 'center' }}
        >
          {words[info]}
        </Text>
      ) : null}
    </View>
  );
}
