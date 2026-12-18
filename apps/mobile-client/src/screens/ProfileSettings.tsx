import { useId, useState, useCallback, useEffect, useRef } from 'react';
import { Platform, StyleSheet, Switch, Text, View } from 'react-native';
import { myDataFileName, type ClientApi, type Locale } from '../api';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { LanguageRow } from '../LanguageRow';
import type { Dictionary } from '../i18n';
import { saveMyData } from '../myData';
import { errorText } from '../errors';
import { Button, Disclosure, ErrorText, colors, switchTouchTarget } from '../ui';

export function ProfileSettings(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onLocale: (locale: Locale) => void | Promise<void>;
  onSignOut: () => Promise<void>;
  onSessionEnded: () => void;
  busy: ReadonlySet<string>;
  runAction: (key: string, action: () => Promise<void>) => Promise<void>;
}) {
  const { api, t, locale, onSessionEnded, busy, runAction } = props;
  const summaryErrorId = useId();
  const [summary, setSummary] = useState<boolean>();
  const [summaryError, setSummaryError] = useState<{ cause: unknown; next?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const saving = useRef(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let active = true;
    withNetworkTimeout(api.me()).then(
      (person) => {
        if (active) setSummary(person.receiveVisitSummary ?? true);
      },
      (cause) => {
        if (!active) return;
        if (!api.signedIn) onSessionEnded();
        else setSummaryError({ cause });
      },
    );
    return () => {
      active = false;
    };
  }, [api, onSessionEnded, attempt]);

  const summaryMessage = summaryError ? errorText(summaryError.cause, t) : undefined;
  async function toggleSummary(next: boolean) {
    if (summary === undefined || saving.current) return;
    saving.current = true;
    setPending(true);
    setSummaryError(undefined);
    setSummary(next);
    try {
      await withNetworkTimeout(api.setReceiveVisitSummary(next));
    } catch (cause) {
      setSummary(summary);
      if (!api.signedIn) onSessionEnded();
      else setSummaryError({ cause, next });
    } finally {
      saving.current = false;
      setPending(false);
    }
  }
  // Task 97: "Download my data" (GDPR), as on the site.
  const [downloadError, setDownloadError] = useState<{ cause: unknown } | null>(null);
  const downloadData = useCallback(async () => {
    try {
      const data = await withNetworkTimeout(api.exportData());
      await saveMyData(
        JSON.stringify(data, null, 2),
        myDataFileName(data),
        t.visits.downloadDataTitle,
      );
      setDownloadError(null);
    } catch (e) {
      if (!api.signedIn) return onSessionEnded();
      setDownloadError({ cause: e });
    }
  }, [api, t, onSessionEnded]);

  const [signOutError, setSignOutError] = useState<{ cause: unknown } | null>(null);
  async function signOut() {
    try {
      await props.onSignOut();
    } catch (cause) {
      setSignOutError({ cause });
    }
  }

  return (
    <>
      <Disclosure label={t.discovery.settings}>
        <View
          role={summaryMessage ? 'group' : undefined}
          aria-describedby={summaryMessage ? summaryErrorId : undefined}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
        >
          <Text style={{ flex: 1, color: colors.ink }}>{t.visits.receiveVisitSummary}</Text>
          <Switch
            style={switchTouchTarget}
            accessibilityHint={summaryMessage}
            accessibilityLabel={t.visits.receiveVisitSummary}
            accessibilityState={{
              checked: summary ?? true,
              disabled: pending || summary === undefined,
              busy: pending,
            }}
            value={summary ?? true}
            disabled={pending || summary === undefined}
            onValueChange={toggleSummary}
          />
        </View>
        {summaryMessage && <ErrorText nativeID={summaryErrorId}>{summaryMessage}</ErrorText>}
        {summaryError && (
          <Button
            kind="link"
            label={t.retry}
            a11yLabel={`${t.retry}: ${t.visits.receiveVisitSummary}`}
            onPress={() => {
              if (summaryError.next !== undefined) return void toggleSummary(summaryError.next);
              setSummaryError(undefined);
              setAttempt((n) => n + 1);
            }}
          />
        )}
        <Text style={styles.muted}>{t.visits.downloadDataHint}</Text>
        {downloadError ? <ErrorText>{errorText(downloadError.cause, t)}</ErrorText> : null}
        <Button
          kind="link"
          label={downloadError ? t.retry : t.visits.downloadData}
          a11yLabel={
            downloadError && Platform.OS !== 'web'
              ? `${t.retry}: ${t.visits.downloadData}`
              : undefined
          }
          busy={busy.has('export')}
          onPress={() => runAction('export', downloadData)}
        />
      </Disclosure>
      {signOutError ? <ErrorText>{errorText(signOutError.cause, t)}</ErrorText> : null}
      <Button
        kind="link"
        label={signOutError ? t.retry : t.visits.signOut}
        a11yLabel={signOutError ? `${t.retry}: ${t.visits.signOut}` : t.visits.signOut}
        busy={busy.has('signOut')}
        onPress={() => runAction('signOut', signOut)}
      />
      <LanguageRow
        label={t.language}
        locale={locale}
        onLocale={(next) => withNetworkTimeout(Promise.resolve(props.onLocale(next)))}
      />
    </>
  );
}

const styles = StyleSheet.create({ muted: { color: colors.muted, fontSize: 14, lineHeight: 20 } });
