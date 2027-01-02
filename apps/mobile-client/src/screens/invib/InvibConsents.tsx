import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import { ApiError, type ClientApi, type ClientInvibWorks, type Locale } from '../../api';
import { API_URL } from '../../config';
import { errorText } from '../../errors';
import { formatDate } from '../../format';
import { fill, type Dictionary } from '../../i18n';
import { themedStyles, useTheme } from '../../theme';
import { Button, Card, colors, ErrorText, Heading, LoadingCards, Pressable } from '../../ui';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { consentWords } from './consentWords';
import { invibWords } from './invibWords';

type Request = ClientInvibWorks['items'][number];

/**
 * N25: a specialist asks to show a photo of the visit in InVib. Nothing is shown before "Zgadzam
 * się", and the answer can be changed here at any time (Profil → Zgody).
 */
export function InvibConsents(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  /** The request of a notification: it is the only one shown at first. */
  workId?: string;
  onBack: () => void;
  onSessionEnded: () => void;
}) {
  useTheme();
  const { api, t, locale, onSessionEnded } = props;
  const words = consentWords[locale];
  const [items, setItems] = useState<Request[] | null>(null);
  const [failure, setFailure] = useState<unknown>();
  const [openId, setOpenId] = useState(props.workId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(true);
  const failed = useCallback(
    (e: unknown) => {
      if (!api.signedIn || (e instanceof ApiError && e.status === 401)) onSessionEnded();
      return errorText(e, t);
    },
    [api, onSessionEnded, t],
  );
  const load = useCallback(async () => {
    setFailure(undefined);
    try {
      const found = await withNetworkTimeout(api.invibRequests());
      if (active.current) setItems(found.items);
    } catch (e) {
      if (!active.current) return;
      failed(e);
      setFailure(e);
    }
  }, [api, failed]);
  useEffect(() => {
    active.current = true;
    void load();
    return () => {
      active.current = false;
    };
  }, [load]);

  async function answer(request: Request, agree: boolean) {
    setBusy(true);
    setError('');
    try {
      await withNetworkTimeout(api.answerInvib(request.id, agree));
      if (!active.current) return;
      const state = agree ? 'given' : request.state === 'asked' ? 'refused' : 'withdrawn';
      setItems(
        (list) => list?.map((item) => (item.id === request.id ? { ...item, state } : item)) ?? null,
      );
      setOpenId(undefined);
    } catch (e) {
      if (!active.current) return;
      setError(failed(e));
      // The photo was deleted meanwhile: the list says so.
      if (e instanceof ApiError && e.status === 404) void load();
    } finally {
      if (active.current) setBusy(false);
    }
  }

  const open = items?.find(({ id }) => id === openId);
  const back = openId && !props.workId ? () => setOpenId(undefined) : props.onBack;
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.top}>
        <Button kind="link" label={t.salon.back} disabled={busy} onPress={back} />
      </View>
      <Heading>{open ? fill(words.asks, { name: open.specialistName }) : words.title}</Heading>
      {!items && failure === undefined ? <LoadingCards label={t.loading} /> : null}
      {failure !== undefined ? (
        <>
          <ErrorText>{errorText(failure, t)}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={() => void load()} />
        </>
      ) : null}
      {open ? (
        <>
          <Text style={styles.text}>{words.what}</Text>
          <Text style={styles.muted}>{about(open, locale)}</Text>
          <Photo url={open.url} label={words.what} />
          {open.beforeUrl ? (
            <>
              <Text style={styles.name}>{invibWords[locale].before}</Text>
              <Photo url={open.beforeUrl} label={invibWords[locale].before} />
            </>
          ) : null}
          <View style={styles.list}>
            {[words.who, words.anonymous, words.later].map((line) => (
              <Text key={line} style={styles.text}>
                {`\u2022 ${line}`}
              </Text>
            ))}
          </View>
          {open.state === 'asked' ? null : (
            <Text role="status" style={styles.name}>
              {words[open.state]}
            </Text>
          )}
          {error ? <ErrorText>{error}</ErrorText> : null}
          {open.state === 'given' ? (
            <>
              <Button
                kind="secondary"
                label={words.takeBack}
                disabled={busy}
                onPress={() => void answer(open, false)}
              />
              <Text style={styles.muted}>{words.vanish}</Text>
            </>
          ) : (
            <View style={styles.answers}>
              {open.state === 'asked' ? (
                <View style={styles.answer}>
                  <Button
                    kind="secondary"
                    label={words.no}
                    disabled={busy}
                    onPress={() => void answer(open, false)}
                  />
                </View>
              ) : null}
              <View style={styles.answer}>
                <Button
                  label={words.agree}
                  disabled={busy}
                  onPress={() => void answer(open, true)}
                />
              </View>
            </View>
          )}
          <Text style={styles.muted}>{words.free}</Text>
        </>
      ) : items ? (
        <>
          {openId ? (
            <Text role="status" style={styles.text}>
              {words.gone}
            </Text>
          ) : null}
          {items.map((request) => (
            <Pressable
              key={request.id}
              accessibilityRole="button"
              accessibilityLabel={`${request.specialistName}, ${about(request, locale)}, ${words[request.state]}`}
              onPress={() => {
                setError('');
                setOpenId(request.id);
              }}
            >
              <Card>
                <View style={styles.row}>
                  <Image source={{ uri: API_URL + request.url }} style={styles.small} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.name}>{request.specialistName}</Text>
                    <Text style={styles.muted}>{about(request, locale)}</Text>
                    <Text style={styles.text}>{words[request.state]}</Text>
                  </View>
                </View>
              </Card>
            </Pressable>
          ))}
          {items.length || openId ? null : <Text style={styles.text}>{words.none}</Text>}
        </>
      ) : null}
    </ScrollView>
  );
}

/** For the client only: which visit it was. */
const about = (request: Request, locale: Locale) =>
  [
    request.salonName,
    request.serviceName,
    formatDate(`${request.visitDate}T12:00:00Z`, 'UTC', locale),
  ].join(' · ');

function Photo({ url, label }: { url: string; label: string }) {
  return (
    <Image
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      source={{ uri: API_URL + url }}
      resizeMode="contain"
      style={styles.photo}
    />
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 20, paddingBottom: 32, gap: 14 },
  top: { flexDirection: 'row', marginLeft: -8 },
  photo: { width: '100%', height: 340, borderRadius: 16, backgroundColor: colors.soft },
  small: { width: 64, height: 80, borderRadius: 10, backgroundColor: colors.soft },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  list: { gap: 6 },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  text: { fontSize: 15, lineHeight: 21, color: colors.ink },
  muted: { fontSize: 14, lineHeight: 20, color: colors.muted },
  answers: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  answer: { flexGrow: 1, minWidth: 120 },
}));
