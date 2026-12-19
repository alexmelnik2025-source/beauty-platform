import { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import type { Locale, ShippingOrder } from '../api';
import { pickupDesk } from '../pickupWords';
import { normalizeCode, matchPickup } from '../pickupCode';
import { Button, ErrorText, colors } from '../ui';
import { formWords } from './productFormWords';

export function PickupSearch({
  locale,
  value,
  change,
  orders,
  disabled,
  close,
}: {
  locale: Locale;
  value: string;
  change: (text: string) => void;
  orders: ShippingOrder[] | null;
  disabled: boolean;
  close: string;
}) {
  const w = pickupDesk[locale];
  const [camera, setCamera] = useState<typeof import('expo-camera') | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [failed, fail] = useState(false);
  const scanned = useRef(false);
  const missing = orders && normalizeCode(value).length >= 8 && !matchPickup(orders, value);
  async function scan() {
    setInvalid(false);
    fail(false);
    try {
      const module = await import('expo-camera');
      if (!(await module.Camera.requestCameraPermissionsAsync()).granted) return fail(true);
      scanned.current = false;
      setCamera(module);
    } catch {
      fail(true);
    }
  }
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <TextInput
          autoCapitalize="characters"
          autoCorrect={false}
          accessibilityLabel={w.code}
          placeholder={w.code}
          editable={!disabled}
          value={value}
          maxLength={12}
          onChangeText={(text) => {
            change(text);
            setInvalid(false);
            fail(false);
          }}
          style={{
            minHeight: 46,
            flexGrow: 1,
            flexBasis: 155,
            borderWidth: 1,
            borderRadius: 12,
            padding: 10,
            borderColor: missing ? colors.danger : colors.line,
            color: colors.ink,
          }}
        />
        <Button
          disabled={disabled}
          kind="secondary"
          label={value || camera ? close : formWords[locale].scan}
          onPress={() => {
            if (value || camera) {
              change('');
              setCamera(null);
            } else void scan();
          }}
        />
      </View>
      {camera && (
        <camera.CameraView
          style={{ height: 210 }}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onMountError={() => {
            setCamera(null);
            fail(true);
          }}
          onBarcodeScanned={({ data }) => {
            if (scanned.current) return;
            scanned.current = true;
            setCamera(null);
            if (/^[0-9a-f]{8}$/i.test(data)) change(data);
            else setInvalid(true);
          }}
        />
      )}
      {(missing || invalid) && <ErrorText>{w.missing}</ErrorText>}
      {failed && <ErrorText>{formWords[locale].camera}</ErrorText>}
    </View>
  );
}
