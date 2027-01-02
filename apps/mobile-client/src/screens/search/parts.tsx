import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { API_URL } from '../../config';
import type { Dictionary } from '../../i18n';
import { hasPhotoUrl } from '../../SalonPhotos';
import { themedStyles } from '../../theme';
import { colors, Pressable } from '../../ui';
import { favoriteLabel } from '../clientAccessibility';

/** A photo in its own frame; without one (or when it does not load) the first letter. */
export function Picture(props: {
  url: string | null;
  name: string;
  size: number;
  round?: boolean;
}) {
  const { url, size } = props;
  const [failed, setFailed] = useState<string | null>(null);
  const shown = hasPhotoUrl(url) && failed !== url;
  return (
    <View
      accessible={false}
      aria-hidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.picture, { width: size, height: size, borderRadius: props.round ? size : 12 }]}
    >
      {shown ? (
        <Image
          accessible={false}
          source={{ uri: API_URL + url }}
          onError={() => setFailed(url)}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <Text
          allowFontScaling={false}
          style={[styles.letter, { fontSize: Math.max(16, size / 4) }]}
        >
          {props.name.trim().slice(0, 1).toUpperCase()}
        </Text>
      )}
    </View>
  );
}

export function Heart(props: {
  saved: boolean;
  name: string;
  t: Dictionary;
  busy: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={favoriteLabel(
        { ...props.t, favorites: { ...props.t.favorites, add: plainAdd(props.t) } },
        props.saved,
        props.name,
      )}
      accessibilityState={{ selected: props.saved, disabled: props.busy }}
      aria-pressed={props.saved}
      disabled={props.busy}
      onPress={props.onPress}
      style={[styles.heart, props.busy && { opacity: 0.5 }]}
    >
      <Text allowFontScaling={false} aria-hidden style={styles.heartSign}>
        {props.saved ? '♥' : '♡'}
      </Text>
    </Pressable>
  );
}

/** "♡ Dodaj do ulubionych" without the sign, which a screen reader would spell out. */
const plainAdd = (t: Dictionary) => t.favorites.add.replace(/^[♡\s]+/, '');

const styles = themedStyles(() => ({
  picture: {
    flexShrink: 0,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.salonPlaceholder,
  },
  letter: { color: colors.ink, fontWeight: '700' },
  heart: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  heartSign: { color: colors.ink, fontSize: 26, lineHeight: 32 },
}));
