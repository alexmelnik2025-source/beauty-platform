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
  lt: {
    hint: 'Palaikykite ir vilkite, kad pakeistumėte tvarką – tokia tvarka klientai mato specialistus.',
    up: 'Perkelti aukščiau',
    down: 'Perkelti žemiau',
  },
  de: {
    hint: 'Halten und ziehen, um die Reihenfolge zu ändern – so sehen Kunden die Fachkräfte.',
    up: 'Nach oben',
    down: 'Nach unten',
  },
  fr: {
    hint: 'Maintenez et faites glisser pour changer l’ordre – les clients voient les spécialistes ainsi.',
    up: 'Monter',
    down: 'Descendre',
  },
  es: {
    hint: 'Mantenga pulsado y arrastre para cambiar el orden: así ven los clientes a los especialistas.',
    up: 'Subir',
    down: 'Bajar',
  },
  it: {
    hint: 'Tenga premuto e trascini per cambiare l’ordine: i clienti vedono gli specialisti così.',
    up: 'Sposta su',
    down: 'Sposta giù',
  },
  pt: {
    hint: 'Mantenha premido e arraste para mudar a ordem: é assim que os clientes veem os especialistas.',
    up: 'Subir',
    down: 'Descer',
  },
};

type ShowTeam = (rows: StaffList) => void;

// The screen's state setter is stable even when it passes fresh API callbacks.
const pending = new WeakMap<
  ShowTeam,
  { team: StaffList; from: number; to: number; done: Promise<void> }
>();

export async function saveStaffOrder(
  team: StaffList,
  from: number,
  to: number,
  show: ShowTeam,
  save: (ids: string[]) => Promise<StaffList>,
  read?: () => Promise<StaffList>,
) {
  const member = team[from];
  if (!member || !team[to] || from === to || member.active !== team[to].active) return;
  if (
    new Set(team.map((row) => row?.id)).size !== team.length ||
    !team.every(
      (row) => typeof row?.id === 'string' && row.id.trim() && typeof row.active === 'boolean',
    )
  )
    throw new Error('Incomplete staff order');
  const previous = pending.get(show);
  if (previous?.team === team && previous.from === from && previous.to === to) return previous.done;

  const next = team.slice();
  next.splice(from, 1);
  next.splice(to, 0, member);
  const done = persistOrder(team, next, show, save, read);
  pending.set(show, { team, from, to, done });
  try {
    await done;
  } finally {
    if (pending.get(show)?.done === done) pending.delete(show);
  }
}

function checkedOrder(rows: StaffList) {
  if (!rows.every((row) => typeof row?.active === 'boolean' && Number.isFinite(row.sortOrder)))
    throw new Error('Incomplete staff order');
  return teamForProfiles(rows);
}

async function persistOrder(
  team: StaffList,
  next: StaffList,
  show: ShowTeam,
  save: (ids: string[]) => Promise<StaffList>,
  read?: () => Promise<StaffList>,
) {
  show(next);
  try {
    const ids = next.map((row) => row.id);
    const saved = await save(ids);
    const returned = new Set(saved.map((row) => row.id));
    if (saved.length !== ids.length || !ids.every((id) => returned.has(id))) {
      throw new Error('Incomplete staff order');
    }
    show(checkedOrder(saved));
  } catch (error) {
    if (read && !(error instanceof ApiError)) {
      const current = await read()
        .then(checkedOrder)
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
