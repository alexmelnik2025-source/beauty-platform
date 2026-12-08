import { useState, type ReactNode } from 'react';
import { Button } from '../ui';

export function LoyaltyDisclosure({ label, children }: { label: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <Button
        kind="secondary"
        expanded={expanded}
        label={label + (expanded ? ' ▾' : ' ▸')}
        onPress={() => setExpanded(!expanded)}
      />
      {expanded && children}
    </>
  );
}
