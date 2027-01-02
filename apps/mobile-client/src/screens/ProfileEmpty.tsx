import { useSingleTap } from './profile/useSingleTap';
import { wrapText } from './profile/text';
import { memo, createContext, useContext } from 'react';
import { Text } from 'react-native';
import { Button, colors } from '../ui';
import { useTheme } from '../theme';

export const ProfileCatalogContext = createContext<(() => void) | null>(null);

export const ProfileEmpty = memo(function ProfileEmpty({
  message,
  action,
}: {
  message: string;
  action: string;
}) {
  useTheme();
  const openCatalog = useContext(ProfileCatalogContext);
  const open = useSingleTap(() => openCatalog?.());
  return (
    <>
      {!!message?.trim() && (
        <Text
          role="status"
          aria-live="polite"
          style={{
            ...wrapText,
            color: colors.muted,
            fontSize: 16,
            textAlign: 'center',
            paddingVertical: 12,
          }}
        >
          {message}
        </Text>
      )}
      {openCatalog && !!action?.trim() && <Button kind="secondary" label={action} onPress={open} />}
    </>
  );
});
