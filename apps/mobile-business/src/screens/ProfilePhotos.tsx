import { ActionError } from './BookingLinkScreen';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { Image, Modal, Platform, ScrollView, Text, View } from 'react-native';
import { WorkState } from './InvibState';
import {
  ApiError,
  type Locale,
  type BusinessApi,
  type PortfolioPhotos,
  type ServiceList,
  Upload,
} from '../api';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import type { Dictionary } from '../i18n';
import { photoType, uploadErrorText, workOutcome } from '../salonPhotos';
import { Button, Card, colors, Pressable } from '../ui';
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
  onCancel,
  onBusyChange,
}: {
  salon: SalonChoice;
  t: Dictionary;
  label: string;
  square?: boolean;
  confirm?: boolean;
  disabled?: boolean;
  save: (file: Upload) => Promise<unknown>;
  onSaved?: () => void;
  onCancel?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [pending, setPending] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<
    'photoTooLarge' | 'photoBadType' | 'photoNoAccess' | { cause: unknown } | null
  >(null);
  const error =
    typeof failure === 'string'
      ? t.salon[failure]
      : failure &&
        (uploadErrorText(failure.cause, t) ?? (errorText(failure.cause, t) || t.error.network));
  const lifetime = useScreenLifetime(salon);
  const submitting = useRef(false);
  async function submit(asset: ImagePicker.ImagePickerAsset | null) {
    if (submitting.current) return;
    submitting.current = true;
    const signal = lifetime.current!.signal;
    setBusy(true);
    onBusyChange?.(true);
    setFailure(null);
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
      const response = await fetch(asset.uri, { signal });
      // Local file readers can return status 0 even for a readable photo.
      if (response.status >= 400) throw new Error('Photo read failed');
      const blob = await response.blob();
      if (signal.aborted) return;
      if (blob.size > 3 * 1024 * 1024) {
        setPending(null);
        setFailure('photoTooLarge');
        return;
      }
      const type = checkedPhotoType(blob, asset.mimeType);
      if (!type) {
        setPending(null);
        setFailure('photoBadType');
        return;
      }
      await save(new Upload(blob, type));
      if (signal.aborted) return;
      setPending(null);
      onSaved?.();
    } catch (e) {
      if (!signal.aborted) {
        if (
          !asset &&
          typeof e === 'object' &&
          e !== null &&
          'code' in e &&
          typeof e.code === 'string' &&
          /permission|access_denied/i.test(e.code)
        ) {
          setFailure('photoNoAccess');
          return;
        }
        if (uploadErrorText(e, t)) setPending(null);
        setFailure({ cause: e });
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
            onCancel?.();
            setPending(null);
            setFailure(null);
          }}
        />
      )}
      {error && <ActionError message={error} t={t} />}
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
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure && (errorText(failure.cause, t) || t.error.network);
  const [busy, setBusy] = useState(false);
  const lifetime = useScreenLifetime(salon, service.id);
  const args = [salon.orgId, salon.locationId, service.id] as const;
  const [uncertain, setUncertain] = useState<'upload' | 'delete' | null>(null);

  async function refresh() {
    const { signal } = lifetime.current!;
    setFailure(null);
    setBusy(true);
    try {
      const current = await api.service(...args);
      if (!signal.aborted) {
        setUncertain(null);
        onChange(current.photoUrl ?? null);
      }
    } catch (e) {
      if (!signal.aborted) setFailure({ cause: e });
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  async function write(file: Upload | null) {
    const { signal } = lifetime.current!;
    setFailure(null);
    const verify = async () => {
      const url = (await api.service(...args)).photoUrl ?? null;
      if (signal.aborted) return true;
      if (file ? !url || url === service.photoUrl : url !== null) return false;
      onChange(url);
      setUncertain(null);
      return true;
    };
    const action = file ? 'upload' : 'delete';
    if (uncertain === action && (await verify())) return;
    if (signal.aborted) return;
    setUncertain(null);
    try {
      await api.saveServiceImage(...args, file);
    } catch (e) {
      if (signal.aborted || (e instanceof ApiError && e.status < 500)) throw e;
      setUncertain(action);
      if (await verify()) return;
      throw e;
    }
    if (signal.aborted) return;
    setUncertain(null);
    if (file) await refresh();
    else onChange(null);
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
        disabled={busy || !!error}
        onBusyChange={setBusy}
        save={write}
        onCancel={() => {
          setUncertain(null);
        }}
      />
      {service.photoUrl && (
        <Button
          kind="link"
          label={t.staffProfile.photoRemove}
          disabled={busy || uncertain === 'upload'}
          onPress={async () => {
            const { signal } = lifetime.current!;
            setBusy(true);
            try {
              await write(null);
            } catch (e) {
              if (!signal.aborted) setFailure({ cause: e });
            } finally {
              if (!signal.aborted) setBusy(false);
            }
          }}
        />
      )}
      {error && (
        <>
          <ActionError message={error} t={t} />
          <Button label={t.day.refresh} disabled={busy} onPress={refresh} />
        </>
      )}
    </View>
  );
}

const portfolioLimit = 20;

type PortfolioProps = Props & {
  staffId: string;
  editable: boolean;
  serviceIds?: string[];
  /** N22: a screen of its own ("Zdjęcia" → "Specjaliści"): the form behind a button, two in a row. */
  page?: { adding: boolean; canAdd: boolean };
  /** N25: with it, what has become of a work in InVib. */
  locale?: Locale;
};

export function Portfolio(props: PortfolioProps) {
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <Button
        kind="secondary"
        expanded={open}
        label={props.t.salonProfile.portfolio}
        onPress={() => setOpen(!open)}
      />
      {open && (
        <PortfolioGallery
          key={JSON.stringify([props.salon.orgId, props.salon.locationId, props.staffId])}
          {...props}
        />
      )}
    </Card>
  );
}

// Only a complete list can confirm a write after a lost response.
function checkedPortfolio(works: PortfolioPhotos) {
  if (
    !Array.isArray(works) ||
    works.some(
      (work) =>
        typeof work?.id !== 'string' ||
        !work.id.trim() ||
        typeof work.url !== 'string' ||
        !work.url.trim() ||
        typeof work.caption !== 'string' ||
        typeof work.serviceName !== 'string',
    )
  )
    throw new ApiError(502, 'Incomplete portfolio');
  return works;
}

export function PortfolioGallery({
  api,
  t,
  salon,
  staffId,
  editable,
  serviceIds,
  page,
  locale,
}: PortfolioProps) {
  const [adding, setAdding] = useState(!!page?.adding);
  const [rows, setRows] = useState<PortfolioPhotos | null>(null);
  const [services, setServices] = useState<ServiceList | null>(null);
  const [service, setService] = useState('');
  const [uploading, setUploading] = useState(false);
  const [caption, setCaption] = useState('');
  const [selected, setSelected] = useState<PortfolioPhotos[number] | null>(null);
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  const [serviceError, setServiceError] = useState('');
  const [attempt, retry] = useState(0);
  const [serviceAttempt, retryServices] = useState(0);
  const [info, setInfo] = useState<'photoAdded' | 'photoRemoved' | null>(null);
  const [reading, setReading] = useState(true);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const pendingDelete = useRef<string | null>(null);
  const [before, setBefore] = useState<PortfolioPhotos | null>(null);
  const lifetime = useScreenLifetime(salon, staffId);
  const p = t.salonProfile;
  useEffect(() => {
    let active = true;
    setError('');
    setReading(true);
    api
      .portfolio(salon.orgId, salon.locationId, staffId)
      .then(checkedPortfolio)
      .then((works) => {
        if (!active) return;
        setRows(works);
        if (pendingDelete.current && !works.some((work) => work.id === pendingDelete.current)) {
          setInfo('photoRemoved');
          setRemoving('');
        }
        pendingDelete.current = null;
      })
      .catch((e) => {
        if (active) setError(errorText(e, t) || t.error.network);
      })
      .finally(() => {
        if (active) setReading(false);
      });
    return () => {
      active = false;
    };
  }, [api, salon, staffId, attempt, t]);
  // Refresh assignments after a profile save without remounting the upload form.
  const assignments = JSON.stringify(serviceIds);
  useEffect(() => {
    if (!editable) return;
    let active = true;
    setServices(null);
    setServiceError('');
    api
      .services(salon.orgId, salon.locationId)
      .then((list) => {
        if (active) setServices(list.filter((s) => s.staffIds.includes(staffId)));
      })
      .catch((e) => {
        if (active) setServiceError(errorText(e, t) || t.error.network);
      });
    return () => {
      active = false;
    };
  }, [api, salon, staffId, editable, assignments, serviceAttempt, t]);
  const chosen = services?.find((s) => s.id === service) ?? services?.[0];
  const args = [salon.orgId, salon.locationId, staffId] as const;
  async function add(file: Upload) {
    if (!rows || !chosen) throw new Error();
    const { signal } = lifetime.current!;
    setInfo(null);
    if (before) {
      const current = checkedPortfolio(await api.portfolio(...args));
      if (signal.aborted) return;
      const outcome = workOutcome(
        before,
        current,
        caption.trim(),
        chosen.name,
        services?.filter((s) => s.name === chosen.name).length === 1,
      );
      if (outcome === 'saved') {
        setRows(current);
        return;
      }
      if (current.length >= portfolioLimit) {
        setRows(current);
        setBefore(null);
        throw new ApiError(409, 'Portfolio full', 'PORTFOLIO_FULL');
      }
      if (outcome === 'unknown') throw new ApiError(409, 'Ambiguous work');
    }
    try {
      await api.addWork(...args, caption.trim(), chosen.id, file);
    } catch (e) {
      if (!signal.aborted) {
        setBefore(e instanceof ApiError && e.status < 500 ? null : rows);
        if (e instanceof ApiError && e.code === 'PORTFOLIO_FULL') retry((n) => n + 1);
      }
      throw e;
    }
    if (!signal.aborted) retry((n) => n + 1);
  }
  async function remove(id: string) {
    const { signal } = lifetime.current!;
    setDeleteBusy(true);
    setInfo(null);
    setError('');
    try {
      try {
        await api.removeWork(...args, id);
      } catch (e) {
        if (signal.aborted) return;
        pendingDelete.current = id;
        const current = checkedPortfolio(await api.portfolio(...args));
        if (signal.aborted) return;
        pendingDelete.current = null;
        if (current.some((row) => row.id === id)) throw e;
      }
      if (signal.aborted) return;
      pendingDelete.current = null;
      setRows((list) => list?.filter((x) => x.id !== id) ?? null);
      setRemoving('');
      setInfo('photoRemoved');
    } catch (e) {
      if (!signal.aborted) setError(errorText(e, t) || t.error.network);
    } finally {
      if (!signal.aborted) setDeleteBusy(false);
    }
  }
  const locked = uploading || reading || deleteBusy || !!before || !!error;
  const mayAdd = !!rows && editable && rows.length < portfolioLimit;
  const form = mayAdd && (!page || adding) && (
    <>
      <Text style={{ color: colors.text }}>{p.service}</Text>
      {services?.length === 0 && (
        <Text style={{ color: colors.text }}>{t.staffProfile.noServices}</Text>
      )}
      {services?.map((s) => (
        <Button
          key={s.id}
          kind="secondary"
          disabled={locked}
          selected={s.id === chosen?.id}
          label={s.name}
          onPress={() => setService(s.id)}
        />
      ))}
      <Text style={{ color: colors.text }}>{p.caption}</Text>
      <FormField
        accessibilityLabel={p.caption}
        editable={!locked}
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
        disabled={!chosen || !caption.trim() || reading || deleteBusy || !!error}
        save={add}
        onCancel={() => setBefore(null)}
        onSaved={() => {
          setCaption('');
          setBefore(null);
          setAdding(false);
          setInfo('photoAdded');
        }}
      />
    </>
  );
  return (
    <View style={{ gap: 8 }}>
      {page?.canAdd && mayAdd && (
        <Button
          label={p.addWork}
          kind={adding ? 'secondary' : 'primary'}
          expanded={adding}
          disabled={uploading || !!before}
          onPress={() => setAdding(!adding)}
        />
      )}
      {page && form}
      {rows && (!editable || rows.length > 0) && (
        <Text style={{ color: colors.text }}>
          {rows.length} / {portfolioLimit}
        </Text>
      )}
      <View style={page && { flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {rows?.map((work, index) => {
          const position = rows.some(
            (other) => other.id !== work.id && other.caption === work.caption,
          )
            ? ' · ' + (index + 1) + ' / ' + rows.length
            : '';
          return (
            <View key={work.id} style={page ? { gap: 4, width: '47%' } : { gap: 4 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={work.caption + ' · ' + work.serviceName + position}
                onPress={() => setSelected(work)}
              >
                {page ? (
                  <Image
                    source={{ uri: api.absoluteUrl(work.url) }}
                    accessibilityLabel={work.caption}
                    style={{ width: '100%', aspectRatio: 1, borderRadius: 12 }}
                  />
                ) : (
                  <Thumbnail url={api.absoluteUrl(work.url)} label={work.caption} />
                )}
                <Text style={{ color: colors.text }}>
                  {work.caption}
                  {!page && ' · ' + work.serviceName}
                </Text>
              </Pressable>
              {locale && work.invib ? (
                <WorkState
                  api={api}
                  salon={salon}
                  t={t}
                  locale={locale}
                  work={{ ...work.invib, caption: work.caption }}
                  onApproved={() => retry((n) => n + 1)}
                />
              ) : null}
              {editable &&
                (removing === work.id ? (
                  <>
                    <Text style={{ color: colors.text }}>{t.salon.photoRemoveAsk}</Text>
                    <Button
                      busy={deleteBusy}
                      disabled={locked}
                      label={t.salon.photoRemoveYes}
                      onPress={() => remove(work.id)}
                    />
                    <Button
                      kind="link"
                      disabled={locked}
                      label={t.salon.replaceNo}
                      onPress={() => setRemoving('')}
                    />
                  </>
                ) : (
                  <Button
                    kind="link"
                    disabled={locked}
                    label={t.staffProfile.photoRemove}
                    a11yLabel={t.staffProfile.photoRemove + ' · ' + work.caption + position}
                    onPress={() => setRemoving(work.id)}
                  />
                ))}
            </View>
          );
        })}
      </View>
      {!page && form}
      {info && (
        <Text role="status" style={{ color: colors.success }}>
          {t.salon[info]}
        </Text>
      )}
      {(error || serviceError) && (
        <>
          <ActionError message={error || serviceError} t={t} />
          <Button
            label={t.retry}
            disabled={uploading || deleteBusy}
            onPress={() => {
              if (error) retry((n) => n + 1);
              if (serviceError) retryServices((n) => n + 1);
            }}
          />
        </>
      )}
      {selected && (
        <Modal visible onRequestClose={() => setSelected(null)}>
          <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 16, gap: 8 }}>
            <Button label={t.visit.close} onPress={() => setSelected(null)} />
            <Image
              resizeMode="contain"
              source={{ uri: api.absoluteUrl(selected.url) }}
              accessibilityLabel={selected.caption}
              style={{ flex: 1, minHeight: 160 }}
            />
            <Text style={{ color: colors.text }}>
              {selected.caption} · {selected.serviceName}
            </Text>
          </ScrollView>
        </Modal>
      )}
    </View>
  );
}
