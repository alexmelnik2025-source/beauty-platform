import { useRef, useState } from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';
import type { Dictionary } from '../i18n';
import { errorText } from '../errors';
import { salonChoiceDetails, salonChoiceName } from './salonChoiceDetails';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { themedStyles } from '../theme';

export type SalonChoice = {
  orgId: string;
  orgName: string;
  role: 'owner' | 'manager' | 'staff';
  locationId: string;
  locationName: string;
  city: string;
  /** ISO 4217: prices of this location are in hundredths of it. */
  currency: string;
  /** ISO 3166: some rules are the country's. */
  country?: string;
};

// A choice object survives a round trip through the salon picker.
const selections = new WeakMap<SalonChoice, number>();

export function salonSelectionKey(salon: SalonChoice): string {
  return String(selections.get(salon) ?? 0);
}

/** The salons this person was invited to (several organizations or several locations). */
export function SalonsScreen(props: {
  t: Dictionary;
  choices: SalonChoice[];
  onChoose: (choice: SalonChoice) => void;
  /** Task 350: "Załóż salon" — shown to a person who has no salon yet. */
  onCreate: () => void;
  onSignOut: () => Promise<void>;
}) {
  const { t } = props;
  const leaving = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');

  function navigate(action: () => void) {
    if (leaving.current) return;
    leaving.current = true;
    action();
  }

  async function signOut() {
    if (leaving.current) return;
    leaving.current = true;
    setSigningOut(true);
    setError('');
    try {
      await props.onSignOut();
    } catch (e) {
      leaving.current = false;
      setSigningOut(false);
      setError(errorText(e, t));
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Heading>{t.salons.title}</Heading>
      {props.choices.length === 0 ? (
        <Card>
          <Text style={styles.name}>{t.salons.ownTitle}</Text>
          <Text style={styles.text}>{t.salons.ownLead}</Text>
          <View style={{ marginTop: 8 }}>
            <Button
              label={t.salons.create}
              disabled={signingOut}
              onPress={() => navigate(props.onCreate)}
            />
          </View>
        </Card>
      ) : null}
      {props.choices.length === 0 ? <Text style={styles.text}>{t.salons.none}</Text> : null}
      {props.choices.map((c) => {
        const name = salonChoiceName(c);
        const details = salonChoiceDetails(c, t.salons.role[c.role]);
        // Native hints can be switched off, leaving same-name branches indistinguishable.
        const title = name || details || c.locationId;
        const subtitle = name ? details : '';
        const label = subtitle && Platform.OS !== 'web' ? `${title} · ${subtitle}` : title;
        const detailsId = `salon-details-${encodeURIComponent(c.orgId)}/${encodeURIComponent(c.locationId)}`;
        return (
          <Pressable
            key={detailsId}
            disabled={signingOut}
            accessibilityState={{ disabled: signingOut }}
            accessibilityRole="button"
            accessibilityLabel={label}
            aria-describedby={subtitle && Platform.OS === 'web' ? detailsId : undefined}
            onPress={() =>
              navigate(() => {
                selections.set(c, (selections.get(c) ?? 0) + 1);
                // The picker unmounts on the first click. A double-click can then
                // hit the date picker at the same position on the calendar.
                if (Platform.OS === 'web') {
                  document.addEventListener(
                    'click',
                    (event) => {
                      if (event.detail === 2) event.stopPropagation();
                    },
                    { capture: true, once: true },
                  );
                }
                props.onChoose(c);
              })
            }
            style={({ pressed }) => [styles.choice, pressed && { opacity: 0.6 }]}
          >
            <Text style={styles.name}>{title}</Text>
            {subtitle ? (
              <Text nativeID={detailsId} style={styles.text}>
                {subtitle}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button kind="link" label={t.signOut} busy={signingOut} onPress={signOut} />
    </ScrollView>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 14 },
  choice: {
    minHeight: 44,
    maxWidth: '100%',
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
    gap: 4,
  },
  name: { maxWidth: '100%', fontSize: 18, fontWeight: '700', color: colors.ink },
  text: { color: colors.muted, fontSize: 15 },
}));
