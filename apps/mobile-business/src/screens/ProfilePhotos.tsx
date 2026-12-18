import * as ImagePicker from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { Image, Modal, Platform, Text, View } from 'react-native';
import { type BusinessApi, type PortfolioPhotos, type ServiceList, Upload } from '../api';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import type { Dictionary } from '../i18n';
import { photoType, uploadErrorText } from '../salonPhotos';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import { useScreenLifetime } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';

type Props = { api: BusinessApi; salon: SalonChoice; t: Dictionary };

/** Use the decoded file type when available (a native picker can convert the original). */
export function checkedPhotoType(blob: Blob, selected?: string | null) {
  const actual = blob.type.trim().toLowerCase();
  const type =
    actual && actual !== 'application/octet-stream' ? actual : selected?.trim().toLowerCase();
  if (
    type &&
    type !== 'application/octet-stream' &&
    !['image/jpeg', 'image/png', 'image/webp'].includes(type)
  )
    return null;
  return photoType(type, '');
}

export function Thumbnail({
  url,
  label,
  width = 80,
  height = 80,
}: {
  url: string;
  label: string;
  width?: number;
  height?: number;
}) {
  if (Platform.OS === 'web')
    return (
      <img
        loading="lazy"
        src={url}
        alt={label}
        aria-label={label}
        width={width}
        height={height}
        style={{ objectFit: 'cover', borderRadius: 8 }}
      />
    );
  return (
    <Image
      source={{ uri: url }}
      accessibilityLabel={label}
      style={{ width, height, borderRadius: 8 }}
    />
  );
}

function PickPhoto({
  salon,
  t,
  label,
  square = false,
  confirm = false,
  disabled,
  save,
  onSaved,
  onBusyChange,
}: {
  salon: SalonChoice;
  t: Dictionary;
  label: string;
  square?: boolean;
  confirm?: boolean;
  disabled?: boolean;
  save: (file: Upload) => Promise<unknown>;
  onSaved: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [pending, setPending] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lifetime = useScreenLifetime(salon);
  const submitting = useRef(false);
  async function submit(asset: ImagePicker.ImagePickerAsset | null) {
    if (submitting.current) return;
    submitting.current = true;
    const signal = lifetime.current!.signal;
    setBusy(true);
    onBusyChange?.(true);
    setError(null);
    try {
      if (!asset) {
        const picked = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          allowsEditing: square,
          aspect: [1, 1],
          quality: 0.7,
        });
        if (signal.aborted || picked.canceled || !picked.assets[0]) return;
        asset = picked.assets[0];
        setPending(asset);
        if (confirm) return;
      }
      const blob = await (await fetch(asset.uri, { signal })).blob();
      if (signal.aborted) return;
      if (blob.size > 3 * 1024 * 1024) {
        setPending(null);
        setError(t.salon.photoTooLarge);
        return;
      }
      const type = checkedPhotoType(blob, asset.mimeType);
      if (!type) {
        setPending(null);
        setError(t.salon.photoBadType);
        return;
      }
      await save(new Upload(blob, type));
      if (signal.aborted) return;
      setPending(null);
      onSaved();
    } catch (e) {
      if (!signal.aborted) {
        const problem = uploadErrorText(e, t);
        if (problem) setPending(null);
        setError(problem ?? errorText(e, t));
      }
    } finally {
      submitting.current = false;
      if (!signal.aborted) {
        setBusy(false);
        onBusyChange?.(false);
      }
    }
  }
  return (
    <View style={{ gap: 4 }}>
      {pending && confirm && <Thumbnail url={pending.uri} label={label} />}
      <Button
        kind="secondary"
        label={pending && error !== null ? t.retry : label}
        disabled={disabled}
        busy={busy}
        onPress={() => submit(pending)}
      />
      {pending && !busy && (
        <Button
          kind="link"
          label={t.staffProfile.cancel}
          onPress={() => {
            setPending(null);
            setError(null);
          }}
        />
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </View>
  );
}

export function ServiceImage({
  api,
  salon,
  t,
  service,
  onChange,
}: Props & { service: ServiceList[number]; onChange: (photoUrl: string | null) => void }) {
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [writing, setWriting] = useState(false);
  const args = [salon.orgId, salon.locationId, service.id] as const;
  async function refresh() {
    setError('');
    setReading(true);
    try {
      onChange((await api.service(...args)).photoUrl ?? null);
    } catch (e) {
      setError(errorText(e, t));
    } finally {
      setReading(false);
    }
  }
  return (
    <View style={{ gap: 6 }}>
      {service.photoUrl && (
        <Thumbnail url={api.absoluteUrl(service.photoUrl)} label={service.name} />
      )}
      <PickPhoto
        salon={salon}
        t={t}
        square
        label={service.photoUrl ? t.staffProfile.photoChange : t.staffProfile.photoAdd}
        disabled={reading || writing}
        save={async (file) => {
          setWriting(true);
          try {
            await api.saveServiceImage(...args, file);
          } finally {
            setWriting(false);
          }
        }}
        onSaved={() => void refresh()}
      />
      {service.photoUrl && (
        <Button
          kind="link"
          label={t.staffProfile.photoRemove}
          disabled={reading || writing}
          onPress={async () => {
            setError('');
            setWriting(true);
            try {
              await api.saveServiceImage(...args, null);
              onChange(null);
            } catch (e) {
              setError(errorText(e, t));
            } finally {
              setWriting(false);
            }
          }}
        />
      )}
      {error && (
        <>
          <ErrorText>{error}</ErrorText>
          <Button label={t.day.refresh} onPress={refresh} />
        </>
      )}
    </View>
  );
}

export function Portfolio(props: Props & { staffId: string; editable: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <Button
        kind="secondary"
        expanded={open}
        label={props.t.salonProfile.portfolio}
        onPress={() => setOpen(!open)}
      />
      {open && <PortfolioGallery {...props} />}
    </Card>
  );
}

function PortfolioGallery({
  api,
  t,
  salon,
  staffId,
  editable,
}: Props & { staffId: string; editable: boolean }) {
  const [rows, setRows] = useState<PortfolioPhotos | null>(null);
  const [services, setServices] = useState<ServiceList>([]);
  const [service, setService] = useState('');
  const [uploading, setUploading] = useState(false);
  const [caption, setCaption] = useState('');
  const [selected, setSelected] = useState<PortfolioPhotos[number] | null>(null);
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const p = t.salonProfile;
  useEffect(() => {
    let active = true;
    setError('');
    setRows(null);
    Promise.all([
      api.portfolio(salon.orgId, salon.locationId, staffId),
      editable ? api.services(salon.orgId, salon.locationId) : Promise.resolve([]),
    ])
      .then(([works, list]) => {
        if (!active) return;
        setRows(works);
        setServices(list.filter((s) => s.staffIds.includes(staffId)));
      })
      .catch((e) => {
        if (active) setError(errorText(e, t));
      });
    return () => {
      active = false;
    };
  }, [api, salon, staffId, editable, attempt, t]);
  const serviceId = services.some((s) => s.id === service) ? service : services[0]?.id || '';
  const [deleteBusy, setDeleteBusy] = useState(false);
  async function remove(id: string) {
    setDeleteBusy(true);
    try {
      setError('');
      await api.removeWork(salon.orgId, salon.locationId, staffId, id);
      setRows((list) => list?.filter((x) => x.id !== id) ?? null);
      setRemoving('');
    } catch (e) {
      setError(errorText(e, t));
    } finally {
      setDeleteBusy(false);
    }
  }
  return (
    <View style={{ gap: 8 }}>
      {rows && rows.length > 0 && <Text>{rows.length} / 20</Text>}
      {rows?.map((work) => (
        <View key={work.id} style={{ gap: 4 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={work.caption + ' · ' + work.serviceName}
            onPress={() => setSelected(work)}
          >
            <Thumbnail url={api.absoluteUrl(work.url)} label={work.caption} />
            <Text>
              {work.caption} · {work.serviceName}
            </Text>
          </Pressable>
          {editable &&
            (removing === work.id ? (
              <>
                <Text>{t.salon.photoRemoveAsk}</Text>
                <Button
                  busy={deleteBusy}
                  label={t.salon.photoRemoveYes}
                  onPress={() => remove(work.id)}
                />
                <Button
                  kind="link"
                  disabled={deleteBusy}
                  label={t.salon.replaceNo}
                  onPress={() => setRemoving('')}
                />
              </>
            ) : (
              <Button
                kind="link"
                disabled={deleteBusy}
                label={t.staffProfile.photoRemove}
                a11yLabel={t.staffProfile.photoRemove + ' · ' + work.caption}
                onPress={() => setRemoving(work.id)}
              />
            ))}
        </View>
      ))}
      {rows && editable && rows.length < 20 && (
        <>
          <Text>{p.service}</Text>
          {services.length === 0 && <Text>{t.staffProfile.noServices}</Text>}
          {services.map((s) => (
            <Button
              key={s.id}
              kind="secondary"
              disabled={uploading}
              selected={s.id === serviceId}
              label={s.name}
              onPress={() => setService(s.id)}
            />
          ))}
          <Text>{p.caption}</Text>
          <FormField
            accessibilityLabel={p.caption}
            editable={!uploading}
            value={caption}
            maxLength={200}
            onChangeText={setCaption}
            style={{ borderWidth: 1, borderColor: colors.line, padding: 12, minHeight: 44 }}
          />
          <PickPhoto
            confirm
            onBusyChange={setUploading}
            t={t}
            salon={salon}
            label={p.addWork}
            disabled={!serviceId || !caption.trim()}
            save={(file) =>
              api.addWork(salon.orgId, salon.locationId, staffId, caption.trim(), serviceId, file)
            }
            onSaved={() => {
              setCaption('');
              retry((n) => n + 1);
            }}
          />
        </>
      )}
      {error && (
        <>
          <ErrorText>{error}</ErrorText>
          {!rows && <Button label={t.retry} onPress={() => retry((n) => n + 1)} />}
        </>
      )}
      {selected && (
        <Modal visible onRequestClose={() => setSelected(null)}>
          <View style={{ flex: 1, padding: 16, gap: 8 }}>
            <Button label={t.visit.close} onPress={() => setSelected(null)} />
            <Image
              resizeMode="contain"
              source={{ uri: api.absoluteUrl(selected.url) }}
              accessibilityLabel={selected.caption}
              style={{ flex: 1 }}
            />
            <Text>
              {selected.caption} · {selected.serviceName}
            </Text>
          </View>
        </Modal>
      )}
    </View>
  );
}
