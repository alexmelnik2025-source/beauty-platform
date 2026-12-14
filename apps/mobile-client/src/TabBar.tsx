import { TabBarLens } from './TabBarLens';
import type { Dictionary } from './i18n';

const tabs = ['home', 'market', 'visits', 'profile'] as const;
export type ClientTab = (typeof tabs)[number];

export function TabBar({
  t,
  selected,
  onSelect,
  bottomInset,
}: {
  t: Dictionary;
  selected: ClientTab;
  onSelect: (tab: ClientTab) => void;
  bottomInset?: number;
}) {
  const labels = { ...t.navigation, visits: t.appTitle, profile: t.visits.profile };
  return (
    <TabBarLens
      tabs={tabs.map((id) => ({ id, label: labels[id] }))}
      selected={selected}
      onSelect={onSelect}
      bottomInset={bottomInset}
    />
  );
}
