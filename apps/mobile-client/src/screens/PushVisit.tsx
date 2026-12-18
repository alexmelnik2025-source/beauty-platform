import { useEffect, useState, type ComponentProps } from 'react';
import { View } from 'react-native';
import { ApiError, type ClientAppointment } from '../api';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { errorText } from '../errors';
import { Button, ErrorText, LoadingCards } from '../ui';
import { VisitScreen } from './VisitScreen';

export function PushVisit({
  id,
  ...props
}: Omit<ComponentProps<typeof VisitScreen>, 'visit'> & { id: string }) {
  const { api, t, onSessionEnded } = props;
  const [visit, setVisit] = useState<ClientAppointment>();
  const [error, setError] = useState<{ cause: unknown }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    withNetworkTimeout(api.appointment(id)).then(
      (result) => {
        if (active) setVisit(result);
      },
      (cause) => {
        if (!active) return;
        if (!api.signedIn) onSessionEnded();
        else setError({ cause });
      },
    );
    return () => {
      active = false;
    };
  }, [api, id, attempt, onSessionEnded]);
  if (visit) return <VisitScreen {...props} visit={visit} />;
  return (
    <View style={{ padding: 20, gap: 12 }}>
      <Button kind="link" label={t.visit.back} onPress={props.onBack} />
      {error ? (
        <>
          <ErrorText>{errorText(error.cause, t)}</ErrorText>
          {!(error.cause instanceof ApiError && error.cause.status === 404) && (
            <Button
              label={t.retry}
              onPress={() => {
                setError(undefined);
                setAttempt((n) => n + 1);
              }}
            />
          )}
        </>
      ) : (
        <LoadingCards label={t.loading} />
      )}
    </View>
  );
}
