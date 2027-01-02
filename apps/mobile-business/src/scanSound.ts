import { createAudioPlayer } from 'expo-audio';
import beep from '../assets/scan.wav';

/** A short beep. It mixes with the music of the salon and keeps quiet on a muted phone. */
export function scanSound() {
  const player = createAudioPlayer(beep);
  return {
    play() {
      void player.seekTo(0);
      player.play();
    },
    remove: () => player.remove(),
  };
}
