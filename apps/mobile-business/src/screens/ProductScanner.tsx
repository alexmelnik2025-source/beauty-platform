import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Text, Vibration, View } from 'react-native';
import { countWords } from '../../../shared/countWords';
import type { BusinessApi, Locale } from '../api';
import { fill, type Dictionary } from '../i18n';
import { createScanGate } from '../scan';
import { Button, colors, ErrorText } from '../ui';
import { validScan } from './productFormModel';
import { formWords } from './productFormWords';
import type { SalonChoice } from './SalonsScreen';

const ScannedProductForm = lazy(() => import('./ScannedProductForm'));

/** What a scan did. `unknown`: no product has this code. */
export type ScanResult = { text: string; problem?: boolean } | 'unknown' | 'close';

/**
 * N74: the camera of the product form that stays open and counts: one scan, one piece, a beep and
 * a short vibration. An unknown code offers "Dodaj produkt" to whoever may add products.
 */
export function ProductScanner({
  t,
  locale,
  disabled,
  height = 190,
  single,
  onScan,
  add,
}: {
  t: Dictionary;
  locale: Locale;
  disabled?: boolean;
  height?: number;
  /** One code is enough: nothing is counted. */
  single?: boolean;
  onScan: (code: string) => ScanResult;
  add?: {
    api: BusinessApi;
    salon: SalonChoice;
    vat?: number | null;
    /** The new product is saved: read the list again. */
    onSaved: () => void;
  };
}) {
  const w = countWords[locale];
  const form = formWords[locale];
  const [camera, setCamera] = useState<typeof import('expo-camera') | null>(null);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [said, setSaid] = useState<{ text: string; problem?: boolean; code?: string } | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const gate = useRef(createScanGate());
  const sound = useRef<ReturnType<typeof import('../scanSound').scanSound> | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      sound.current?.remove();
      sound.current = null;
    };
  }, []);

  async function open() {
    setAsking(true);
    setFailed(false);
    setSaid(null);
    try {
      const module = await import('expo-camera');
      const permission = await module.Camera.requestCameraPermissionsAsync();
      if (!alive.current) return;
      if (!permission?.granted) return setFailed(true);
      gate.current = createScanGate();
      setCamera(module);
    } catch {
      if (alive.current) setFailed(true);
      return;
    } finally {
      if (alive.current) setAsking(false);
    }
    try {
      const { scanSound } = await import('../scanSound');
      if (alive.current) sound.current ??= scanSound();
    } catch {
      // Without the sound the phone still vibrates and the screen still says it.
    }
  }

  function scanned(code: string) {
    if (disabled || adding !== null || !camera || !gate.current(code)) return;
    const result = validScan(code) ? onScan(code) : { text: form.invalidEan, problem: true };
    if (result === 'close') {
      setCamera(null);
      setSaid(null);
    } else if (result === 'unknown') setSaid({ text: fill(w.unknown, { code }), code });
    else setSaid(result);
    const good = result === 'close' || (result !== 'unknown' && !result.problem);
    // Two short pulses are a question, one is a counted piece.
    Vibration.vibrate(good ? 60 : [0, 60, 90, 60]);
    if (good)
      try {
        sound.current?.play();
      } catch {
        // The same as above.
      }
  }
  // The camera may keep the function it got first.
  const latest = useRef(scanned);
  useEffect(() => {
    latest.current = scanned;
  });

  return (
    <View style={{ gap: 8 }} testID="product-scanner">
      {camera ? (
        <>
          {adding === null ? (
            <View style={{ height, borderRadius: 14, overflow: 'hidden' }} testID="scan-picture">
              <camera.CameraView
                style={{ flex: 1 }}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a'] }}
                onMountError={() => {
                  setCamera(null);
                  setFailed(true);
                }}
                onBarcodeScanned={({ data }) => latest.current(data)}
              />
            </View>
          ) : null}
          {said ? (
            <Text
              role="status"
              accessibilityLiveRegion="polite"
              style={{
                fontSize: 16,
                fontWeight: '600',
                color: said.problem || said.code ? colors.danger : colors.ink,
              }}
            >
              {said.text}
            </Text>
          ) : single ? null : (
            <Text style={{ fontSize: 14, color: colors.muted }}>{w.oneEach}</Text>
          )}
          {said?.code && add ? (
            <Button
              kind="secondary"
              label={t.products.add}
              disabled={disabled}
              onPress={() => setAdding(said.code!)}
            />
          ) : null}
          <Button kind="link" label={w.done} onPress={() => setCamera(null)} />
        </>
      ) : (
        <Button
          kind="secondary"
          label={form.scan}
          disabled={disabled || asking}
          onPress={() => void open()}
        />
      )}
      {failed ? <ErrorText>{form.camera}</ErrorText> : null}
      {add && adding !== null ? (
        <Suspense
          fallback={
            <Text role="status" style={{ color: colors.text }}>
              {t.loading}
            </Text>
          }
        >
          <ScannedProductForm
            api={add.api}
            t={t}
            locale={locale}
            salon={add.salon}
            vat={add.vat}
            barcode={adding}
            onCancel={() => setAdding(null)}
            onSaved={() => {
              setAdding(null);
              setSaid(null);
              // The same package counts at once.
              gate.current = createScanGate();
              add.onSaved();
            }}
          />
        </Suspense>
      ) : null}
    </View>
  );
}
