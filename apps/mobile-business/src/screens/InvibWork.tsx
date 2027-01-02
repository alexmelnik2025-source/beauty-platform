import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useEffect, useState } from 'react';
import { Image, Modal, ScrollView, Text, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type InvibStyles,
  type Locale,
  Upload,
  type VisitInvibWork,
} from '../api';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import { fill, type Dictionary } from '../i18n';
import { checkedPhotoType, uploadErrorText } from '../salonPhotos';
import { themedStyles } from '../theme';
import { Button, Card, colors, ErrorText, Heading } from '../ui';
import { ActionError } from './BookingLinkScreen';
import { useScreenLifetime } from './HistoryScreen';
import { invibWords } from './invibWords';
import type { SalonChoice } from './SalonsScreen';

type Props = { api: BusinessApi; salon: SalonChoice; t: Dictionary; locale: Locale };
type PhotoProblem = 'photoTooLarge' | 'photoBadType' | 'photoNoAccess';

const MAX_TRAITS = 4;
const HINTS = 8;
const plain = (text: string) =>
  text.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ł', 'l');

const problemText = (cause: unknown, t: Dictionary) =>
  uploadErrorText(cause, t) ?? (errorText(cause, t) || t.error.network);

/** One photo, taken now or chosen; null when the person changed their mind. */
async function pickPhoto(camera: boolean): Promise<Upload | PhotoProblem | null> {
  // Loaded on the press: most visits need no photo.
  const ImagePicker = await import('expo-image-picker');
  if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted)
    return 'photoNoAccess';
  // A photo straight from a camera is large: the server takes 3 MB and makes it smaller anyway.
  const options = { mediaTypes: ['images' as const], quality: 0.5 };
  const picked = camera
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync(options);
  const asset = picked.canceled ? undefined : picked.assets[0];
  if (!asset) return null;
  const response = await fetch(asset.uri);
  // Local file readers can return status 0 even for a readable photo.
  if (response.status >= 400) throw new Error('Photo read failed');
  const blob = await response.blob();
  if (blob.size > 3 * 1024 * 1024) return 'photoTooLarge';
  const type = checkedPhotoType(blob, asset.mimeType);
  return type ? new Upload(blob, type) : 'photoBadType';
}

/** "Zrób zdjęcie" and "Z galerii"; what was chosen goes to `save`. */
export function PhotoButtons(props: {
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  disabled?: boolean;
  /** There is a more important button on the screen. */
  quiet?: boolean;
  /** Said before the names of both buttons by a screen reader. */
  about?: string;
  save: (file: Upload) => Promise<void>;
  onBusy?: (busy: boolean) => void;
  /** Words for a refusal that only this place knows. */
  problem?: (cause: unknown) => string | null;
}) {
  const { t } = props;
  const words = invibWords[props.locale];
  const lifetime = useScreenLifetime(props.salon);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function choose(camera: boolean) {
    const { signal } = lifetime.current!;
    setBusy(true);
    props.onBusy?.(true);
    setError('');
    try {
      const file = await pickPhoto(camera);
      if (signal.aborted) return;
      if (typeof file === 'string') setError(t.salon[file]);
      else if (file) await props.save(file);
    } catch (e) {
      if (!signal.aborted) setError(props.problem?.(e) ?? problemText(e, t));
    } finally {
      if (!signal.aborted) {
        setBusy(false);
        props.onBusy?.(false);
      }
    }
  }
  const named = (label: string) => (props.about ? `${props.about}: ${label}` : undefined);
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.row}>
        <Button
          kind={props.quiet ? 'secondary' : 'primary'}
          label={words.take}
          a11yLabel={named(words.take)}
          disabled={busy || props.disabled}
          busy={busy}
          onPress={() => choose(true)}
        />
        <Button
          kind="secondary"
          label={words.gallery}
          a11yLabel={named(words.gallery)}
          disabled={busy || props.disabled}
          onPress={() => choose(false)}
        />
      </View>
      {error ? <ActionError message={error} t={t} /> : null}
    </View>
  );
}

/**
 * N25: on the card of a finished visit — "Pokaż tę pracę w InVib": a photo, a haircut of the ready
 * list and a request to the client. Nothing is shown to anybody before the client agrees.
 */
export function VisitInvib(props: Props & { visitId: string; service: string; client: string }) {
  const { api, salon, t, locale, visitId } = props;
  const { orgId, locationId } = salon;
  const words = invibWords[locale];
  const [answer, setAnswer] = useState<VisitInvibWork | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    setFailure(null);
    api.visitInvib(orgId, locationId, visitId).then(
      (found) => active && setAnswer(found),
      (e: unknown) => active && setFailure(e),
    );
    return () => {
      active = false;
    };
  }, [api, orgId, locationId, visitId, attempt]);

  if (failure)
    // Not this person's visit: there is nothing to offer.
    return failure instanceof ApiError && [403, 404].includes(failure.status) ? null : (
      <View style={{ gap: 8 }}>
        <ErrorText>InVib: {errorText(failure, t) || t.error.network}</ErrorText>
        <Button kind="secondary" label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
      </View>
    );
  if (!answer) return null;
  const { work, why } = answer;
  const draft = work?.state === 'draft';
  // A client without an e-mail on the card: there is nobody to ask, and nothing to say.
  if (!work && why !== null && !(why === 'no_account' && props.client)) return null;
  return (
    <Card>
      <Heading>{work && !draft ? 'InVib' : words.offer}</Heading>
      {work && !draft ? (
        <View style={styles.row}>
          {work.url ? (
            <Image
              source={{ uri: api.absoluteUrl(work.url) }}
              accessibilityLabel="InVib"
              style={styles.small}
            />
          ) : null}
          <Text style={styles.text}>{words[work.state]}</Text>
        </View>
      ) : why === 'no_account' ? (
        <Text style={styles.muted}>{words.noAccount}</Text>
      ) : draft ? (
        <>
          <Text style={styles.muted}>{words.draft}</Text>
          <Button label={words.title} onPress={() => setOpen(true)} />
        </>
      ) : (
        <>
          <Text style={styles.muted}>{words.hint}</Text>
          <PhotoButtons
            t={t}
            locale={locale}
            salon={salon}
            save={async (file) => {
              setAnswer(await api.saveInvibPhoto(orgId, locationId, visitId, file));
              setOpen(true);
            }}
          />
        </>
      )}
      {open && work && draft ? (
        <NewWork
          {...props}
          work={work}
          onAnswer={setAnswer}
          onClose={() => setOpen(false)}
          onReload={() => setAttempt((n) => n + 1)}
        />
      ) : null}
    </Card>
  );
}

/** "Nowa praca": the haircut, its features, the photo "before" and the request. */
function NewWork(
  props: Props & {
    visitId: string;
    service: string;
    client: string;
    work: NonNullable<VisitInvibWork['work']>;
    onAnswer: (answer: VisitInvibWork) => void;
    onClose: () => void;
    onReload: () => void;
  },
) {
  const { api, salon, t, locale, work, onClose } = props;
  const words = invibWords[locale];
  const args = [salon.orgId, salon.locationId, props.visitId] as const;
  const [lists, setLists] = useState<InvibStyles | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [style, setStyle] = useState<InvibStyles['styles'][number] | null>(null);
  const [text, setText] = useState('');
  const [traits, setTraits] = useState<string[]>([]);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const lifetime = useScreenLifetime(salon);
  useEffect(() => {
    let active = true;
    setError('');
    api.invibStyles(locale).then(
      (found) => active && setLists(found),
      (e: unknown) => active && setError(errorText(e, t) || t.error.network),
    );
    return () => {
      active = false;
    };
  }, [api, locale, t, attempt]);

  const typed = plain(text);
  const hints =
    lists && !style
      ? lists.styles
          .filter(({ name }) => typed.split(/\s+/).every((word) => plain(name).includes(word)))
          .slice(0, HINTS)
      : [];
  const busy = photoBusy || sending;
  async function run(action: () => Promise<VisitInvibWork>, done?: () => void) {
    const { signal } = lifetime.current!;
    setSending(true);
    setError('');
    try {
      const answer = await action();
      if (signal.aborted) return;
      props.onAnswer(answer);
      done?.();
    } catch (e) {
      if (signal.aborted) return;
      setError(problemText(e, t));
      // Somebody else sent it meanwhile: the card says what it is now.
      if (e instanceof ApiError && e.status === 409) props.onReload();
    } finally {
      if (!signal.aborted) setSending(false);
    }
  }
  return (
    <Modal visible onRequestClose={onClose}>
      <SafeAreaProvider>
        <SafeAreaView style={styles.page}>
          <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
            <View style={{ flexDirection: 'row' }}>
              <Button kind="link" label={t.salon.back} disabled={busy} onPress={onClose} />
            </View>
            <Heading>{words.title}</Heading>
            {work.url ? (
              <Image
                source={{ uri: api.absoluteUrl(work.url) }}
                accessibilityLabel={words.title}
                resizeMode="contain"
                style={styles.photo}
              />
            ) : null}
            <PhotoButtons
              t={t}
              locale={locale}
              salon={salon}
              quiet
              disabled={busy}
              onBusy={setPhotoBusy}
              save={async (file) => props.onAnswer(await api.saveInvibPhoto(...args, file))}
            />
            <Text style={styles.label}>{words.before}</Text>
            {work.beforeUrl ? (
              <View style={styles.row}>
                <Image
                  source={{ uri: api.absoluteUrl(work.beforeUrl) }}
                  accessibilityLabel={words.before}
                  style={styles.small}
                />
                <Button
                  kind="link"
                  label={t.staffProfile.photoRemove}
                  a11yLabel={`${t.staffProfile.photoRemove} · ${words.before}`}
                  disabled={busy}
                  onPress={() => run(() => api.saveInvibBefore(...args, null))}
                />
              </View>
            ) : (
              <PhotoButtons
                t={t}
                locale={locale}
                salon={salon}
                quiet
                about={words.before}
                disabled={busy}
                onBusy={setPhotoBusy}
                save={async (file) => props.onAnswer(await api.saveInvibBefore(...args, file))}
              />
            )}
            <Text style={styles.label}>{t.salonProfile.service}</Text>
            <Text style={styles.text}>{props.service}</Text>
            <Text style={styles.label}>{words.style}</Text>
            <FormField
              accessibilityLabel={words.style}
              value={text}
              maxLength={60}
              autoCorrect={false}
              editable={!sending}
              onChangeText={(next) => {
                setText(next);
                setStyle(null);
              }}
              style={styles.input}
            />
            <View style={styles.chips}>
              {hints.map((hint) => (
                <Button
                  key={hint.key}
                  kind="secondary"
                  compact
                  label={hint.name}
                  disabled={sending}
                  onPress={() => {
                    setStyle(hint);
                    setText(hint.name);
                  }}
                />
              ))}
            </View>
            {lists?.traits.length ? (
              <>
                <Text style={styles.label}>{fill(words.traits, { n: String(MAX_TRAITS) })}</Text>
                <View style={styles.chips}>
                  {lists.traits.map(({ key, name }) => {
                    const on = traits.includes(key);
                    return (
                      <Button
                        key={key}
                        kind="secondary"
                        compact
                        label={on ? `✓ ${name}` : name}
                        a11yLabel={name}
                        selected={on}
                        disabled={sending || (!on && traits.length >= MAX_TRAITS)}
                        onPress={() =>
                          setTraits(on ? traits.filter((trait) => trait !== key) : [...traits, key])
                        }
                      />
                    );
                  })}
                </View>
              </>
            ) : null}
            <Text style={styles.muted}>{fill(words.note, { name: props.client })}</Text>
            {error ? <ActionError message={error} t={t} /> : null}
            {error && !lists ? (
              <Button kind="secondary" label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
            ) : null}
            <Button
              label={words.send}
              busy={sending}
              disabled={!style || photoBusy}
              onPress={() => {
                if (style)
                  return run(() => api.askInvib(...args, { style: style.key, traits }), onClose);
              }}
            />
          </ScrollView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  page: { flex: 1, backgroundColor: colors.background },
  screen: { padding: 16, paddingBottom: 32, gap: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photo: { width: '100%', height: 320, borderRadius: 12 },
  small: { width: 72, height: 90, borderRadius: 8 },
  label: { fontSize: 15, fontWeight: '600', color: colors.text },
  text: { fontSize: 16, color: colors.text, flexShrink: 1 },
  muted: { fontSize: 14, lineHeight: 20, color: colors.muted },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    padding: 12,
    minHeight: 44,
    color: colors.text,
  },
}));
