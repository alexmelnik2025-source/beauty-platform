import { useEffect, useEffectEvent, useState } from 'react';
import type { ClientApi, ClientAppointment, Locale } from '../../api';
import type { BookingPreset } from '../../booking';
import { parseInstant } from '../../format';
import type { Dictionary } from '../../i18n';
import { nearestTimes } from '../../nearestTimes';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { pastVisits } from '../../visitHistory';
import { RebookTimes } from '../RebookTimes';
import { visitStaffName } from '../visitCardWords';
import { visitLabels } from '../VisitScreen';

/** The last visit that took place and that its salon takes online again. */
export function lastVisit(items: ClientAppointment[]): ClientAppointment | null {
  return items
    .filter((visit) => visit?.status === 'completed' && visit.bookAgain)
    .reduce<ClientAppointment | null>(
      (last, visit) =>
        last && parseInstant(last.start) >= parseInstant(visit.start) ? last : visit,
      null,
    );
}

/**
 * Without an upcoming visit: the same service and specialist again, with the nearest free times.
 * Nothing is on the screen until the times are known, so the card does not change its size.
 */
export function HomeRebook(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  visible: boolean;
  /** Grows when the visits have changed. */
  version: number;
  onBook: (slug: string, name: string, preset: BookingPreset) => void;
  onSessionEnded: () => void;
}) {
  const { api, t, locale, visible, version } = props;
  const sessionEnded = useEffectEvent(props.onSessionEnded);
  const [history, setHistory] = useState<{ version: number; last: ClientAppointment | null }>();
  const [times, setTimes] = useState<string>();
  const asked = history?.version === version;
  const again = history !== undefined;
  useEffect(() => {
    if (!visible || asked) return;
    let live = true;
    withNetworkTimeout(pastVisits(api, again)).then(
      ({ items }) => {
        if (live) setHistory({ version, last: Array.isArray(items) ? lastVisit(items) : null });
      },
      () => {
        // The card is a shortcut: "My visits" says what went wrong.
        if (live && !api.signedIn) sessionEnded();
      },
    );
    return () => {
      live = false;
    };
  }, [api, visible, asked, again, version]);

  const last = history?.last;
  useEffect(() => {
    if (!visible || !last?.bookAgain) return;
    const { slug, serviceId, staffId } = last.bookAgain;
    if (!staffId) return setTimes('');
    let live = true;
    // A later look at the start screen asks for the times again; RebookTimes reuses the answer.
    nearestTimes(api, { slug, serviceId, staffId, timezone: last.timezone }).then(
      (slots) => live && setTimes(slots.map((slot) => slot.start).join()),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, visible, last]);

  if (!last || times === undefined) return null;
  return (
    <RebookTimes
      key={`${last.id}:${times}`}
      api={api}
      t={t}
      locale={locale}
      visit={last}
      title={visitLabels[locale].again}
      lead={`${last.service.name} · ${visitStaffName(last.staff.displayName, locale)}`}
      other={false}
      onBook={props.onBook}
    />
  );
}
