import * as ImagePicker from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Image, Text, View } from 'react-native';
import { ApiError, type Locale } from '../api';
import { errorText } from '../errors';
import { formatPrice, salonTag } from '../format';
import { fill, type Dictionary } from '../i18n';
import { themedStyles, useTheme } from '../theme';
import { Button, Card, colors, ErrorText, FieldInput, Heading, Pressable } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { photoType, readWishPhoto, selectedWishPhotos } from '../wishes';
import {
  cancelOrder,
  MAX_RETURN_PHOTOS,
  type OrderReturn as Claim,
  type OrderReturns,
  type ReturnKind,
  readReturns,
  returnLines,
  returnRequestId,
  sendReturn,
  sendReturnPhoto,
  stepsDone,
} from './orderReturns';
import { orderReturnWords } from './orderReturnWords';
import type { Ticket } from './pickupOrder';
import { wrapText } from './profile/text';

const KINDS: ReturnKind[] = ['withdrawal', 'damaged', 'wrong_item', 'complaint'];
const STALE = ['WITHDRAWAL_EXPIRED', 'INVALID_RETURN', 'INVALID_ORDER_STATUS', 'NOT_FOUND'];
const DESCRIPTION_MAX = 2000;

/** "12 stycznia" — the last day of the withdrawal, a salon-local date. */
function dayText(date: string, locale: Locale, timeZone: string) {
  const day = new Date(date + 'T00:00:00Z');
  if (Number.isNaN(day.getTime())) return '—';
  return new Intl.DateTimeFormat(salonTag(locale, timeZone), {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
  }).format(day);
}

/** N50 "Anuluj lub zwróć": market-10-posle-pokupki.png, the third screen. */
export function OrderReturn({
  order,
  t,
  locale,
  onChange,
  onClose,
}: {
  order: Ticket;
  t: Dictionary;
  locale: Locale;
  onChange: (order: Ticket) => void;
  onClose: () => void;
}) {
  useTheme();
  const w = orderReturnWords[locale];
  const [state, setState] = useState<OrderReturns>();
  const [failure, fail] = useState('');
  const [attempt, reload] = useState(0);
  const [kind, setKind] = useState<ReturnKind>();
  const [chosen, choose] = useState<Record<string, number>>({});
  const [description, describe] = useState('');
  const [missing, setMissing] = useState(false);
  const [photos, setPhotos] = useState<ImagePicker.ImagePickerAsset[]>([]);
  const [busy, setBusy] = useState(false);
  const running = useRef<AbortController | null>(null);
  // One request id for one set of answers: a repeat after a lost reply never makes a second claim.
  const sent = useRef<{ answers: string; requestId: string } | null>(null);
  const words = useRef(t);
  useEffect(() => {
    words.current = t;
  }, [t]);
  useEffect(() => () => running.current?.abort(), []);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close.current();
      return true;
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    const read = new AbortController();
    withNetworkTimeout(readReturns(order.id, read.signal)).then(
      (result) => !read.signal.aborted && setState(result),
      (error: unknown) => {
        if (!read.signal.aborted) fail(errorText(error, words.current));
      },
    );
    return () => read.abort();
  }, [order.id, attempt]);

  const asking = state?.canComplain;
  const inTransit = state?.status === 'shipped';
  // A parcel refused at the door goes back whole.
  const whole = inTransit && kind === 'withdrawal';
  const free = state?.items.filter((item) => item.remaining > 0) ?? [];
  const lines = returnLines(free, whole ? {} : chosen);

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (running.current) return;
    const request = new AbortController();
    running.current = request;
    setBusy(true);
    fail('');
    try {
      await action(request.signal);
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof ApiError && error.code && STALE.includes(error.code)) {
        sent.current = null;
        setKind(undefined);
        reload((n) => n + 1);
        fail(w.changed);
      } else fail(errorText(error, t));
    } finally {
      if (running.current === request) running.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  const cancel = () =>
    run(async (signal) => {
      const result = await withNetworkTimeout(cancelOrder(order.id, signal));
      if (signal.aborted) return;
      setState(result);
      onChange({ ...order, status: 'cancelled' });
    });

  async function pick(places: number) {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: places > 1,
      selectionLimit: places,
      quality: 0.6,
    }).catch(() => null);
    if (!picked) {
      fail(t.wishStep.photosNoAccess);
      return [];
    }
    return selectedWishPhotos(picked, places);
  }

  /** The claim is already saved, so photos that fail are added again from its card. */
  async function upload(claim: Claim, assets: ImagePicker.ImagePickerAsset[], signal: AbortSignal) {
    const places = [1, 2, 3, 4].filter((slot) => !claim.photoSlots.includes(slot));
    try {
      for (const [index, asset] of assets.slice(0, places.length).entries()) {
        const blob = await readWishPhoto(asset, signal);
        await withNetworkTimeout(
          sendReturnPhoto(
            claim,
            places[index]!,
            blob,
            photoType(asset.mimeType, blob.type),
            signal,
          ),
        );
      }
    } catch (error) {
      if (signal.aborted) return;
      const { photosTooLarge, photosBadType } = t.wishStep;
      const status = error instanceof ApiError ? error.status : 0;
      const reason =
        status === 413 ? ' ' + photosTooLarge : status === 415 ? ' ' + photosBadType : '';
      fail(w.photoFailed + reason);
    }
  }

  const refresh = async (signal: AbortSignal) => {
    const result = await withNetworkTimeout(readReturns(order.id, signal));
    if (!signal.aborted) setState(result);
  };

  function send() {
    if (!kind || !lines.length) return;
    const text = description.trim();
    if (kind !== 'withdrawal' && !text) {
      setMissing(true);
      return;
    }
    const body = { kind, items: lines, ...(kind !== 'withdrawal' && { description: text }) };
    const answers = JSON.stringify(body);
    void run(async (signal) => {
      if (sent.current?.answers !== answers)
        sent.current = { answers, requestId: returnRequestId() };
      const { requestId } = sent.current;
      const claim = await withNetworkTimeout(sendReturn(order.id, { ...body, requestId }, signal));
      if (signal.aborted) return;
      sent.current = null;
      if (kind !== 'withdrawal') await upload(claim, photos, signal);
      if (signal.aborted) return;
      setKind(undefined);
      choose({});
      describe('');
      setPhotos([]);
      // The claim must appear even when this read fails.
      setState((old) => old && { ...old, returns: [...old.returns, claim], canComplain: false });
      await refresh(signal);
    });
  }

  const price = (amount: number) => formatPrice(amount, order.currency, locale);
  const deadline = state?.withdrawalThrough
    ? dayText(state.withdrawalThrough, locale, state.timezone)
    : null;
  const titles: Record<ReturnKind, [string, string?]> = {
    withdrawal: [
      w.give,
      !deadline ? w.transit : fill(state?.canWithdraw ? w.until : w.expired, { date: deadline }),
    ],
    damaged: [w.damaged, w.damagedHint],
    wrong_item: [w.wrong],
    complaint: [w.fault, w.faultHint],
  };
  const salon = order.salonName?.trim();

  /** The way of one request; the refund step is not for a parcel nobody has paid for. */
  function steps(way: ReturnKind, done: number) {
    const rows = [
      [w.send, w.sendHint],
      ...(way === 'withdrawal' ? [] : [[w.answer, w.answerHint]]),
      [w.bring, [w.bringHint, salon, order.salonAddress].filter(Boolean).join(' · ')],
      ...(inTransit
        ? []
        : [[w.money, fill(w.moneyHint, { salon: salon ?? '' }).replace(/^ · /, '')]]),
    ];
    return (
      <View style={{ gap: 12 }}>
        <Text role="heading" aria-level={2} style={s.bold}>
          {w.how}
        </Text>
        {rows.map(([title, hint], index) => (
          <View key={title} style={s.line} accessible>
            <View style={[s.number, index < done && { backgroundColor: colors.accent }]}>
              <Text style={[s.bold, index < done && { color: colors.onAccent }]}>
                {index < done ? '✓' : index + 1}
              </Text>
            </View>
            <View style={s.grow}>
              <Text style={s.bold}>{title}</Text>
              <Text style={s.muted}>{hint}</Text>
            </View>
          </View>
        ))}
      </View>
    );
  }

  function claimCard(claim: Claim) {
    const status = {
      submitted: w.waiting,
      accepted: w.accepted,
      received: w.received,
      refunded: fill(w.refunded, { amount: price(claim.refundGrosze ?? 0) }),
      rejected: w.rejected,
    }[claim.status];
    const names = claim.items.map(
      (line) =>
        (state?.items.find((item) => item.orderItemId === line.orderItemId)?.name ?? '—') +
        ' × ' +
        line.quantity,
    );
    const places = MAX_RETURN_PHOTOS - claim.photoSlots.length;
    return (
      <Card key={claim.id}>
        <Text style={s.bold}>{titles[claim.kind][0]}</Text>
        <Text style={s.muted}>{names.join(', ')}</Text>
        <Text
          role="status"
          style={[
            s.bold,
            claim.status === 'rejected' && { color: colors.danger },
            claim.status === 'refunded' && { color: colors.success },
          ]}
        >
          {status}
        </Text>
        {!!claim.rejectionReason && <Text style={s.plain}>{claim.rejectionReason}</Text>}
        {claim.status !== 'rejected' && steps(claim.kind, stepsDone(claim))}
        {claim.kind !== 'withdrawal' && claim.status === 'submitted' && (
          <>
            <Text style={s.muted}>
              {w.photos}: {claim.photoSlots.length}
            </Text>
            {places > 0 && (
              <Button
                kind="secondary"
                busy={busy}
                label={t.wishStep.photosAdd}
                onPress={() =>
                  void run(async (signal) => {
                    const assets = await pick(places);
                    if (signal.aborted || !assets.length) return;
                    await upload(claim, assets, signal);
                    if (!signal.aborted) await refresh(signal);
                  })
                }
              />
            )}
          </>
        )}
      </Card>
    );
  }

  return (
    <View style={{ gap: 14 }}>
      <View style={{ alignItems: 'flex-start' }}>
        <Button kind="link" label={'‹ ' + w.back} a11yLabel={w.back} onPress={onClose} />
      </View>
      <Heading>{asking && !state.returns.length ? w.title : w.open}</Heading>
      {!state && !failure && (
        <Text role="status" style={s.plain}>
          {t.loading}
        </Text>
      )}
      {state?.status === 'cancelled' && (
        <Text role="status" style={s.plain}>
          {w.cancelled}
        </Text>
      )}
      {state?.canCancel && (
        <>
          <Text style={s.plain}>{w.notSent}</Text>
          <Button label={w.cancel} busy={busy} onPress={() => void cancel()} />
        </>
      )}
      {!!state?.returns.length && (
        <Text role="heading" aria-level={2} style={s.bold}>
          {w.mine}
        </Text>
      )}
      {state?.returns.map(claimCard)}
      {asking && (
        <>
          {!!state.returns.length && (
            <Text role="heading" aria-level={2} style={s.bold}>
              {w.title}
            </Text>
          )}
          <View role="radiogroup" accessibilityLabel={w.title} style={{ gap: 10 }}>
            {KINDS.map((value) => {
              const [title, hint] = titles[value];
              const selected = kind === value;
              const disabled = busy || (value === 'withdrawal' && !state.canWithdraw);
              return (
                <Pressable
                  key={value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled }}
                  aria-checked={selected}
                  accessibilityLabel={[title, hint].filter(Boolean).join(', ')}
                  disabled={disabled}
                  onPress={() => {
                    setKind(value);
                    setMissing(false);
                  }}
                  style={[s.option, selected && { borderColor: colors.accent }]}
                >
                  <View
                    style={[s.radio, selected && { borderColor: colors.accent, borderWidth: 7 }]}
                  />
                  <View style={s.grow}>
                    <Text style={s.bold}>{title}</Text>
                    {!!hint && <Text style={s.muted}>{hint}</Text>}
                  </View>
                </Pressable>
              );
            })}
          </View>
          {kind && !whole && (free.length > 1 || free[0]!.remaining > 1) && (
            <Card>
              <Text style={s.bold}>{w.items}</Text>
              {free.map((item) => {
                const quantity = Math.min(
                  item.remaining,
                  chosen[item.orderItemId] ?? item.remaining,
                );
                const change = (next: number) => choose({ ...chosen, [item.orderItemId]: next });
                return (
                  <View key={item.orderItemId} style={s.product}>
                    <Text style={[s.plain, s.name]}>{item.name}</Text>
                    <View style={s.line}>
                      <Button
                        kind="secondary"
                        label="−"
                        a11yLabel={w.fewer + ': ' + item.name}
                        disabled={busy || quantity === 0}
                        onPress={() => change(quantity - 1)}
                      />
                      <Text
                        aria-live="polite"
                        accessibilityLabel={item.name + ': ' + quantity}
                        style={[s.bold, { minWidth: 24, textAlign: 'center' }]}
                      >
                        {quantity}
                      </Text>
                      <Button
                        kind="secondary"
                        label="+"
                        a11yLabel={w.more + ': ' + item.name}
                        disabled={busy || quantity === item.remaining}
                        onPress={() => change(quantity + 1)}
                      />
                    </View>
                  </View>
                );
              })}
            </Card>
          )}
          {kind && kind !== 'withdrawal' && (
            <Card>
              <Text style={s.bold}>{w.describe}</Text>
              <FieldInput
                accessibilityLabel={w.describe}
                multiline
                maxLength={DESCRIPTION_MAX}
                editable={!busy}
                value={description}
                error={missing ? w.describeError : undefined}
                onChangeText={(text) => {
                  describe(text);
                  setMissing(false);
                }}
                style={s.input}
              />
              <Text style={s.bold}>{w.photos}</Text>
              {!!photos.length && (
                <View style={s.photos}>
                  {photos.map((photo, index) => (
                    <View key={photo.uri} style={{ maxWidth: '100%', alignItems: 'center' }}>
                      <Image
                        source={{ uri: photo.uri }}
                        accessibilityLabel={fill(t.wishStep.photoAlt, { n: String(index + 1) })}
                        style={s.photo}
                      />
                      <Button
                        kind="link"
                        disabled={busy}
                        label={t.wishStep.photosRemove}
                        a11yLabel={t.wishStep.photosRemove + ' ' + (index + 1)}
                        onPress={() => setPhotos(photos.filter((other) => other !== photo))}
                      />
                    </View>
                  ))}
                </View>
              )}
              {photos.length < MAX_RETURN_PHOTOS && (
                <Button
                  kind="secondary"
                  disabled={busy}
                  label={t.wishStep.photosAdd}
                  onPress={() => {
                    fail('');
                    void pick(MAX_RETURN_PHOTOS - photos.length).then((added) =>
                      setPhotos((old) =>
                        [
                          ...old,
                          ...added.filter((asset) => !old.some(({ uri }) => uri === asset.uri)),
                        ].slice(0, MAX_RETURN_PHOTOS),
                      ),
                    );
                  }}
                />
              )}
            </Card>
          )}
          {steps(kind ?? 'withdrawal', 0)}
          {(kind ?? 'withdrawal') === 'withdrawal' && (
            <Text style={[s.plain, s.note]}>{w.hygiene}</Text>
          )}
          <Button
            busy={busy}
            disabled={!kind || !lines.length}
            label={kind && kind !== 'withdrawal' ? w.report : w.withdraw}
            onPress={send}
          />
        </>
      )}
      {state &&
        state.status !== 'cancelled' &&
        !state.canCancel &&
        !state.canComplain &&
        !state.returns.length && <Text style={s.plain}>{w.nothing}</Text>}
      {!!failure && <ErrorText>{failure}</ErrorText>}
      {!state && !!failure && (
        <Button
          kind="secondary"
          label={t.retry}
          onPress={() => {
            fail('');
            reload((n) => n + 1);
          }}
        />
      )}
    </View>
  );
}

const s = themedStyles(() => ({
  bold: { ...wrapText, fontWeight: '700', color: colors.ink, fontSize: 16 },
  plain: { ...wrapText, color: colors.plain, fontSize: 15 },
  muted: { ...wrapText, color: colors.muted, fontSize: 14 },
  grow: { flex: 1, gap: 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  number: {
    minWidth: 32,
    minHeight: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.soft,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderWidth: 2,
    borderColor: colors.line,
    borderRadius: 16,
    backgroundColor: colors.card,
  },
  radio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.muted,
  },
  product: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  name: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
  input: {
    minHeight: 96,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 12,
    color: colors.ink,
    backgroundColor: colors.background,
    textAlignVertical: 'top',
    fontSize: 16,
  },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photo: { width: 72, height: 90, borderRadius: 10, backgroundColor: colors.line },
  note: { backgroundColor: colors.warningSurface, borderRadius: 14, padding: 14 },
}));
