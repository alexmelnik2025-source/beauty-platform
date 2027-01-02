import { Image } from 'react-native';
import { colors } from '../../theme';

import all from './icons/all.png';
import barber from './icons/barber.png';
import hairdresser from './icons/hairdresser.png';
import nails from './icons/nails.png';
import cosmetologist from './icons/cosmetologist.png';
import brows_lashes from './icons/brows_lashes.png';
import makeup from './icons/makeup.png';
import massage from './icons/massage.png';
import location from './icons/location.png';
import search from './icons/search.png';

const images = {
  all,
  barber,
  hairdresser,
  nails,
  cosmetologist,
  brows_lashes,
  makeup,
  massage,
  location,
  search,
};

export function HomeIcon({ name, size = 32 }: { name: keyof typeof images; size?: number }) {
  return (
    <Image
      accessible={false}
      aria-hidden
      source={images[name]}
      // The pictures are black lines: they are repainted only where black cannot be seen.
      style={{ width: size, height: size, ...(colors.dark && { tintColor: colors.ink }) }}
    />
  );
}
