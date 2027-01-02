import * as ImagePicker from 'expo-image-picker';
import { memo, useEffect, useRef, useState } from 'react';
import { Image, Text, View } from 'react-native';
import {
  ApiError,
  MAX_WISH_PHOTOS,
  ClientApi,
  type ClientAppointment,
  type Hold,
  type Locale,
  type VisitPhoto,
  type VisitPhotoList,
} from './api';
import { API_URL } from './config';
import { errorText, formFailure, type FormFailure } from './errors';
import { FieldGroup, FormFeedback } from './FormFeedback';
import { formatDate } from './format';
import { fill, type Dictionary } from './i18n';
import { recentReads } from './shop';
import { tokenStore } from './storage';
import { Button, colors, ErrorText } from './ui';
import { photoType, readWishPhoto, remainingWishUploads, selectedWishPhotos } from './wishes';
import { themedStyles, useTheme } from './theme';

const holdLists = recentReads<VisitPhotoList>();
const visitLists = recentReads<VisitPhotoList>();
const PHOTO_TIMEOUT_MS = 30_000;

// Check successful responses before caching a list or advancing the upload queue.
function checkedPhoto(photo: VisitPhoto) {
  if (
    typeof photo?.id !== 'string' ||
    !photo.id.trim() ||
    typeof photo.url !== 'string' ||
    !photo.url.trim()
  ) {
    throw new TypeError('Incomplete wish photo');
  }
  return photo;
}

function photoList(request: Promise<VisitPhotoList>) {
  return photoRequest(request).then((list) => {
    if (!Array.isArray(list?.items)) throw new TypeError('Incomplete wish photo list');
    list.items.forEach(checkedPhoto);
    return list;
  });
}

function photoListFailure(error: unknown, t: Dictionary, retry: () => void): FormFailure {
  // A failed list read is safe to repeat even after an internal server error.
  if (error instanceof ApiError && error.status === 500)
    return { message: errorText(error, t), retry };
  return formFailure(error, t, retry);
}

async function photoRequest<T>(request: Promise<T>, abort?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new ApiError(408, 'Photo request timed out'));
          abort?.();
        }, PHOTO_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Presses can arrive together before React has rendered the disabled button.
function usePhotoAction() {
  const running = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => running.current?.abort(), []);
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    try {
      await action(controller.signal);
    } finally {
      running.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return { busy, run };
}

// A browser File contains the original bytes. Native pickers may convert the asset.
export function wishUploadType(asset: ImagePicker.ImagePickerAsset, blob: Blob) {
  if (asset.file && blob.type) {
    const type = blob.type.toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) {
      throw new ApiError(415, 'Unsupported photo type', 'UNSUPPORTED_PHOTO');
    }
    return type;
  }
  return photoType(asset.mimeType, blob.type);
}

function PhotoCount({ count, onCount }: { count: number; onCount: (count: number) => void }) {
  useEffect(() => onCount(count), [count, onCount]);
  return null;
}

/**
 * Task 80f: "Pokaż, co chcesz" in the app — up to 3 example photos from the phone's gallery
 * (a haircut from Instagram…), added to the held time on the code step; they stay with the
 * visit once it is booked. Only for services where the salon asks for photos.
 */
export function WishPhotosPicker(props: {
  t: Dictionary;
  api: ClientApi;
  hold: Hold;
  /** How many photos the held time has, for the row that opens them. */
  onCount?: (count: number) => void;
}) {
  const { t, api, hold, onCount } = props;
  const w = t.wishStep;
  const [photos, setPhotos] = useState<VisitPhoto[]>([]);
  const { busy, run } = usePhotoAction();
  const [failedUpload, setFailedUpload] = useState<{
    asset: ImagePicker.ImagePickerAsset;
    failure: FormFailure;
  } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadAttempt, retryLoad] = useState(0);
  const [failure, setFailure] = useState<FormFailure | null>(null);

  const tRef = useRef(t);
  tRef.current = t;

  const holdRef = useRef(hold);
  holdRef.current = hold;
  const holdKey = JSON.stringify([hold.holdId, hold.holdToken]);
  useEffect(() => {
    let live = true;
    holdLists
      .read(api, holdKey, () => photoList(api.holdPhotos(holdRef.current)))
      .then(
        ({ items }) => {
          if (!live) return;
          setPhotos(items);
          setLoaded(true);
        },
        (error: unknown) => {
          if (!live) return;
          setFailure(
            photoListFailure(error, tRef.current, () => {
              setFailure(null);
              retryLoad((attempt) => attempt + 1);
            }),
          );
        },
      );
    return () => {
      live = false;
    };
  }, [api, holdKey, loadAttempt]);

  function problem(err: unknown): string {
    if (err instanceof ApiError) {
      if (err.code === 'TOO_MANY_PHOTOS') return w.photosTooMany;
      if (err.status === 413 || err.code === 'PHOTO_TOO_LARGE') return w.photosTooLarge;
      if (err.status === 415 || err.code === 'UNSUPPORTED_PHOTO') return w.photosBadType;
    }
    return errorText(err, t);
  }

  async function add(signal: AbortSignal) {
    const left = MAX_WISH_PHOTOS - photos.length;
    if (left <= 0) return;
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: left > 1,
      selectionLimit: left,
      // Smaller files: the API takes at most 3 MB per photo.
      quality: 0.6,
    }).catch(() => null);
    if (signal.aborted) return;
    if (!picked || (!picked.canceled && !Array.isArray(picked.assets))) {
      setFailedUpload(null);
      setFailure({ message: w.photosNoAccess });
      return;
    }
    const assets = selectedWishPhotos(picked, left);
    if (!assets.length) {
      // Opening the gallery resolves a previous access error even if the user cancels.
      if (failure?.message === w.photosNoAccess) setFailure(null);
      return;
    }
    if (assets.some((asset) => typeof asset?.uri !== 'string' || !asset.uri.trim())) {
      setFailedUpload(null);
      setFailure({ message: w.photosBadType });
      return;
    }
    await upload(signal, assets);
  }

  async function upload(
    signal: AbortSignal,
    assets: ImagePicker.ImagePickerAsset[],
    knownIds = photos.map((photo) => photo.id),
    reconcile = false,
  ) {
    setFailure(null);
    setFailedUpload(null);
    holdLists.clear(api, holdKey);
    const transport = new AbortController();
    const abort = () => transport.abort();
    signal.addEventListener('abort', abort);
    const uploader = new ClientApi(API_URL, tokenStore, (url, init) =>
      fetch(url, { ...init, signal: transport.signal }),
    );
    let pending = assets;
    let postStarted = reconcile;
    try {
      if (reconcile) {
        const { items } = await photoList(api.holdPhotos(hold));
        if (signal.aborted) return;
        reconcile = false;
        setPhotos(items);
        // A lost response may have hidden a successful upload of the first pending photo.
        pending = remainingWishUploads(pending, knownIds, items);
        knownIds = items.map((photo) => photo.id);
      }
      while (pending.length > 0) {
        const asset = pending[0]!;
        postStarted = false;
        if (knownIds.length >= MAX_WISH_PHOTOS) {
          setFailure({ message: w.photosTooMany });
          return;
        }
        const blob = await photoRequest(readWishPhoto(asset, transport.signal), abort);
        if (signal.aborted) return;
        const type = wishUploadType(asset, blob);
        postStarted = true;
        const saved = checkedPhoto(
          await photoRequest(uploader.addHoldPhoto(hold, blob, type), abort),
        );
        if (signal.aborted) return;
        if (knownIds.includes(saved.id)) throw new TypeError('Repeated wish photo ID');
        pending = pending.slice(1);
        knownIds.push(saved.id);
        setPhotos((list) => [...list, saved]);
      }
    } catch (err) {
      if (signal.aborted) return;
      const retry = () =>
        void run((retrySignal) => upload(retrySignal, pending, knownIds, postStarted));
      setFailedUpload({
        asset: pending[0]!,
        failure: reconcile
          ? photoListFailure(err, t, retry)
          : formFailure(err, t, retry, problem(err)),
      });
    } finally {
      signal.removeEventListener('abort', abort);
      holdLists.clear(api, holdKey);
    }
  }

  async function remove(signal: AbortSignal, id: string, reconcile = false) {
    setFailure(null);
    try {
      if (reconcile) {
        const current = await photoList(api.holdPhotos(hold));
        if (signal.aborted) return;
        setPhotos(current.items);
        if (!current.items.some((photo) => photo.id === id)) return;
      }
      if (signal.aborted) return;
      await photoRequest(api.removeHoldPhoto(hold, id));
      if (signal.aborted) return;
      setPhotos((list) => list.filter((p) => p.id !== id));
    } catch (err) {
      if (signal.aborted) return;
      setFailure(
        formFailure(
          err,
          t,
          () => void run((retrySignal) => remove(retrySignal, id, true)),
          problem(err),
        ),
      );
    } finally {
      holdLists.clear(api, holdKey);
    }
  }
  return (
    <View role="region" accessibilityLabel={w.photosQ} style={styles.box}>
      {onCount ? <PhotoCount count={photos.length} onCount={onCount} /> : null}
      <Text role="heading" aria-level={3} style={styles.title}>
        📷 {w.photosQ}
      </Text>
      <Text style={styles.lead}>{w.photosLead}</Text>
      <FieldGroup error={failure?.retry ? undefined : failure?.message}>
        <PhotoThumbs
          t={t}
          networkReported={
            failure?.message === t.error.network ||
            failedUpload?.failure.message === t.error.network
          }
          photos={photos}
          busy={busy}
          onRemove={(id) => void run((signal) => remove(signal, id))}
        />
        <FormFeedback failure={failure?.retry ? failure : null} retryLabel={t.retry} busy={busy} />
        {failedUpload ? (
          <FieldGroup error={failedUpload.failure.retry ? undefined : failedUpload.failure.message}>
            <Image
              source={{ uri: failedUpload.asset.uri }}
              accessible
              accessibilityLabel={fill(w.photoAlt, { n: String(photos.length + 1) })}
              style={styles.photo}
            />
            <FormFeedback
              failure={failedUpload.failure.retry ? failedUpload.failure : null}
              retryLabel={t.retry}
              busy={busy}
            />
          </FieldGroup>
        ) : null}
        {loaded && !failedUpload?.failure.retry && photos.length < MAX_WISH_PHOTOS ? (
          <Button
            kind="secondary"
            label={busy ? w.photosUploading : w.photosAdd}
            disabled={busy}
            onPress={() => void run(add)}
          />
        ) : null}
      </FieldGroup>
    </View>
  );
}

const PhotoPreview = memo(function PhotoPreview({
  url,
  alt,
  t,
  setFailedCount,
}: {
  setFailedCount: React.Dispatch<React.SetStateAction<number>>;
  url: string;
  alt: string;
  t: Dictionary;
}) {
  useTheme();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Count only mounted failures, including when a photo is removed or its URL changes.
  useEffect(() => {
    if (!failed) return;
    setFailedCount((count) => count + 1);
    return () => setFailedCount((count) => count - 1);
  }, [failed, setFailedCount]);
  const retry = () => {
    setAttempt(attempt + 1);
    setFailed(false);
  };
  if (failed) {
    return (
      <View style={styles.item}>
        <Text style={{ color: colors.plain }}>{alt}</Text>
        <Button kind="secondary" label={t.retry} a11yLabel={`${t.retry}: ${alt}`} onPress={retry} />
      </View>
    );
  }
  const suffix = attempt ? `${url.includes('?') ? '&' : '?'}retry=${attempt}` : '';
  return (
    <Image
      source={{ uri: `${API_URL}${url}${suffix}` }}
      onLoadStart={() => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setFailed(true), PHOTO_TIMEOUT_MS);
      }}
      onLoadEnd={() => clearTimeout(timer.current)}
      onError={() => setFailed(true)}
      accessible
      accessibilityLabel={alt}
      resizeMethod="resize"
      style={styles.photo}
    />
  );
});

/** The client's photos as thumbnails, each with "Usuń" when it can still be removed. */
type PhotoThumbProps = {
  t: Dictionary;
  photos: VisitPhoto[];
  networkReported: boolean;
  busy: boolean;
  onRemove?: (id: string) => void;
};

function PhotoThumbs(props: PhotoThumbProps) {
  if (!props.photos.length) return null;
  return (
    <View style={styles.row} accessibilityLabel={props.t.wishStep.photosQ}>
      <PhotoItems {...props} />
    </View>
  );
}

function PhotoItems({ photos, t, busy, onRemove, networkReported }: PhotoThumbProps) {
  const [failedCount, setFailedCount] = useState(0);
  const w = t.wishStep;
  return (
    <>
      {failedCount > 0 && !networkReported && (
        <View style={{ width: '100%' }}>
          <ErrorText>{t.error.network}</ErrorText>
        </View>
      )}
      {photos.map((p, i) => {
        const alt = fill(w.photoAlt, { n: String(i + 1) });
        return (
          <View key={p.id} style={styles.item}>
            <PhotoPreview setFailedCount={setFailedCount} key={p.url} url={p.url} alt={alt} t={t} />
            {onRemove ? (
              <Button
                kind="link"
                label={w.photosRemove}
                a11yLabel={`${w.photosRemove}: ${alt}`}
                disabled={busy}
                onPress={() => onRemove(p.id)}
              />
            ) : null}
          </View>
        );
      })}
    </>
  );
}

/**
 * Task 80j: the example photos of one of my visits in "My visits" — removable until the visit
 * starts, with the date they are deleted. Nothing is shown when the visit has no photos.
 */
type VisitPhotoProps = {
  t: Dictionary;
  api: ClientApi;
  locale: Locale;
  visit: Pick<ClientAppointment, 'id' | 'timezone' | 'canChangeWishes'>;
};
export function VisitPhotos(props: VisitPhotoProps) {
  return <VisitPhotoCard key={props.visit.id} {...props} />;
}

function VisitPhotoCard(props: VisitPhotoProps) {
  const { t, api, locale, visit } = props;
  const w = t.wishStep;
  const [list, setList] = useState<VisitPhotoList | null>(null);
  const { busy, run } = usePhotoAction();
  const [failure, setFailure] = useState<FormFailure | null>(null);
  const [loadAttempt, retryLoad] = useState(0);

  const tRef = useRef(t);
  tRef.current = t;
  useEffect(() => {
    let live = true;
    visitLists
      .read(api, visit.id, () => photoList(api.visitPhotos(visit.id)))
      .then(
        (photos) => live && setList(photos),
        (error: unknown) => {
          if (!live) return;
          const failure = photoListFailure(error, tRef.current, () => {
            setFailure(null);
            retryLoad((attempt) => attempt + 1);
          });
          if (failure.retry || (error instanceof ApiError && error.status === 429))
            setFailure(failure);
        },
      );
    return () => {
      live = false;
    };
  }, [api, visit.id, loadAttempt]);

  async function remove(signal: AbortSignal, id: string, reconcile = false) {
    setFailure(null);
    try {
      if (reconcile) {
        const current = await photoList(api.visitPhotos(visit.id));
        if (signal.aborted) return;
        setList(current);
        if (!current.items.some((photo) => photo.id === id)) return;
      }
      if (signal.aborted) return;
      await photoRequest(api.removeVisitPhoto(visit.id, id));
      if (signal.aborted) return;
      setList((l) => (l ? { ...l, items: l.items.filter((p) => p.id !== id) } : l));
    } catch (err) {
      if (signal.aborted) return;
      setFailure(
        formFailure(err, t, () => void run((retrySignal) => remove(retrySignal, id, true))),
      );
    } finally {
      visitLists.clear(api, visit.id);
    }
  }

  if (!list?.items.length && !failure) return null;
  return (
    <View role="region" accessibilityLabel={w.photosQ} style={styles.box}>
      <Text role="heading" aria-level={2} style={styles.title}>
        📷 {w.photosQ}
      </Text>
      <FieldGroup error={failure?.retry ? undefined : failure?.message}>
        <PhotoThumbs
          t={t}
          networkReported={failure?.message === t.error.network}
          photos={list?.items ?? []}
          busy={busy}
          onRemove={
            visit.canChangeWishes ? (id) => void run((signal) => remove(signal, id)) : undefined
          }
        />
        {list?.deleteAfter ? (
          <Text style={styles.lead}>
            {fill(w.photosKeptUntil, {
              date: formatDate(list.deleteAfter, visit.timezone, locale),
            })}
          </Text>
        ) : null}
      </FieldGroup>
      <FormFeedback failure={failure?.retry ? failure : null} retryLabel={t.retry} busy={busy} />
    </View>
  );
}

const styles = themedStyles(() => ({
  box: {
    gap: 10,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  title: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  lead: { color: colors.muted, fontSize: 13 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  item: { maxWidth: '100%', alignItems: 'center', gap: 2 },
  photo: { width: 96, height: 120, borderRadius: 10, backgroundColor: colors.line },
}));
