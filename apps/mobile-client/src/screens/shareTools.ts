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
  // Restricted browsers can block either API even when reading its methods.
  const tools: ShareTools = {};
  try {
    const share = nav?.share?.bind(nav);
    if (share) {
      tools.webShare = (data) => {
        // Share targets may append the URL to the text themselves.
        const { text, url } = data;
        return share(
          url && text.endsWith(url)
            ? { ...data, text: text.slice(0, -url.length).trimEnd() }
            : data,
        );
      };
    }
  } catch {
    // Copying may still work.
  }
  try {
    const clipboard = nav?.clipboard;
    tools.copy = clipboard?.writeText?.bind(clipboard);
  } catch {
    // The browser share menu may still work.
  }
  return tools;
}
