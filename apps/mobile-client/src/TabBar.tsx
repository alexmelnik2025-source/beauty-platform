import { TabBarLens } from './TabBarLens';
import type { Dictionary } from './i18n';
import { pl } from './locales/pl';

const tabs = ['home', 'market', 'visits', 'profile'] as const;
export type ClientTab = (typeof tabs)[number];

const defaultLabels = { ...pl.navigation, visits: pl.appTitle, profile: pl.visits.profile };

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
  const labels = { ...t.navigation, visits: t.appTitle, profile: t.visits?.profile };
  return (
    <TabBarLens
      tabs={tabs.map((id) => {
        const label = labels[id];
        return { id, label: typeof label === 'string' && label.trim() ? label : defaultLabels[id] };
      })}
      selected={selected}
      onSelect={onSelect}
      bottomInset={bottomInset}
    />
  );
}
