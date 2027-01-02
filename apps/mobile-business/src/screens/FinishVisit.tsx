import { useEffect, useState } from 'react';
import { Image, Modal, Switch, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  ApiError,
  type AppointmentDetail,
  type BusinessApi,
  type LastVisit,
  type Locale,
  type ResultPhotoList,
} from '../api';
import { dateIn } from '../clients';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { FormField } from '../formFields';
import type { Dictionary } from '../i18n';
import { uploadErrorText } from '../salonPhotos';
import { visitSaleProducts, type VisitSaleProduct } from '../stock';
import { themedStyles } from '../theme';
import { Button, Card, colors, ErrorText, Heading, switchTouchTarget } from '../ui';
import { hasVisibleText } from '../wishes';
import { ActionError } from './BookingLinkScreen';
import { finishWords } from './finishWords';
import { useScreenLifetime } from './HistoryScreen';
import { PhotoButtons } from './InvibWork';
import { ProductPickerSheet } from './ProductPickerSheet';
import type { SalonChoice } from './SalonsScreen';
import { usedProductsWords } from './usedProductsWords';
import { VisitActionLayout } from './VisitActionLayout';

const MAX_PHOTOS = 6;
const MAX_NOTE = 500;

/** The note of the last visit joins what is already written and never replaces it. */
export function withLastNote(typed: string, last: string | null): string {
  const text = typed.trim();
  if (!hasVisibleText(last) || text.includes(last.trim())) return typed;
  return (text ? `${text}\n${last.trim()}` : last.trim()).slice(0, MAX_NOTE);
}

/**
 * N10: after the payment, and until the end of the day from the card of the visit — photos of the
 * result, a note, "Jak ostatnio" and the products used. All of it may be skipped. A photo needs the
 * client's consent and is stored at once; the rest is saved by "Zakończ".
 */
export function FinishVisit(props: {
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  locale: Locale;
  timeZone: string;
  visit: AppointmentDetail;
  draftKey: string;
  onVisit: (visit: AppointmentDetail) => void;
  onClose: () => void;
}) {
  const { api, salon, t, locale, visit } = props;
  const words = finishWords[locale];
  const usedWords = usedProductsWords[locale];
  const path = [salon.orgId, salon.locationId, visit.id] as const;
  const [orgId, locationId, id] = path;
  const [last, setLast] = useState<LastVisit['lastVisit']>(null);
  const [photos, setPhotos] = useState<ResultPhotoList['items'] | null>(null);
  const [products, setProducts] = useState<VisitSaleProduct[]>([]);
  /** What the server has; the difference with `used` is saved at the end. */
  const [marked, setMarked] = useState<string[] | null>(null);
  const [used, setUsed] = useState<string[]>([]);
  const [failure, setFailure] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [consent, setConsent] = useState(false);
  const [label, setLabel] = useState<'before' | 'after'>('after');
  const [note, setNote, clearNote] = useFormDraft(props.draftKey, visit.note ?? '');
  /** A colleague's client without the right to the notes: the server refuses them. */
  const [notes, setNotes] = useState(true);
  const [repeated, setRepeated] = useState(false);
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState('');
  const lifetime = useScreenLifetime(salon, id);

  useEffect(() => {
    let active = true;
    const keep = <T,>(read: Promise<T>, use: (value: T) => void) =>
      read.then(
        (value) => active && use(value),
        (e: unknown) => {
          // Not for this person: the rest of the screen still works.
          if (active && !(e instanceof ApiError && [403, 404].includes(e.status))) setFailure(e);
        },
      );
    setFailure(null);
    void keep(
      api.lastVisit(orgId, locationId, id).catch((e: unknown) => {
        if (active && e instanceof ApiError && e.status === 403) setNotes(false);
        throw e;
      }),
      (answer) => setLast(answer.lastVisit ?? null),
    );
    void keep(api.resultPhotos(orgId, locationId, id), ({ items }) => setPhotos(items ?? []));
    void keep(
      Promise.all([api.products(orgId, locationId), api.productSales(orgId, locationId, id)]),
      ([list, sales]) => {
        setProducts(visitSaleProducts(list));
        setMarked(sales.usedProductIds ?? []);
        setUsed(sales.usedProductIds ?? []);
      },
    );
    return () => {
      active = false;
    };
  }, [api, orgId, locationId, id, attempt]);

  const busy = sending || photoBusy;
  const known = new Set(products.map((product) => product.id));
  const lastUsed = (last?.usedProducts ?? []).map((p) => p.id).filter((p) => known.has(p));
  const chips = products.filter(
    (p) => used.includes(p.id) || marked?.includes(p.id) || lastUsed.includes(p.id),
  );
  const toggle = (product: string) =>
    setUsed((now) =>
      now.includes(product) ? now.filter((p) => p !== product) : [...now, product],
    );

  function skip() {
    if (busy) return;
    clearNote();
    props.onClose();
  }

  async function finish() {
    const { signal } = lifetime.current!;
    setSending(true);
    setError('');
    try {
      let saved = marked ?? [];
      for (const product of new Set([...saved, ...used])) {
        const now = used.includes(product);
        if (marked === null || saved.includes(product) === now) continue;
        const answer = await api.setUsedProduct(...path, product, now);
        saved = answer.usedProductIds ?? [];
        if (signal.aborted) return;
        setMarked(saved);
      }
      const text = note.trim() || null;
      if (notes && text !== (visit.note ?? null)) {
        const updated = await api.setVisitNote(...path, visit.version, text);
        if (signal.aborted) return;
        props.onVisit(updated);
      }
      clearNote();
      props.onClose();
    } catch (e) {
      if (signal.aborted) return;
      if (!(e instanceof ApiError && e.code === 'VERSION_CONFLICT')) {
        setError(errorText(e, t) || t.error.network);
        return;
      }
      setError(t.visit.conflict);
      // A colleague changed the visit meanwhile: their note stays above this one.
      const fresh = await api.appointment(...path).catch(() => null);
      if (signal.aborted || !fresh) return;
      if (fresh.note && fresh.note !== visit.note && !note.includes(fresh.note))
        setNote(`${fresh.note}\n${note}`.trim().slice(0, MAX_NOTE));
      props.onVisit(fresh);
    } finally {
      if (!signal.aborted) setSending(false);
    }
  }

  return (
    <Modal visible onRequestClose={skip}>
      <SafeAreaProvider>
        <SafeAreaView style={styles.page}>
          <VisitActionLayout
            contentStyle={styles.screen}
            error={error ? <ActionError message={error} t={t} /> : null}
            action={
              <View style={styles.row}>
                <View style={styles.half}>
                  <Button kind="link" label={words.skip} disabled={busy} onPress={skip} />
                </View>
                <View style={styles.half}>
                  <Button label={words.finish} busy={sending} disabled={busy} onPress={finish} />
                </View>
              </View>
            }
          >
            <Heading>{words.title}</Heading>
            <Text style={styles.muted}>
              {[
                visit.customer?.name,
                visit.service.name,
                visit.priceGrosze === null
                  ? null
                  : formatPrice(
                      visit.priceGrosze - (visit.discountGrosze ?? 0),
                      salon.currency,
                      locale,
                    ),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {failure ? (
              <View style={{ gap: 8 }}>
                <ErrorText>{errorText(failure, t) || t.error.network}</ErrorText>
                <Button kind="secondary" label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
              </View>
            ) : null}
            {last && (last.note || lastUsed.length) ? (
              <Button
                kind="secondary"
                label={`${repeated ? '✓' : '↻'} ${words.asLast} · ${dateIn(last.start, props.timeZone, locale)}`}
                a11yLabel={words.asLast}
                selected={repeated}
                disabled={repeated || busy}
                onPress={() => {
                  setNote((typed) => withLastNote(typed, last.note));
                  setUsed((now) => [...new Set([...now, ...lastUsed])]);
                  setRepeated(true);
                }}
              />
            ) : null}
            {photos ? (
              <Card>
                <View style={{ gap: 10 }}>
                  <Text role="heading" style={styles.label}>
                    {words.photos} · {photos.length}/{MAX_PHOTOS}
                  </Text>
                  <Text style={styles.muted}>{words.private}</Text>
                  {photos.length ? (
                    <View style={styles.chips}>
                      {photos.map((photo, i) => (
                        <View key={photo.id} style={{ gap: 2 }}>
                          <Image
                            source={{ uri: api.absoluteUrl(photo.url) }}
                            accessibilityLabel={`${words[photo.label]} ${i + 1}`}
                            style={styles.photo}
                          />
                          <Text aria-hidden style={styles.muted}>
                            {words[photo.label]}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  {photos.length < MAX_PHOTOS ? (
                    <>
                      <View style={styles.consent}>
                        <Text style={styles.consentText}>{words.consent}</Text>
                        <Switch
                          accessibilityLabel={words.consent}
                          style={switchTouchTarget}
                          value={consent}
                          disabled={busy}
                          onValueChange={setConsent}
                        />
                      </View>
                      {consent ? (
                        <>
                          <View style={styles.chips}>
                            {(['before', 'after'] as const).map((kind) => (
                              <Button
                                key={kind}
                                kind={label === kind ? 'primary' : 'secondary'}
                                compact
                                label={words[kind]}
                                selected={label === kind}
                                disabled={busy}
                                onPress={() => setLabel(kind)}
                              />
                            ))}
                          </View>
                          <PhotoButtons
                            t={t}
                            locale={locale}
                            salon={salon}
                            quiet
                            disabled={busy}
                            onBusy={setPhotoBusy}
                            problem={(e) =>
                              e instanceof ApiError && e.code === 'RESULT_PHOTOS_UNAVAILABLE'
                                ? words.closed
                                : uploadErrorText(e, t)
                            }
                            save={async (file) => {
                              const photo = await api.addResultPhoto(...path, label, file);
                              setPhotos((now) => [
                                ...(now ?? []).filter((p) => p.id !== photo.id),
                                photo,
                              ]);
                            }}
                          />
                        </>
                      ) : null}
                    </>
                  ) : null}
                </View>
              </Card>
            ) : null}
            {notes ? (
              <Card>
                <View style={{ gap: 8 }}>
                  <Text style={styles.label}>{t.visit.note}</Text>
                  <FormField
                    accessibilityLabel={t.visit.note}
                    value={note}
                    multiline
                    maxLength={MAX_NOTE}
                    editable={!sending}
                    onChangeText={setNote}
                    style={styles.input}
                  />
                </View>
              </Card>
            ) : null}
            {marked && products.length ? (
              <View style={{ gap: 8 }}>
                <Text role="heading" style={styles.label}>
                  {usedWords.title}
                </Text>
                <View style={styles.chips}>
                  {chips.map((product) => {
                    const on = used.includes(product.id);
                    return (
                      <Button
                        key={product.id}
                        kind={on ? 'primary' : 'secondary'}
                        compact
                        label={on ? `✓ ${product.name}` : product.name}
                        a11yLabel={product.name}
                        selected={on}
                        disabled={busy}
                        onPress={() => toggle(product.id)}
                      />
                    );
                  })}
                  <Button
                    kind="secondary"
                    compact
                    label={`+ ${words.other}`}
                    a11yLabel={`${usedWords.title}: ${words.other}`}
                    disabled={busy}
                    onPress={() => setPicking(true)}
                  />
                </View>
              </View>
            ) : null}
            <Text style={styles.muted}>{words.later}</Text>
          </VisitActionLayout>
          {picking ? (
            <ProductPickerSheet
              locale={locale}
              api={api}
              salon={salon}
              t={t}
              products={products}
              usedIds={used}
              editable
              busy={false}
              error=""
              money={(grosze) => formatPrice(grosze, salon.currency, locale)}
              onClose={() => setPicking(false)}
              onAdd={(ids, removed = []) => {
                setUsed((now) =>
                  [...new Set([...now, ...ids])].filter((p) => !removed.includes(p)),
                );
                setPicking(false);
              }}
            />
          ) : null}
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  page: { flex: 1, backgroundColor: colors.background },
  screen: { flexGrow: 1, backgroundColor: colors.background, padding: 16, gap: 12 },
  row: { flexDirection: 'row', gap: 8 },
  half: { flexGrow: 1, flexShrink: 1, flexBasis: 130 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  consent: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  consentText: { flex: 1, minWidth: 0, fontSize: 16, color: colors.ink },
  photo: { width: 96, height: 120, borderRadius: 10, backgroundColor: colors.line },
  label: { fontSize: 17, fontWeight: '700', color: colors.ink },
  muted: { fontSize: 15, color: colors.muted },
  input: {
    minHeight: 88,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
}));
