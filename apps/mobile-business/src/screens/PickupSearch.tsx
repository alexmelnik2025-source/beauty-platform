import { type ComponentRef, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Platform, Text, TextInput, useWindowDimensions, View } from 'react-native';
import type { Locale, ShippingOrder } from '../api';
import { DICTIONARIES } from '../i18n';
import { pickupDesk } from '../pickupWords';
import { normalizeCode, findPickup, isPickupCode, scannedPickupCode } from '../pickupCode';
import { Button, ErrorText, colors } from '../ui';
import { formWords } from './productFormWords';

export function PickupSearch({
  locale,
  value,
  change,
  orders,
  disabled,
  close,
  hasMatches,
  canScan,
}: {
  locale: Locale;
  value: string;
  change: (text: string) => void;
  orders: ShippingOrder[] | null;
  disabled: boolean;
  close: string;
  hasMatches: boolean;
  canScan: boolean;
}) {
  const { fontScale } = useWindowDimensions();
  const [largeWebText, setLargeWebText] = useState(false);
  const large = fontScale >= 1.5 || largeWebText;
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const field = input.current as unknown as HTMLInputElement;
    const reveal = () => {
      if (document.activeElement === field) field.scrollIntoView({ block: 'center' });
    };
    window.addEventListener('resize', reveal);
    window.visualViewport?.addEventListener('resize', reveal);
    return () => {
      window.removeEventListener('resize', reveal);
      window.visualViewport?.removeEventListener('resize', reveal);
    };
  }, []);
  const w = pickupDesk[locale];
  const [camera, setCamera] = useState<{
    CameraView: typeof import('expo-camera').CameraView;
    id: number;
  } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [failed, fail] = useState(false);
  // Native callbacks can arrive after the next scanner has opened.
  const scanId = useRef(0);
  const [requesting, setRequesting] = useState(false);
  useLayoutEffect(() => {
    if (!canScan) {
      setCamera(null);
      setRequesting(false);
      fail(false);
    }
    return () => {
      // Ignore pending permissions and native events after access loss or unmount.
      scanId.current++;
    };
  }, [canScan]);
  const problemId = useId();
  const order = orders && findPickup(orders, value);
  const labels = DICTIONARIES[locale].businessMenu.orders;
  const problem = invalid
    ? w.missing
    : order?.status === 'delivered'
      ? labels.handed
      : order?.status === 'cancelled'
        ? labels.cancelled
        : orders && value.trim().length > 0 && !hasMatches
          ? w.missing
          : '';

  async function scan() {
    const id = ++scanId.current;
    setRequesting(true);
    setInvalid(false);
    fail(false);
    try {
      const module = await import('expo-camera');
      if (id !== scanId.current) return;
      const permission = await module.Camera.requestCameraPermissionsAsync();
      if (id !== scanId.current) return;
      if (!permission?.granted) return fail(true);
      setCamera({ CameraView: module.CameraView, id });
    } catch {
      if (id === scanId.current) fail(true);
    } finally {
      if (id === scanId.current) setRequesting(false);
    }
  }
  return (
    <View style={{ gap: 6 }}>
      {large && <Text style={{ fontSize: 14, color: colors.ink }}>{labels.search}</Text>}
      <View
        style={{
          flexDirection: 'row',
          gap: 4,
          alignItems: 'center',
          flexWrap: 'wrap',
          backgroundColor: colors.card,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: problem ? colors.danger : colors.line,
        }}
      >
        <TextInput
          autoCapitalize="words"
          autoCorrect={false}
          accessibilityLabel={labels.search}
          placeholder={large ? undefined : labels.search}
          onLayout={
            Platform.OS === 'web'
              ? (event) => {
                  // Browser text zoom changes the input height without changing fontScale.
                  setLargeWebText(event.nativeEvent.layout.height > 46);
                }
              : undefined
          }
          ref={input}
          editable={!disabled && !requesting && !camera}
          value={value}
          accessibilityHint={problem || undefined}
          aria-invalid={!!problem}
          aria-describedby={problem ? problemId : undefined}
          onChangeText={(text) => {
            change(isPickupCode(text) ? normalizeCode(text) : text);
            setInvalid(false);
            fail(false);
          }}
          style={{
            minHeight: 46,
            flexGrow: 1,
            flexBasis: large ? '100%' : 158,
            minWidth: 0,
            maxWidth: '100%',
            borderWidth: 0,
            borderRadius: 12,
            padding: 10,
            fontSize: 14,
            color: colors.ink,
          }}
        />
        {(canScan || value.length > 0) && (
          <Button
            disabled={disabled || requesting}
            kind="link"
            compact
            label={value || camera ? close : formWords[locale].scan}
            onPress={() => {
              if (value || camera) {
                scanId.current++;
                setInvalid(false);
                change('');
                setCamera(null);
              } else return scan();
            }}
          />
        )}
      </View>
      {camera && (
        <camera.CameraView
          style={{ height: 210 }}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onMountError={() => {
            if (camera.id !== scanId.current) return;
            scanId.current++;
            setCamera(null);
            fail(true);
          }}
          onBarcodeScanned={({ data }) => {
            if (disabled || camera.id !== scanId.current) return;
            scanId.current++;
            setCamera(null);
            const ticket = scannedPickupCode(data);
            if (ticket) change(ticket);
            else setInvalid(true);
          }}
        />
      )}
      {!!problem && <ErrorText nativeID={problemId}>! {problem}</ErrorText>}
      {failed && <ErrorText>{formWords[locale].camera}</ErrorText>}
    </View>
  );
}
