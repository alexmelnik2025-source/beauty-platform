import { Clipboard, Platform, Share } from 'react-native';
import type { ShareTools } from '../share';

/** What this platform can share with: the share sheet on phones, the browser's tools on the web. */
export function shareTools(): ShareTools {
  if (Platform.OS !== 'web') {
    // The link is in the message already (iOS would add `url` a second time).
    return {
      native:
        typeof Share?.share === 'function'
          ? (c) => Share.share({ message: c.message, title: c.title })
          : undefined,
      copy: async (text) => Clipboard.setString(text),
    };
  }
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  // Restricted browsers can deny access to either API even during feature detection.
  const tools: ShareTools = {};
  try {
    if (typeof nav?.share === 'function') tools.webShare = nav.share.bind(nav);
  } catch {
    // Copying may still be available.
  }
  try {
    const clipboard = nav?.clipboard;
    if (typeof clipboard?.writeText === 'function')
      tools.copy = clipboard.writeText.bind(clipboard);
  } catch {
    // The browser share menu may still work.
  }
  return tools;
}
