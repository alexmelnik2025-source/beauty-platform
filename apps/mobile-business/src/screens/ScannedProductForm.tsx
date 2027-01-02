import type { ComponentProps } from 'react';
import { Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors } from '../ui';
import { ProductForm } from './ProductForm';

/** "Dodaj produkt" over the screen that scans, so what was counted there stays. */
export default function ScannedProductForm(props: ComponentProps<typeof ProductForm>) {
  return (
    <Modal onRequestClose={props.onCancel}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
        <ProductForm {...props} />
      </SafeAreaView>
    </Modal>
  );
}
