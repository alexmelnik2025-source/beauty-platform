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
export const ProfileIcon = memo(function ProfileIcon({ name }: { name: keyof typeof icons }) {
  useTheme();
  const large = useLargeText();
  return (
    <View
      aria-hidden
      style={{ backgroundColor: colors.background, borderRadius: 9, padding: large ? 3 : 7 }}
    >
      <Image
        accessible={false}
        source={icons[name]}
        style={{
          width: 16,
          height: 16,
          tintColor: name === 'language' ? colors.tabActive : colors.ink,
        }}
      />
    </View>
  );
});
