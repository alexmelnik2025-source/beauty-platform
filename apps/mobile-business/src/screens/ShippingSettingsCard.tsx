import { useRef, useState } from 'react';
import { Switch, Text } from 'react-native';
import { ApiError, type BusinessApi, type Location } from '../api';
import { errorText } from '../errors';
import { FieldError, FormField } from '../formFields';
import type { Dictionary } from '../i18n';
import { shippingAmount, shippingErrorPath } from '../shipping';
import { Button, Card, colors, Heading } from '../ui';
import type { SalonChoice } from './SalonsScreen';

export function ShippingSettingsCard({
  api,
  salon,
  location,
  canEdit,
  onSaved,
  onRefresh,
  t,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  location: Location;
  canEdit: boolean;
  onSaved: (location: Location) => void;
  onRefresh: () => void;
  t: Dictionary;
}) {
  const s = t.shipping;
  const [enabled, setEnabled] = useState(location.shopFulfillment?.includes('shipping') ?? false);
  const [price, setPrice] = useState(String((location.shippingPriceGrosze ?? 0) / 100));
  const [threshold, setThreshold] = useState(
    location.freeShippingFromGrosze == null ? '' : String(location.freeShippingFromGrosze / 100),
  );
  const [note, setNote] = useState(location.shippingNote ?? '');
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const editable = canEdit && !busy;
  function edit() {
    setError(null);
    setSaved(false);
  }
  async function save() {
    if (!editable || lock.current) return;
    edit();
    const cost = shippingAmount(price);
    const free = shippingAmount(threshold);
    if (enabled && (cost === null || (threshold.trim() && free === null))) {
      setError({
        field: cost === null ? 'shippingPriceGrosze' : 'freeShippingFromGrosze',
        text: s.invalidAmount,
      });
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      const updated = await api.updateLocation(salon.orgId, salon.locationId, location.version, {
        shopFulfillment: enabled ? ['pickup_at_salon', 'shipping'] : ['pickup_at_salon'],
        ...(enabled &&
          cost !== null && {
            shippingPriceGrosze: cost,
            freeShippingFromGrosze: free,
            shippingNote: note.trim() || null,
          }),
      });
      onSaved(updated);
      setSaved(true);
    } catch (cause) {
      const path = shippingErrorPath(cause);
      const field =
        enabled &&
        ['shippingPriceGrosze', 'freeShippingFromGrosze', 'shippingNote'].includes(path ?? '')
          ? path
          : undefined;
      setError({ field, text: errorText(cause, t) });
      if (cause instanceof ApiError && cause.status === 409) onRefresh();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Card>
      <Heading>{s.title}</Heading>
      <Text>{s.enable}</Text>
      <Switch
        accessibilityLabel={s.enable}
        value={enabled}
        disabled={!editable}
        onValueChange={(value) => {
          edit();
          setEnabled(value);
        }}
      />
      {enabled && (
        <>
          {(
            [
              ['shippingPriceGrosze', s.price + ' (' + salon.currency + ')', price, setPrice],
              [
                'freeShippingFromGrosze',
                s.threshold + ' (' + salon.currency + ')',
                threshold,
                setThreshold,
              ],
              ['shippingNote', s.note, note, setNote],
            ] as const
          ).map(([field, label, value, change]) => (
            <ShippingField
              key={field}
              label={label}
              value={value}
              note={field === 'shippingNote'}
              editable={editable}
              error={error?.field === field ? error.text : undefined}
              onChange={(next) => {
                edit();
                change(next);
              }}
            />
          ))}
          <Text style={{ color: colors.muted }}>{s.returns}</Text>
        </>
      )}
      {error && !error.field && <FieldError message={error.text} />}
      {canEdit && <Button label={s.save} busy={busy} onPress={save} />}
      {saved && <Text role="status">{t.salon.saved}</Text>}
    </Card>
  );
}

function ShippingField({
  label,
  value,
  onChange,
  note,
  editable,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  note: boolean;
  editable: boolean;
  error?: string;
}) {
  return (
    <>
      <Text>{label}</Text>
      <FormField
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        editable={editable}
        keyboardType={note ? 'default' : 'decimal-pad'}
        multiline={note}
        maxLength={note ? 250 : undefined}
        style={{ padding: 8, borderWidth: 1, borderColor: colors.line }}
        error={error}
      />
    </>
  );
}
