export const tabs = ['services', 'shop', 'team', 'reviews', 'about'] as const;
export type Tab = (typeof tabs)[number];

export function visibleTab(
  top: number,
  atEnd: boolean,
  offset: (tab: Tab) => number | undefined,
): Tab {
  let active: Tab = 'services';
  for (const tab of tabs) {
    const position = offset(tab);
    if (position !== undefined && (atEnd || position <= top + 2)) active = tab;
  }
  return active;
}
