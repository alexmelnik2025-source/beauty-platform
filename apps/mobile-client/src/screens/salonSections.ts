export const tabs = ['services', 'team', 'reviews', 'about'] as const;
export type Tab = (typeof tabs)[number];

export function visibleTab(
  top: number,
  atEnd: boolean,
  offset: (tab: Tab) => number | undefined,
): Tab {
  if (atEnd) return 'about';
  return tabs.filter((tab) => (offset(tab) ?? Infinity) <= top + 2).pop() ?? 'services';
}
