'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSession } from '@/components/Session';
import { can } from '@/lib/access';
import {
  CategorySheet,
  InviteSheet,
  MemberSheet,
  type Category,
  type Member,
  type PermissionDefault,
} from '@/components/team/AccessSheets';
import { StaffSheet, type StaffRow } from '@/components/team/StaffSheet';
import { useSpecialtyText } from '@/components/Specialties';
import { ErrorBox, FieldError, initials, Spinner } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import type { Invitation } from '@/lib/types';
import { formatPhone } from '@/lib/phone';

export default function TeamPage() {
  const { t } = useI18n();
  const specialtyText = useSpecialtyText();
  const session = useSession();
  const { orgId, location, role } = session;
  const isOwner = role === 'owner';
  // Owners and managers: people, levels and invitations. A "Specjalista Pro" with "Zespół":
  // the specialists' profiles and hours only.
  const manages = role !== 'staff';
  const base = `/v1/organizations/${orgId}/locations/${location.id}`;
  const [tab, setTab] = useState<'staff' | 'access'>('staff');
  const [staff, setStaff] = useState<StaffRow[] | null>(null);
  const [services, setServices] = useState<{ id: string; name: string; active: boolean }[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [defaults, setDefaults] = useState<PermissionDefault[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [openStaff, setOpenStaff] = useState<StaffRow | 'new' | null>(null);
  const [openMember, setOpenMember] = useState<Member | null>(null);
  const [openCategory, setOpenCategory] = useState<Category | 'new' | null>(null);
  const [invite, setInvite] = useState<{ staffId?: string } | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [moving, setMoving] = useState(false);
  // Task 728 (owner's rule: errors where the action is): a refused "Anuluj" or ↑/↓ is said
  // under its own row, not as a line at the top of the page.
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  // Task 13: whoever manages the team (owner, manager, "Specjalista Pro" with "Zespół") puts the
  // staff in the order clients see them; nobody else opens this page (lib/access.ts).
  const canOrder = can(session, 'manageTeam');

  const load = useCallback(async () => {
    try {
      const org = `/v1/organizations/${orgId}`;
      const [s, sv, m, c, p, i] = await Promise.all([
        api<StaffRow[]>(`${base}/staff`),
        api<{ id: string; name: string; active: boolean }[]>(`${base}/services`),
        manages ? api<Member[]>(`${org}/members`) : [],
        manages ? api<Category[]>(`${org}/staff-categories`) : [],
        api<{ permissions: PermissionDefault[] }>(`${org}/permissions`),
        manages ? api<Invitation[]>(`${org}/invitations`) : [],
      ]);
      const url = new URL(window.location.href);
      const step = url.searchParams.get('profile');
      if (step === 'portraits' || step === 'portfolio' || step === 'hours') {
        const active = s.filter((row) => row.active);
        const first =
          step === 'portraits'
            ? active.find((row) => !row.photoUrl)
            : active.find((row) => row.serviceIds.length);
        setOpenStaff(first ?? active[0] ?? 'new');
        url.searchParams.delete('profile');
        url.hash = 'profile-' + step;
        window.history.replaceState(window.history.state, '', url);
      }
      setStaff(s);
      setServices(sv);
      setMembers(m);
      setCategories(c);
      setDefaults(p.permissions);
      setInvitations(i);
    } catch (err) {
      setError(errorText(t, err));
    }
  }, [base, orgId, t, manages]);

  useEffect(() => {
    void load();
  }, [load]);

  const done = () => {
    setOpenStaff(null);
    setOpenMember(null);
    setOpenCategory(null);
    void load();
  };

  async function revoke(id: string) {
    setRevoking(id);
    setRowError(null);
    try {
      await api(`/v1/organizations/${orgId}/invitations/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      // Already gone (e.g. cancelled on another device): just show the list as it is now.
      if (err instanceof ApiError && err.code === 'NOT_FOUND') await load();
      else setRowError({ id, text: errorText(t, err) });
    } finally {
      setRevoking(null);
    }
  }

  async function move(index: number, by: -1 | 1) {
    if (!staff) return;
    const next = [...staff];
    const [row] = next.splice(index, 1);
    if (!row) return;
    next.splice(index + by, 0, row);
    setStaff(next);
    setMoving(true);
    setRowError(null);
    try {
      setStaff(
        await api<StaffRow[]>(`${base}/staff/order`, {
          method: 'PUT',
          body: { staffIds: next.map((s) => s.id) },
        }),
      );
    } catch (err) {
      setRowError({ id: row.id, text: errorText(t, err) });
      await load();
    } finally {
      setMoving(false);
    }
  }

  if (!staff) return error ? <ErrorBox>{error}</ErrorBox> : <Spinner />;
  const emailOf = (userId: string | null) =>
    members.find((m) => m.user.id === userId)?.user.email ?? null;
  /** The newest invitation for a calendar profile that still waits to be accepted. */
  const pendingFor = (staffId: string) =>
    invitations.find((i) => i.staffMemberId === staffId && i.status === 'pending') ?? null;
  const presetInvite = invite?.staffId ? pendingFor(invite.staffId) : null;

  return (
    <>
      <div className="page-head">
        <h1>{t.team.title}</h1>
        {tab === 'staff' || !manages ? (
          <button type="button" className="btn btn--small" onClick={() => setOpenStaff('new')}>
            + {t.team.addStaff}
          </button>
        ) : (
          <button type="button" className="btn btn--small" onClick={() => setInvite({})}>
            + {t.team.invite}
          </button>
        )}
      </div>
      <div className="page">
        {manages ? (
          <div className="tabs" role="group" style={{ maxWidth: 420 }}>
            <button type="button" aria-pressed={tab === 'staff'} onClick={() => setTab('staff')}>
              {t.team.tabStaff}
            </button>
            <button type="button" aria-pressed={tab === 'access'} onClick={() => setTab('access')}>
              {t.team.tabAccess}
            </button>
          </div>
        ) : null}
        <ErrorBox>{error}</ErrorBox>
        {message ? (
          <p className="note" role="status">
            {message}
          </p>
        ) : null}

        {tab === 'staff' || !manages ? (
          staff.length === 0 ? (
            <p className="note">{t.team.empty}</p>
          ) : (
            <>
              {canOrder && staff.length > 1 ? (
                <p className="small muted">{t.team.orderHint}</p>
              ) : null}
              <ul className="list">
                {staff.map((s, index) => (
                  <li
                    key={s.id}
                    className={
                      canOrder && staff.length > 1
                        ? `orderable${rowError?.id === s.id ? ' orderable--error' : ''}`
                        : undefined
                    }
                  >
                    <button type="button" className="list-row" onClick={() => setOpenStaff(s)}>
                      <span className="avatar" aria-hidden="true">
                        {s.photoUrl ? <img src={s.photoUrl} alt="" /> : initials(s.displayName)}
                      </span>
                      <span className="grow">
                        <strong>{s.displayName}</strong>
                        {specialtyText(s.specialties, s.customSpecialty) ? (
                          <span className="small">
                            {specialtyText(s.specialties, s.customSpecialty)}
                          </span>
                        ) : null}
                        <span className="small muted">
                          {s.serviceIds.length} ·{' '}
                          {s.userId
                            ? (emailOf(s.userId) ?? '✓')
                            : pendingFor(s.id)
                              ? t.team.invitedShort
                              : t.team.notLinked.split('.')[0]}
                        </span>
                      </span>
                      {s.active ? null : <span className="chip">{t.services.hidden}</span>}
                    </button>
                    {canOrder && staff.length > 1 ? (
                      <span className="order-btns">
                        <button
                          type="button"
                          aria-label={fill(t.team.moveUp, { name: s.displayName })}
                          disabled={moving || index === 0}
                          onClick={() => void move(index, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          aria-label={fill(t.team.moveDown, { name: s.displayName })}
                          disabled={moving || index === staff.length - 1}
                          onClick={() => void move(index, 1)}
                        >
                          ↓
                        </button>
                      </span>
                    ) : null}
                    {rowError?.id === s.id ? (
                      <FieldError id={`team-row-error-${s.id}`} text={rowError.text} />
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          )
        ) : (
          <>
            <section className="section">
              <h2>{t.team.people}</h2>
              <ul className="list">
                {members.map((m) => (
                  <li key={m.membershipId}>
                    <button type="button" className="list-row" onClick={() => setOpenMember(m)}>
                      <span className="avatar" aria-hidden="true">
                        {initials(m.user.name)}
                      </span>
                      <span className="grow">
                        <strong>{m.user.name}</strong>
                        <span className="small muted">
                          {t.team.access[m.access]}
                          {m.role === 'staff' && m.access !== 'reception'
                            ? ` · ${categories.find((c) => c.id === m.staffCategoryId)?.name ?? t.team.defaultPerms}`
                            : ''}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            {invitations.length ? (
              <section className="section">
                <h2>{t.team.invitations}</h2>
                <ul className="history">
                  {invitations.map((i) => (
                    <li
                      key={i.id}
                      className={rowError?.id === i.id ? 'history__row--error' : undefined}
                    >
                      <span>
                        {i.email}
                        {i.phone ? ` · ${formatPhone(i.phone)}` : ''} · {t.team.roles[i.role]}{' '}
                        <span className="chip">{t.team.invitationStatus[i.status]}</span>
                      </span>
                      {i.status === 'pending' ? (
                        <button
                          type="button"
                          className="link-btn small"
                          disabled={revoking === i.id}
                          aria-describedby={
                            rowError?.id === i.id ? `team-row-error-${i.id}` : undefined
                          }
                          onClick={() => void revoke(i.id)}
                        >
                          {t.team.revoke}
                        </button>
                      ) : null}
                      {rowError?.id === i.id ? (
                        <FieldError id={`team-row-error-${i.id}`} text={rowError.text} />
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section className="section">
              <div className="row" style={{ alignItems: 'center' }}>
                <h2 style={{ flex: '1 1 auto' }}>{t.team.categories}</h2>
                {isOwner ? (
                  <button
                    type="button"
                    className="btn btn--quiet btn--small"
                    style={{ flex: '0 0 auto' }}
                    onClick={() => setOpenCategory('new')}
                  >
                    + {t.team.addCategory}
                  </button>
                ) : null}
              </div>
              <ul className="list">
                {categories.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="list-row"
                      disabled={!isOwner}
                      onClick={() => setOpenCategory(c)}
                    >
                      <span className="grow">
                        <strong>{c.name}</strong>
                        <span className="small muted">
                          {fill(t.team.members, { count: String(c.memberCount) })}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>

      {openStaff ? (
        <StaffSheet
          base={base}
          staff={openStaff === 'new' ? null : openStaff}
          services={services}
          memberEmail={openStaff === 'new' ? null : emailOf(openStaff.userId)}
          pendingInvitation={openStaff === 'new' ? null : pendingFor(openStaff.id)}
          canLinkSelf={manages && !staff.some((person) => person.userId === session.me.user.id)}
          onInvite={
            manages
              ? (s) => {
                  setOpenStaff(null);
                  setInvite({ staffId: s.id });
                }
              : undefined
          }
          onClose={() => setOpenStaff(null)}
          onSaved={done}
          onImmediateChange={() => void load()}
        />
      ) : null}
      {openMember ? (
        <MemberSheet
          orgId={orgId}
          member={openMember}
          categories={categories}
          defaults={defaults}
          canEdit={manages}
          canRemove={isOwner}
          onClose={() => setOpenMember(null)}
          onSaved={done}
        />
      ) : null}
      {openCategory ? (
        <CategorySheet
          orgId={orgId}
          category={openCategory === 'new' ? null : openCategory}
          defaults={defaults}
          onClose={() => setOpenCategory(null)}
          onSaved={done}
        />
      ) : null}
      {invite ? (
        <InviteSheet
          orgId={orgId}
          locationId={location.id}
          isOwner={isOwner}
          staffProfiles={staff}
          categories={categories}
          presetStaffId={invite.staffId}
          presetEmail={presetInvite?.email}
          presetPhone={presetInvite?.phone ?? undefined}
          onClose={() => setInvite(null)}
          onSent={(email) => {
            setInvite(null);
            setMessage(fill(t.team.inviteSent, { email }));
            setTab('access');
            void load();
          }}
        />
      ) : null}
    </>
  );
}
