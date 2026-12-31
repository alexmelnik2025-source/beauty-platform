import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dictionary } from './i18n';
import { errorText } from './errors';
import {
  ApiError,
  type Invitation,
  type InvitationList,
  type Locale,
  type MemberList,
  type NewInvitation,
  type StaffList,
} from './api';
import { normalizePhone } from './phone';

/**
 * "Zespół" in the business app (task 92): who has access to the salon, who is invited and
 * who still has no account — and the invitation form. No React Native here — tested in Vitest
 * (test/team.test.ts). The server checks every right again (a manager invites only specialists).
 */

export type Member = MemberList[number];
export type Specialist = StaffList[number];

/** One specialist profile of the calendar and how far their access is. */
export type SpecialistRow =
  | { staff: Specialist; state: 'account'; member: Member | null }
  | { staff: Specialist; state: 'invited'; invitation: Invitation }
  | { staff: Specialist; state: 'none' };

export interface Team {
  /** Active specialists, plus inactive profiles with an account or pending invitation to manage. */
  specialists: SpecialistRow[];
  /** Owners and managers of this salon (people with access but no specialist profile here). */
  managers: Member[];
  /** Pending invitations not tied to a specialist profile (managers, new specialists). */
  invitations: Invitation[];
}

const hasId = (id: unknown) => typeof id === 'string' && id.trim().length > 0;
const includesSalon = (ids: string[], locationId: string) =>
  Array.isArray(ids) && ids.includes(locationId);
const ofSalon = (locationId: string) => (m: Member) =>
  hasId(m?.user?.id) &&
  (m.role === 'owner' ||
    ((m.role === 'manager' || m.role === 'staff') && includesSalon(m.locationIds, locationId)));

/** Puts the three lists of the API together for one salon. */
export function teamOf(
  staff: StaffList,
  members: MemberList,
  invitations: InvitationList,
  locationId: string,
): Team {
  const salonMembers = members.filter(ofSalon(locationId));
  const waiting = invitations.filter(
    (i) => i?.status === 'pending' && hasId(i.id) && includesSalon(i.locationIds, locationId),
  );
  const byUser = new Map(salonMembers.map((m) => [m.user.id, m]));
  const invitedProfiles = new Set(waiting.map((invitation) => invitation.staffMemberId));
  const profiles = staff.filter((s) => hasId(s?.id));
  const specialists: SpecialistRow[] = profiles
    .filter((s) => s.active || (s.userId && byUser.has(s.userId)) || invitedProfiles.has(s.id))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((s): SpecialistRow => {
      if (s.userId) return { staff: s, state: 'account', member: byUser.get(s.userId) ?? null };
      const invitation = waiting.find((i) => i.staffMemberId === s.id);
      return invitation ? { staff: s, state: 'invited', invitation } : { staff: s, state: 'none' };
    });
  const linkedUsers = new Set(profiles.map((s) => s.userId).filter(Boolean));
  // Only hide invitations already displayed on a specialist row.
  const shownInvitations = new Set(
    specialists.flatMap((row) => (row.state === 'invited' ? [row.invitation.id] : [])),
  );
  const roleOrder = { owner: 0, manager: 1, staff: 2 } as const;
  return {
    specialists,
    managers: salonMembers
      .filter((m) => !linkedUsers.has(m.user.id))
      .sort(
        (a, b) =>
          roleOrder[a.role] - roleOrder[b.role] ||
          (a.user.name ?? '').localeCompare(b.user.name ?? ''),
      ),
    invitations: waiting.filter((i) => !shownInvitations.has(i.id)),
  };
}

/** Only the owner invites managers; a manager invites specialists (the server says the same). */
export function rolesToInvite(myRole: 'owner' | 'manager' | 'staff'): ('staff' | 'manager')[] {
  if (myRole === 'owner') return ['staff', 'manager'];
  if (myRole === 'manager') return ['staff'];
  return [];
}

export function mayCancelInvitation(
  myRole: Member['role'],
  invitedRole: Invitation['role'],
): boolean {
  if (invitedRole !== 'staff' && invitedRole !== 'manager' && invitedRole !== 'owner') return false;
  return myRole === 'owner' || (myRole === 'manager' && invitedRole === 'staff');
}

/** Specialists can be reordered only within their active or inactive group. */
export function canMoveSpecialist(
  team: readonly Pick<Specialist, 'active'>[],
  index: number,
  delta: -1 | 1,
): boolean {
  const member = team[index];
  return typeof member?.active === 'boolean' && team[index + delta]?.active === member.active;
}

/** Only the owner removes managers and specialists. */
export function mayRemove(myRole: 'owner' | 'manager' | 'staff', member: Member): boolean {
  return (
    myRole === 'owner' &&
    hasId(member?.membershipId) &&
    (member.role === 'manager' || member.role === 'staff')
  );
}

export type InviteProblem = 'email' | 'phone';

/** Checks the form; the phone is optional and gets the salon's country code. */
export function inviteBody(
  form: { email: string; phone: string },
  options: {
    role: 'staff' | 'manager';
    locationId: string;
    staffMemberId: string | null;
    dial: string;
    locale: Locale;
  },
): { ok: true; body: NewInvitation } | { ok: false; problem: InviteProblem } {
  const email = form.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, problem: 'email' };
  const body: NewInvitation = {
    email,
    role: options.role,
    locationIds: [options.locationId],
    locale: options.locale,
  };
  if (form.phone.trim()) {
    const phone = normalizePhone(form.phone, options.dial);
    if (!/^\+[1-9]\d{6,14}$/.test(phone)) return { ok: false, problem: 'phone' };
    body.phone = phone;
  }
  if (options.role === 'staff' && options.staffMemberId) body.staffMemberId = options.staffMemberId;
  return { ok: true, body };
}

export type InviteError = InviteProblem | 'alreadyMember' | 'linked' | 'forbidden' | 'other';

/** What went wrong with an invitation, in words the owner understands. */
export function inviteError(error: unknown): InviteError {
  if (!(error instanceof ApiError)) return 'other';
  if (error.code === 'ALREADY_MEMBER') return 'alreadyMember';
  if (error.code === 'STAFF_ALREADY_LINKED') return 'linked';
  if (error.status === 403) return 'forbidden';
  const field = error.details.find(({ path }) => path === 'email' || path === 'phone')?.path;
  return field === 'email' || field === 'phone' ? field : 'other';
}

/** One independent resource per section. A disconnected GET can stay pending until
 * the offline banner is pressed. Never wait for it before showing its siblings. */
export function useTeamRead<T>(read: () => Promise<T>, t: Dictionary) {
  const [data, update] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const sequence = useRef(0);
  const reload = useCallback(async () => {
    const request = ++sequence.current;
    setLoading(true);
    setError('');
    try {
      const result = await read();
      if (request !== sequence.current) return null;
      update(result);
      return result;
    } catch (e) {
      if (request === sequence.current) setError(errorText(e, t) || t.error.network);
      return null;
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }, [read, t]);
  useEffect(() => {
    update(null);
    void reload();
    return () => {
      sequence.current++;
    };
  }, [reload]);
  // A local write supersedes an older refresh of this resource alone.
  const setData = useCallback((value: Parameters<typeof update>[0]) => {
    sequence.current++;
    setLoading(false);
    update(value);
  }, []);
  return { data, setData, error, loading, reload };
}

export function uncertainWrite(error: unknown) {
  return !(error instanceof ApiError) || error.status >= 500;
}
