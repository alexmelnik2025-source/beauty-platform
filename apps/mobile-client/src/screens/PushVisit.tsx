import { useEffect, useEffectEvent, useRef, useState, type ComponentProps } from 'react';
import { ScrollView } from 'react-native';
import { ApiError, type ClientAppointment } from '../api';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { errorText } from '../errors';
import { Button, ErrorText, LoadingCards } from '../ui';
import { useVisitMemory } from '../useVisitMemory';
import { noConnection, visitMemory } from '../visitMemory';
import { OfflineVisit } from './OfflineVisit';
import { VisitScreen } from './VisitScreen';

type Props = Omit<ComponentProps<typeof VisitScreen>, 'visit'> & { id: string };

// VisitScreen reads the nested details together and maps over coupons.
function incompleteDetails(visit: ClientAppointment) {
  const { salon, service, staff, coupons } = visit;
  if ([salon, service, staff, coupons].every((field) => field === undefined)) return false;
  return (
    typeof salon?.name !== 'string' ||
    typeof salon.addressLine !== 'string' ||
    typeof salon.city !== 'string' ||
    typeof service?.name !== 'string' ||
    typeof staff?.displayName !== 'string' ||
    !Array.isArray(coupons) ||
    coupons.some((c) => !c)
  );
}

export function PushVisit(props: Props) {
  return <VisitRequest key={JSON.stringify([props.id, props.api.sessionId])} {...props} />;
}

function VisitRequest({ id, ...props }: Props) {
  const { api, t, onSessionEnded } = props;
  const sessionEnded = useEffectEvent(onSessionEnded);
  const leaving = useRef(false);
  const request = useRef<AbortController | null>(null);
  const [visit, setVisit] = useState<{ api: Props['api']; data: ClientAppointment }>();
  const [error, setError] = useState<{ cause: unknown }>();
  const [attempt, setAttempt] = useState(0);
  const { visits, offline, readAt } = useVisitMemory(api);
  const copy = offline ? visits?.find((saved) => saved.id === id) : undefined;
  // The connection is back: what could not be read is asked for again.
  const [wasOffline, setWasOffline] = useState(offline);
  if (wasOffline !== offline) {
    setWasOffline(offline);
    if (!offline && error && noConnection(error.cause)) setAttempt(attempt + 1);
  }
  useEffect(() => {
    if (leaving.current) return;
    const controller = new AbortController();
    request.current = controller;
    const session = api.sessionId;
    setVisit(undefined);
    setError(undefined);
    withNetworkTimeout(api.appointment(id, controller.signal)).then(
      (result) => {
        if (controller.signal.aborted) return;
        if (!api.signedIn) return sessionEnded();
        if (api.sessionId !== session) return;
        if (typeof result?.id !== 'string' || !result.id.trim() || incompleteDetails(result)) {
          setError({ cause: new ApiError(502, 'Invalid appointment response') });
          return;
        }
        setVisit({ api, data: result });
      },
      (cause) => {
        if (controller.signal.aborted || (api.signedIn && api.sessionId !== session)) return;
        controller.abort();
        if (!api.signedIn || (cause instanceof ApiError && cause.status === 401)) sessionEnded();
        else {
          if (noConnection(cause)) visitMemory(api)?.failed(cause);
          setError({ cause });
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [api, id, attempt]);
  if (visit?.api === api && api.signedIn) return <VisitScreen {...props} visit={visit.data} />;
  if (copy && api.signedIn)
    return (
      <OfflineVisit
        api={api}
        t={t}
        locale={props.locale}
        visit={copy}
        readAt={readAt}
        onBack={() => {
          if (leaving.current) return;
          leaving.current = true;
          request.current?.abort();
          props.onBack();
        }}
        onSessionEnded={onSessionEnded}
      />
    );
  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
      <Button
        kind="link"
        label={t.visit.back}
        onPress={() => {
          if (leaving.current) return;
          leaving.current = true;
          request.current?.abort();
          props.onBack();
        }}
      />
      {error ? (
        <>
          <ErrorText>{errorText(error.cause, t)}</ErrorText>
          {!(error.cause instanceof ApiError && error.cause.status === 404) && (
            <Button
              label={t.retry}
              onPress={() => {
                if (leaving.current) return;
                setError(undefined);
                setAttempt(attempt + 1);
              }}
            />
          )}
        </>
      ) : (
        <LoadingCards label={t.loading} />
      )}
    </ScrollView>
  );
}
