import { ApiError, type StaffList } from './api';
import { teamForProfiles } from './staffProfile';

export const dragWords = {
  pl: {
    hint: 'Przytrzymaj i przeciągnij, aby zmienić kolejność — w tej kolejności klienci widzą specjalistów.',
    up: 'Przesuń wyżej',
    down: 'Przesuń niżej',
  },
  en: {
    hint: 'Press and hold, then drag to reorder. Clients see specialists in this order.',
    up: 'Move up',
    down: 'Move down',
  },
  uk: {
    hint: 'Утримуйте й перетягніть, щоб змінити порядок. Саме в такому порядку клієнти бачать майстрів.',
    up: 'Перемістити вище',
    down: 'Перемістити нижче',
  },
  ru: {
    hint: 'Удерживайте и перетащите, чтобы изменить порядок. В этом порядке клиенты видят мастеров.',
    up: 'Переместить выше',
    down: 'Переместить ниже',
  },
};

export async function saveStaffOrder(
  team: StaffList,
  from: number,
  to: number,
  show: (rows: StaffList) => void,
  save: (ids: string[]) => Promise<StaffList>,
  read?: () => Promise<StaffList>,
) {
  const member = team[from];
  if (!member || from === to || member.active !== team[to]?.active) return;
  const next = team.slice();
  next.splice(from, 1);
  next.splice(to, 0, member);
  show(next);
  try {
    show(teamForProfiles(await save(next.map((row) => row.id))));
  } catch (error) {
    if (read && !(error instanceof ApiError)) {
      const current = await read()
        .then(teamForProfiles)
        .catch(() => null);
      if (
        current &&
        current.length === next.length &&
        current.every((row, i) => row.id === next[i]?.id)
      ) {
        show(current);
        return;
      }
    }
    show(team);
    throw error;
  }
}
