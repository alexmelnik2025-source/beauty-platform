import { StyleSheet } from 'react-native';

export const chipStyles = StyleSheet.create({
  button: {
    minWidth: 44,
    minHeight: 44,
    maxWidth: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedButton: { borderWidth: 2 },
  label: { maxWidth: '100%', textAlign: 'center', includeFontPadding: false },
});
