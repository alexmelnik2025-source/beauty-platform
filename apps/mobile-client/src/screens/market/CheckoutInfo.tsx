import { useState } from 'react';
import { Text, View } from 'react-native';
import { checkoutCopy, checkoutSellers } from '@beauty/api-client/checkout';
import type { Locale } from '../../api';
import { colors, themedStyles, useBranded } from '../../theme';
import { Button } from '../../ui';

function Rules({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Button
        kind="link"
        label={title + (open ? ' ▾' : ' ▸')}
        a11yLabel={title}
        expanded={open}
        onPress={() => setOpen((value) => !value)}
      />
      {open && <Text style={styles.body}>{text}</Text>}
    </View>
  );
}

export function CheckoutInfo({
  items,
  locale,
}: {
  items: Parameters<typeof checkoutSellers>[0];
  locale: Locale;
}) {
  const w = checkoutCopy[locale];
  const sheet = useBranded(styles);
  return (
    <View style={sheet.box}>
      {checkoutSellers(items).map(({ key, seller, products }) => (
        <View key={key} style={sheet.details}>
          {products && <Text style={sheet.body}>{products}</Text>}
          {seller ? (
            <>
              <Text style={sheet.title}>
                {w.seller} · {seller.legalName}
              </Text>
              <Text style={sheet.body}>
                {w.number} {seller.registrationCountry} {seller.registrationNumber}
              </Text>
              <Text style={sheet.body}>{seller.legalAddress}</Text>
            </>
          ) : (
            <Text style={sheet.body}>{w.missing}</Text>
          )}
        </View>
      ))}
      <Rules title={w.returns} text={w.rules} />
      <Rules title={w.terms} text={w.conditions} />
    </View>
  );
}

const styles = themedStyles(() => ({
  box: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    padding: 12,
    marginTop: 10,
    minWidth: 0,
  },
  details: {
    gap: 3,
    borderBottomWidth: 1,
    borderColor: colors.line,
    paddingBottom: 8,
    marginBottom: 4,
  },
  title: { fontSize: 15, fontWeight: '600', color: colors.ink, overflowWrap: 'anywhere' },
  body: { fontSize: 14, color: colors.muted, overflowWrap: 'anywhere' },
}));
