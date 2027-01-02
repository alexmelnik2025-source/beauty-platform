import { memo } from 'react';
import { Image, View } from 'react-native';
import { useLargeText } from '../useLargeText';
import { colors } from '../../ui';
import bonuses from './bonuses.png';
import favorites from './favorites.png';
import language from './language.png';
import summary from './summary.png';
import download from './download.png';
import consents from './consents.png';
import { useTheme } from '../../theme';

const icons = { bonuses, favorites, language, summary, download, consents };
export const ProfileIcon = memo(function ProfileIcon({
  name,
}: {
  name: keyof typeof icons | 'appearance';
}) {
  useTheme();
  const large = useLargeText();
  return (
    <View
      aria-hidden
      style={{ backgroundColor: colors.background, borderRadius: 9, padding: large ? 3 : 7 }}
    >
      {name === 'appearance' ? (
        // Half a page, half a button: drawn, not one more picture.
        <View
          style={{
            width: 16,
            height: 16,
            borderRadius: 8,
            borderWidth: 1.5,
            borderColor: colors.ink,
            overflow: 'hidden',
            alignItems: 'flex-end',
          }}
        >
          <View style={{ width: '50%', height: '100%', backgroundColor: colors.ink }} />
        </View>
      ) : (
        <Image
          accessible={false}
          source={icons[name]}
          style={{
            width: 16,
            height: 16,
            tintColor: name === 'language' ? colors.tabActive : colors.ink,
          }}
        />
      )}
    </View>
  );
});
