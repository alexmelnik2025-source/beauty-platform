import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Switch, Text, View } from 'react-native';
import type { BusinessApi, InvibState, Locale } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { themedStyles } from '../theme';
import { Button, colors, switchTouchTarget } from '../ui';
import { ActionError } from './BookingLinkScreen';
import { useScreenLifetime } from './HistoryScreen';
import { invibWords } from './invibWords';
import type { SalonChoice } from './SalonsScreen';

type Props = { api: BusinessApi; salon: SalonChoice; t: Dictionary; locale: Locale };

/** Under a work in "Przykłady prac": what has become of it; the owner and managers let it in. */
export function WorkState(
  props: Props & {
    work: { id: string; state: InvibState; caption: string };
    onApproved: () => void;
  },
) {
  const { api, salon, t, work } = props;
  const words = invibWords[props.locale];
  const [error, setError] = useState('');
  const lifetime = useScreenLifetime(salon, work.id);
  async function approve() {
    const { signal } = lifetime.current!;
    setError('');
    try {
      await api.approveInvib(salon.orgId, salon.locationId, work.id);
      if (!signal.aborted) props.onApproved();
    } catch (e) {
      if (!signal.aborted) setError(errorText(e, t) || t.error.network);
    }
  }
  return (
    <>
      <Text style={styles.muted}>{words[work.state]}</Text>
      {work.state === 'review' && salon.role !== 'staff' ? (
        <Button
          kind="secondary"
          label={words.show}
          a11yLabel={`${words.show} · ${work.caption}`}
          onPress={approve}
        />
      ) : null}
      {error ? <ActionError message={error} t={t} /> : null}
    </>
  );
}

/** The owner's own look at every work before it is shown (off: the client's consent is enough). */
export function ReviewSwitch({ api, salon, t, locale }: Props) {
  const words = invibWords[locale];
  const { orgId, locationId } = salon;
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const load = useCallback(async () => {
    setError('');
    try {
      const { review } = await api.invibSettings(orgId, locationId);
      if (alive.current) setOn(review);
    } catch (e) {
      if (alive.current) setError(errorText(e, t) || t.error.network);
    }
  }, [api, orgId, locationId, t]);
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);
  async function change(next: boolean) {
    setBusy(true);
    setError('');
    try {
      const { review } = await api.setInvibSettings(orgId, locationId, next);
      if (alive.current) setOn(review);
    } catch (e) {
      if (alive.current) setError(errorText(e, t) || t.error.network);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <View style={styles.review}>
      <View style={styles.row}>
        <Text style={styles.text}>{words.check}</Text>
        <Switch
          style={switchTouchTarget}
          accessibilityLabel={words.check}
          disabled={busy || on === null}
          value={on === true}
          onValueChange={(next) => void change(next)}
          trackColor={{ true: colors.accent, false: colors.line }}
          thumbColor={on ? colors.onAccent : colors.knob}
          {...Platform.select({ web: { activeThumbColor: colors.onAccent } })}
        />
      </View>
      {error ? (
        <>
          <ActionError message={error} t={t} />
          {on === null ? (
            <Button kind="secondary" label={t.retry} onPress={() => void load()} />
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  review: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1, fontSize: 16, color: colors.text },
  muted: { fontSize: 14, lineHeight: 20, color: colors.muted },
}));
