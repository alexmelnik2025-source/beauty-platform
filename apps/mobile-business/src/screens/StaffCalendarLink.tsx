import { useCallback, useState } from 'react';
import { Text } from 'react-native';
import { staffCalendarWords } from '../../../shared/staffCalendarWords';
import type { BusinessApi, Locale } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { withNetworkTimeout } from '../salonReadCache';
import { useTeamRead } from '../team';
import { Button, Card, colors, Disclosure, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';

export function StaffCalendarLink({
  api,
  salon,
  staffId,
  t,
  locale,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  staffId: string;
  t: Dictionary;
  locale: Locale;
}) {
  const { orgId, locationId } = salon;
  const w = staffCalendarWords[locale];
  const [selected, select] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const {
    data,
    setData,
    error: readError,
    reload,
  } = useTeamRead(
    useCallback(
      () => withNetworkTimeout(api.staffCalendarLink(orgId, locationId, staffId)),
      [api, orgId, locationId, staffId],
    ),
    t,
  );
  const failure = error || readError;
  if (failure)
    return (
      <Card>
        <ErrorText>{failure}</ErrorText>
        <Button
          label={t.day.refresh}
          kind="secondary"
          onPress={async () => {
            setError('');
            select('');
            await reload();
          }}
        />
      </Card>
    );
  if (!data || (!data.linked && !data.choices?.length)) return null;
  const { linked, choices, overlaps } = data;
  async function save() {
    setSaving(true);
    try {
      setData(
        await withNetworkTimeout(
          api.staffCalendarLink(orgId, locationId, staffId, {
            otherStaffId: linked?.id ?? selected,
            linked: !linked,
          }),
        ),
      );
      select('');
    } catch (e) {
      setError(errorText(e, t) || t.error.network);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Card>
      {linked ? (
        <>
          <Text role="status" style={{ color: colors.ink }}>
            {w.title} {linked.locationName} · {linked.displayName}
          </Text>
          {overlaps.length > 0 && (
            <>
              <Text role="heading" aria-level={2} style={{ color: colors.ink }}>
                {w.overlaps} ({data.timezone})
              </Text>
              {overlaps.map(({ start, end }, index) => (
                <Text key={index} style={{ color: colors.ink }}>
                  {start} – {end}
                </Text>
              ))}
            </>
          )}
          <Button kind="link" label={w.unlink} busy={saving} onPress={save} />
        </>
      ) : (
        <Disclosure label={w.title}>
          {choices.map((row) => (
            <Button
              key={row.id}
              kind="secondary"
              label={row.locationName + ' · ' + row.displayName}
              disabled={saving}
              selected={selected === row.id}
              onPress={() => select(row.id)}
            />
          ))}
          {!!selected && <Button label={w.link} busy={saving} onPress={save} />}
        </Disclosure>
      )}
    </Card>
  );
}
