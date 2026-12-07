import { useState, useCallback } from 'react';
import { StyleSheet, Text } from 'react-native';
import { myDataFileName, type ClientApi, type Locale } from '../api';
import { LanguageRow } from '../LanguageRow';
import type { Dictionary } from '../i18n';
import { saveMyData } from '../myData';
import { errorText } from '../errors';
import { Button, Disclosure, ErrorText, colors } from '../ui';

export function ProfileSettings(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onLocale: (locale: Locale) => void;
  onSignOut: () => Promise<void>;
  onSessionEnded: () => void;
  busy: ReadonlySet<string>;
  runAction: (key: string, action: () => Promise<void>) => Promise<void>;
}) {
  const { api, t, locale, onSessionEnded, busy, runAction } = props;
  // Task 97: "Download my data" (GDPR), as on the site.
  const [downloadError, setDownloadError] = useState<{ cause: unknown } | null>(null);
  const downloadData = useCallback(async () => {
    try {
      const data = await api.exportData();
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
    <Disclosure label={t.visits.profile}>
      <Text style={styles.muted}>{t.visits.downloadDataHint}</Text>
      {downloadError ? <ErrorText>{errorText(downloadError.cause, t)}</ErrorText> : null}
      <Button
        kind="link"
        label={downloadError ? t.retry : t.visits.downloadData}
        busy={busy.has('export')}
        onPress={() => runAction('export', downloadData)}
      />
      {signOutError ? <ErrorText>{errorText(signOutError.cause, t)}</ErrorText> : null}
      <Button
        kind="link"
        label={signOutError ? t.retry : t.visits.signOut}
        a11yLabel={signOutError ? `${t.retry}: ${t.visits.signOut}` : t.visits.signOut}
        busy={busy.has('signOut')}
        onPress={() => runAction('signOut', signOut)}
      />
      <LanguageRow label={t.language} locale={locale} onLocale={props.onLocale} />
    </Disclosure>
  );
}

const styles = StyleSheet.create({ muted: { color: colors.muted, fontSize: 14, lineHeight: 20 } });
