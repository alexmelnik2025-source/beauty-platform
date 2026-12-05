import { createElement, useState, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import type { Calendar, StaffList, TimeBlockList } from '../src/api';
import * as day from '../src/day';
import * as blockModel from '../src/blocks';
import { useDayList } from '../src/screens/useDayList';

it('reuses visits, working hours and blocks when a visit is selected', async () => {
  const { renderToStaticMarkup } = await vi.importActual<{
    renderToStaticMarkup(element: ReactElement): string;
  }>('react-dom/server');
  const date = '2026-12-07';
  const calendar = {
    from: date,
    location: { timezone: 'Europe/Warsaw' },
    staff: [],
    appointments: [],
  } as unknown as Calendar;
  const blocks: TimeBlockList = [];
  const staff: StaffList = [];
  const visits = vi.spyOn(day, 'visitsOfDay');
  const working = vi.spyOn(day, 'staffOfDay');
  const dayBlocks = vi.spyOn(blockModel, 'blocksOfDay');
  function Day() {
    const [selected, select] = useState<string | null>(null);
    useDayList(calendar, date, null, blocks, staff, 'Europe/Warsaw', null);
    if (!selected) select('visit-79');
    return selected;
  }
  try {
    expect(renderToStaticMarkup(createElement(Day))).toBe('visit-79');
    for (const build of [visits, working, dayBlocks]) expect(build).toHaveBeenCalledTimes(1);
  } finally {
    vi.restoreAllMocks();
  }
});
