import { useState } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { API_URL } from '../../config';
import { hasPhotoUrl } from '../../SalonPhotos';
import { themedStyles, useTheme } from '../../theme';
import { colors, Pressable } from '../../ui';

/** A small photo of a work; opens the work when `onPress` is given. */
export function WorkPhoto(props: {
  url: string;
  label: string;
  style: StyleProp<ViewStyle>;
  onPress?: () => void;
}) {
  useTheme();
  const [failed, setFailed] = useState<string | null>(null);
  const { url, label, onPress } = props;
  const picture =
    hasPhotoUrl(url) && failed !== url ? (
      <Image
        accessible={!onPress}
        accessibilityLabel={onPress ? undefined : label}
        source={{ uri: API_URL + url }}
        resizeMode="cover"
        onError={() => setFailed(url)}
        style={StyleSheet.absoluteFill}
      />
    ) : null;
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.photo, props.style]}
    >
      {picture}
    </Pressable>
  ) : (
    <View style={[styles.photo, props.style]}>{picture}</View>
  );
}

const styles = themedStyles(() => ({
  photo: { overflow: 'hidden', borderRadius: 12, backgroundColor: colors.salonPlaceholder },
}));
