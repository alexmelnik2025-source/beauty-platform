import { Platform, type TextStyle } from 'react-native';

// RN Web defaults to pre-wrap, which lets trailing spaces hang outside a line.
// Preserve explicit line breaks and allow long words to fit narrow flex items.
export const wrapText =
  Platform.OS === 'web' ? ({ whiteSpace: 'pre-line', overflowWrap: 'anywhere' } as TextStyle) : {};
