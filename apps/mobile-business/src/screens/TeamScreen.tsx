import { phoneExample } from '../american';
import { staffLinkWords } from '../locales/staffLinkWords';
import { StaffCalendarLink } from './StaffCalendarLink';
import { readRates } from '../rateStepsApi';
import { TeamRates } from './TeamRates';
import { forPeople, rateSummary } from '../commissions';
import { rateStepWords } from './rateStepWords';
import { withNetworkTimeout } from './HistoryScreen';
import { FormScrollView as ScrollView } from '../FormScrollView';
import { chipStyles } from './chipStyles';
import { useFormDraft } from '../formDrafts';
import { FormField } from '../formFields';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Platform, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type StaffList, type Invitation, type Locale } from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { dialForTimeZone, usPhone } from '../phone';
import {
  inviteBody,
  inviteError,
  mayCancelInvitation,
  mayRemove,
  rolesToInvite,
  teamOf,
  type Member,
  useTeamRead,
  uncertainWrite,
} from '../team';
import {
  Button,
  Card,
  colors,
  Disclosure,
  ErrorText,
  Heading,
  LoadingCards,
  Pressable,
} from '../ui';
import { StaffLanguagesField } from './StaffLanguagesField';
import { PermissionsScreen } from './PermissionsScreen';
import { SalonGoalsScreen } from './SalonGoalsScreen';
import { salonPlanWords } from '../salonPlanWords';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

function hasId(value: unknown) {
  return typeof value === 'string' && value.trim().length > 0;
}

// A string also has .includes(), but would match a different salon by substring.
function validAccess(entry: Member | Invitation) {
  return (
    Array.isArray(entry?.locationIds) &&
    entry.locationIds.every(hasId) &&
    ['owner', 'manager', 'staff'].includes(entry.role)
  );
}

function validMember(member: Member) {
  return (
    validAccess(member) &&
    hasId(member.membershipId) &&
    hasId(member.user?.id) &&
    typeof member.user.name === 'string' &&
    typeof member.user.email === 'string'
  );
}

function validInvitation(invitation: Invitation) {
  return (
    validAccess(invitation) &&
    hasId(invitation.id) &&
    typeof invitation.email === 'string' &&
    (invitation.phone == null || typeof invitation.phone === 'string') &&
    ['pending', 'accepted', 'revoked', 'expired'].includes(invitation.status)
  );
}

async function readTeamList<T>(request: Promise<T[]>, valid: (entry: T) => boolean): Promise<T[]> {
  const list = await withNetworkTimeout(request);
  if (!Array.isArray(list) || !list.every(valid)) throw new ApiError(200, 'Invalid team list');
  return list;
}

/** Whom the open invitation form is for: a specialist profile without an account, or someone new. */
type Form = { staffMemberId: string | null; name: string | null };

/**
 * Task 92: "Zespół" — the owner gives access right from the phone (email + phone + role, the
 * person signs in with a code); sees who has access, who is invited, cancels invitations and
 * removes people. Managers invite specialists only. Staff with team access see the roster.
 * Task 330: "Uprawnienia" — what specialists with an account may do (PermissionsScreen).
 */
export function TeamScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  userId?: string | null;
  onLinked?: (staff: StaffList) => void;
  onBack: () => void;
  onOpenHours: () => void;
}) {
  const { api, t, salon, onBack } = props;
  const z = t.team;
  const [inviteProblem, setInviteProblem] = useState<'email' | 'phone' | 'alreadyMember' | null>(
    null,
  );
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [form, setForm, resetForm] = useFormDraft<Form | null>('team.form', null);
  const [email, setEmail, resetEmail] = useFormDraft('team.email', '');
  const [phone, setPhone, resetPhone] = useFormDraft('team.phone', '');
  const [role, setRole, resetRole] = useFormDraft<'staff' | 'manager'>('team.role', 'staff');
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [removeId, setRemoveId] = useState<string | null>(null);
  /** Task 330: "Uprawnienia" is open. */
  const [rights, setRights] = useState(false);
  /** N34: "Cele" is open, the owner only. */
  const [goals, setGoals] = useState(false);
  const roles = rolesToInvite(salon.role);
  const canManageAccess = salon.role === 'owner' || salon.role === 'manager';

  const staff = useTeamRead(
    useCallback(
      () =>
        readTeamList(
          api.staff(salon.orgId, salon.locationId),
          (entry) =>
            hasId(entry?.id) &&
            typeof entry.displayName === 'string' &&
            !!entry.displayName.trim() &&
            typeof entry.active === 'boolean' &&
            (entry.locationId === undefined || entry.locationId === salon.locationId),
        ),
      [api, salon],
    ),
    t,
  );
  const members = useTeamRead(
    useCallback(
      () =>
        canManageAccess ? readTeamList(api.members(salon.orgId), validMember) : Promise.resolve([]),
      [api, salon, canManageAccess],
    ),
    t,
  );
  const invitations = useTeamRead(
    useCallback(
      () =>
        canManageAccess
          ? readTeamList(api.invitations(salon.orgId), validInvitation)
          : Promise.resolve([]),
      [api, salon, canManageAccess],
    ),
    t,
  );
  const rates = useTeamRead(
    useCallback(async () => {
      if (!canManageAccess) return null;
      const result = await withNetworkTimeout(readRates(api, salon));
      if (!Array.isArray(result.staff)) throw new ApiError(200, 'Invalid team rates');
      return result;
    }, [api, salon, canManageAccess]),
    t,
  );
  const [selected, select] = useState(form?.staffMemberId ?? null);
  const [accessOpen, setAccessOpen] = useState(!!form?.staffMemberId);
  const resources = [staff, members, invitations];
  const loadError = resources.find((part) => part.error)?.error;
  const team = resources.some((part) => part.data)
    ? teamOf(staff.data ?? [], members.data ?? [], invitations.data ?? [], salon.locationId)
    : null;
  const row = canManageAccess
    ? team?.specialists.find((entry) => entry.staff.id === selected)
    : undefined;
  const byId = new Map(rates.data?.staff.map((entry) => [entry.staffId, entry]));
  const person = row && byId.get(row.staff.id);
  const back = useCallback(() => {
    if (!selected) return onBack();
    select(null);
    setAccessOpen(false);
    setRemoveId(null);
    setInfo('');
    setError('');
  }, [selected, onBack]);
  const accessReady =
    !!members.data &&
    !!invitations.data &&
    !members.error &&
    !invitations.error &&
    !members.loading &&
    !invitations.loading;
  const accessStatus = !accessReady
    ? '…'
    : row?.state === 'account'
      ? z.hasAccount
      : row?.state === 'invited'
        ? z.invited
        : t.reports.commissionNone;
  function load(failedOnly = false) {
    for (const part of resources) if (!failedOnly || part.error) void part.reload();
  }
  const [pending, setPending, resetPending] = useFormDraft<string[] | null>('team.pending', null);

  useEffect(() => {
    if (goals || (rights && canManageAccess)) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [back, goals, rights, canManageAccess]);

  function openForm(next: Form) {
    if (busy) return;
    setInviteProblem(null);
    setForm(next);
    setEmail('');
    setPhone('');
    setRole('staff');
    setError('');
    setInfo('');
  }

  function closeForm() {
    resetPending();
    resetForm();
    resetEmail();
    resetPhone();
    resetRole();
    setError('');
    setInviteProblem(null);
  }

  async function send(checkOnly = false) {
    if (!form || !canManageAccess || writing.current) return;
    const checked = inviteBody(
      { email, phone },
      {
        role: form.staffMemberId || !roles.includes(role) ? 'staff' : role,
        locationId: salon.locationId,
        staffMemberId: form.staffMemberId,
        dial: dialForTimeZone(props.timeZone),
        locale: props.locale,
      },
    );
    if (!checked.ok) {
      setError('');
      return setInviteProblem(checked.problem);
    }
    writing.current = true;
    setBusy(true);
    let before: string[] | undefined;
    try {
      const body = checked.body;
      const list = pending
        ? await invitations.reload()
        : (invitations.data ?? (await invitations.reload()));
      if (!list) {
        setError('');
        return;
      }
      const existing = list.find(
        (i) =>
          (i.status === 'pending' ||
            (i.status === 'accepted' && pending && !pending.includes(i.id))) &&
          i.locationIds.includes(salon.locationId) &&
          (i.email.toLowerCase() === body.email ||
            (body.staffMemberId && body.staffMemberId === i.staffMemberId)),
      );
      if (existing) {
        if (
          existing.email.toLowerCase() !== body.email ||
          existing.role !== body.role ||
          (existing.staffMemberId ?? null) !== (body.staffMemberId ?? null) ||
          (existing.phone ?? null) !== (body.phone ?? null)
        ) {
          setError(t.rights.changedMeanwhile);
          return;
        }
      } else {
        if (checkOnly) {
          setError('');
          return;
        }
        before = list.map((i) => i.id);
        await withNetworkTimeout(api.invite(salon.orgId, body));
      }
      closeForm();
      setInfo(fill(z.sent, { email: checked.body.email }));
      if (!existing) await invitations.reload();
    } catch (e) {
      // Even a successful POST can arrive with a truncated JSON body.
      if (
        before &&
        (uncertainWrite(e) || (e instanceof ApiError && (e.status < 300 || e.status === 408)))
      ) {
        setPending(before);
        setInviteProblem(null);
        setError(t.error.network);
        return;
      }
      const kind = inviteError(e);
      if (kind === 'alreadyMember' || kind === 'email' || kind === 'phone') {
        setError('');
        setInviteProblem(kind);
      } else {
        setInviteProblem(null);
        setError(kind === 'other' ? errorText(e, t) || t.error.network : z.problem[kind]);
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function act(run: () => Promise<void>, done: string, verify: () => Promise<boolean>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setInfo('');
    setError('');
    try {
      let failure: string | undefined;
      try {
        await withNetworkTimeout(run());
      } catch (e) {
        if (e instanceof ApiError && e.code === 'CANNOT_REMOVE_OWNER') {
          setError(t.rights.changedMeanwhile);
          load();
          return;
        }
        failure = errorText(e, t) || t.error.network;
      }
      const gone = await verify();
      if (failure && !gone) setError(failure);
      else setInfo(done);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function linkMe(id: string) {
    if (writing.current || !props.userId || !canManageAccess || !staff.data) return;
    writing.current = true;
    setBusy(true);
    setError('');
    setInfo('');
    try {
      const updated = await withNetworkTimeout(
        api.linkMyProfile(salon.orgId, salon.locationId, id),
      );
      if (
        updated?.id !== id ||
        updated.locationId !== salon.locationId ||
        updated.userId !== props.userId
      ) {
        throw new ApiError(200, 'Invalid staff link');
      }
      const next = staff.data.map((person) => (person.id === id ? updated : person));
      staff.setData(next);
      props.onLinked?.(next);
      setInfo(z.hasAccount);
    } catch (e) {
      const fresh = await staff.reload();
      if (fresh) props.onLinked?.(fresh);
      if (fresh?.some((person) => person.id === id && person.userId === props.userId)) {
        setInfo(z.hasAccount);
      } else if (e instanceof ApiError && e.code === 'STAFF_ALREADY_LINKED') {
        void invitations.reload();
        setError(staffLinkWords[props.locale].conflict);
      } else {
        setError(errorText(e, t) || t.error.network);
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  function cancel(id: string) {
    return act(
      () => api.cancelInvitation(salon.orgId, id),
      z.cancelled,
      async () =>
        (await invitations.reload())?.some((i) => i.id === id && i.status === 'pending') === false,
    );
  }

  function removeButtons(member: Member, name: string) {
    if (!mayRemove(salon.role, member)) return null;
    if (removeId !== member.membershipId) {
      return (
        <Button
          kind="link"
          label={z.remove}
          a11yLabel={`${z.remove}: ${name}`}
          onPress={() => setRemoveId(member.membershipId)}
        />
      );
    }
    return (
      <View style={{ gap: 8 }}>
        <Text style={styles.text}>{fill(z.removeConfirm, { name })}</Text>
        <View style={styles.row}>
          <Button
            label={z.yes}
            busy={busy}
            onPress={() => {
              setRemoveId(null);
              void act(
                () => api.removeMember(salon.orgId, member.membershipId),
                z.removed,
                async () => {
                  void staff.reload();
                  return (
                    (await members.reload())?.some(
                      (m) => m.membershipId === member.membershipId,
                    ) === false
                  );
                },
              );
            }}
          />
          <Button kind="secondary" label={z.no} onPress={() => setRemoveId(null)} />
        </View>
      </View>
    );
  }

  const roleName = (r: 'owner' | 'manager' | 'staff') => z.roles[r];

  if (goals) {
    return (
      <SalonGoalsScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        back={z.title}
        onBack={() => setGoals(false)}
      />
    );
  }
  if (rights && canManageAccess) {
    return (
      <PermissionsScreen
        api={api}
        t={t}
        salon={salon}
        onBack={() => {
          setRights(false);
          void load();
        }}
      />
    );
  }

  const inviteForm =
    form && canManageAccess ? (
      <Card>
        <Text role="heading" aria-level={2} style={styles.section}>
          {form.name ? fill(z.inviteFor, { name: form.name }) : z.inviteTitle}
        </Text>
        <FormField
          error={inviteProblem && inviteProblem !== 'phone' ? z.problem[inviteProblem] : undefined}
          accessibilityLabel={z.email}
          placeholder={t.fieldHints.email}
          placeholderTextColor={colors.placeholder}
          value={email}
          editable={!busy}
          onChangeText={(value) => {
            setEmail(value);
            if (inviteProblem !== 'phone') setInviteProblem(null);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          style={styles.input}
        />
        <FormField
          error={inviteProblem === 'phone' ? phoneExample(z.problem.phone) : undefined}
          accessibilityLabel={z.phone}
          placeholder={`${z.phone} (+${dialForTimeZone(props.timeZone)})`}
          placeholderTextColor={colors.placeholder}
          value={phone}
          editable={!busy}
          onChangeText={(value) => {
            setPhone(value);
            if (inviteProblem === 'phone') setInviteProblem(null);
          }}
          keyboardType="phone-pad"
          style={styles.input}
        />
        {!form.staffMemberId && roles.length > 1 ? (
          <View style={styles.row} accessibilityLabel={z.role}>
            <Text style={styles.muted}>{z.role}:</Text>
            {roles.map((r) => (
              <Pressable
                accessibilityLabel={roleName(r)}
                key={r}
                accessibilityRole="button"
                aria-pressed={role === r}
                disabled={busy}
                accessibilityState={{ selected: role === r, disabled: busy }}
                onPress={() => setRole(r)}
                style={[styles.chip, role === r && styles.chipOn]}
              >
                <Text style={[styles.chipText, role === r && { color: colors.onAccent }]}>
                  {roleName(r)}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <Text style={styles.muted}>{z.hint}</Text>
        <View style={styles.row}>
          <Button label={z.send} disabled={!accessReady} busy={busy} onPress={() => send()} />
          <Button kind="secondary" label={z.cancel} disabled={busy} onPress={closeForm} />
        </View>
      </Card>
    ) : null;

  return (
    <ScrollView
      key={row?.staff.id ?? 'team'}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.row}>
        <Button kind="link" label={row ? '‹ ' + z.title : z.back} onPress={back} />
      </View>
      <Heading>{row?.staff.displayName ?? z.title}</Heading>
      {info ? (
        <Text role="status" style={styles.info}>
          {info}
        </Text>
      ) : null}
      {/* The offline banner already announces the outage. Keep the guidance readable here. */}
      {error === t.error.network ? (
        <Text style={{ color: colors.danger, fontSize: 15 }}>{error}</Text>
      ) : error ? (
        <ErrorText>{error}</ErrorText>
      ) : null}
      {error === t.error.network && !loadError ? (
        <Button
          kind="secondary"
          label={t.day.refresh}
          disabled={busy}
          onPress={() => {
            if (pending && form) void send(true);
            else {
              setError('');
              load();
            }
          }}
        />
      ) : null}
      {loadError ? (
        <>
          <ErrorText>{loadError}</ErrorText>
          <Button kind="secondary" label={t.day.refresh} onPress={() => load(true)} />
        </>
      ) : null}

      {rates.error && canManageAccess && (
        <Button
          kind="secondary"
          label={t.reports.commissions + ' · ' + t.day.refresh}
          onPress={() => void rates.reload()}
        />
      )}
      {row ? (
        <>
          <StaffCalendarLink
            key={row.staff.id}
            api={api}
            salon={salon}
            t={t}
            locale={props.locale}
            staffId={row.staff.id}
          />
          {person && (
            <TeamRates
              api={api}
              salon={salon}
              t={t}
              locale={props.locale}
              person={person}
              hasPlans={!!rates.data?.staff.some((s) => s.ratePlan)}
              onSaved={rates.setData}
              team={rates.data?.staff}
              onShared={(count) => {
                back();
                setInfo('✓ ' + forPeople(rateStepWords[props.locale].done, count, props.locale));
              }}
            />
          )}
          <Card>
            <StaffLanguagesField
              locale={props.locale}
              staff={row.staff}
              t={t}
              onSave={async (languages) => {
                const updated = await api.setStaffLanguages(
                  salon.orgId,
                  salon.locationId,
                  row.staff.id,
                  languages,
                );
                staff.setData(
                  (current) =>
                    current?.map((entry) =>
                      entry.id === updated.id ? { ...entry, languages: updated.languages } : entry,
                    ) ?? null,
                );
              }}
            />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={Platform.OS === 'web' ? z.access : `${z.access}: ${accessStatus}`}
              aria-describedby="team-access-status"
              accessibilityState={{ expanded: accessOpen }}
              disabled={busy}
              style={[styles.inviteRow, styles.tableDivider, { flexWrap: 'wrap' }]}
              onPress={() => setAccessOpen(!accessOpen)}
            >
              <Text style={[styles.text, { flexGrow: 1, flexBasis: 64 }]}>{z.access}</Text>
              <View style={styles.accessStatus}>
                <Text nativeID="team-access-status" style={[styles.name, { flexShrink: 1 }]}>
                  {accessStatus}
                </Text>
                <Text aria-hidden style={styles.muted}>
                  {accessOpen ? '▾' : '›'}
                </Text>
              </View>
            </Pressable>
            {accessOpen && accessReady && (
              <>
                {row.state === 'none' && (
                  <>
                    <Text style={styles.muted}>{z.noAccount}</Text>
                    {!form &&
                      props.userId &&
                      !staff.loading &&
                      !staff.error &&
                      !staff.data?.some((person) => person.userId === props.userId) && (
                        <Button
                          kind="secondary"
                          label={staffLinkWords[props.locale].link}
                          a11yLabel={`${staffLinkWords[props.locale].link}: ${row.staff.displayName}`}
                          busy={busy}
                          onPress={() => void linkMe(row.staff.id)}
                        />
                      )}
                    {form?.staffMemberId === row.staff.id ? (
                      inviteForm
                    ) : (
                      <Button
                        label={z.invite}
                        a11yLabel={fill(z.inviteFor, { name: row.staff.displayName })}
                        disabled={busy}
                        onPress={() =>
                          openForm({ staffMemberId: row.staff.id, name: row.staff.displayName })
                        }
                      />
                    )}
                  </>
                )}
                {row.state === 'account' ? (
                  <>
                    <Text style={styles.ok}>
                      {row.member ? `${z.hasAccount} · ${row.member.user.email}` : z.hasAccount}
                    </Text>
                    {row.member ? removeButtons(row.member, row.staff.displayName) : null}
                  </>
                ) : row.state === 'invited' ? (
                  <>
                    <Text style={styles.waiting}>
                      {[
                        z.invited,
                        row.invitation.email,
                        row.invitation.phone && usPhone(row.invitation.phone),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                    <Button
                      kind="link"
                      disabled={busy || !mayCancelInvitation(salon.role, row.invitation.role)}
                      label={z.cancelInvitation}
                      a11yLabel={`${z.cancelInvitation}: ${row.staff.displayName}`}
                      onPress={() => void cancel(row.invitation.id)}
                    />
                  </>
                ) : null}
              </>
            )}
          </Card>
        </>
      ) : (
        <>
          {!canManageAccess && (
            <Text role="heading" aria-level={2} style={styles.section}>
              {z.specialists}
            </Text>
          )}
          {staff.data && team?.specialists.length === 0 ? (
            <Text style={styles.muted}>{z.none}</Text>
          ) : null}
          {team && team.specialists.length > 0 ? (
            <Card>
              {team.specialists.map((row, index) => {
                const rate = canManageAccess && byId.get(row.staff.id);
                const summary = rate ? rateSummary(rate, t, props.locale) : '';
                return (
                  <View
                    key={row.staff.id}
                    style={[styles.tableRow, index > 0 && styles.tableDivider]}
                  >
                    {canManageAccess ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={row.staff.displayName}
                        accessibilityHint={summary}
                        style={styles.inviteRow}
                        onPress={() => {
                          select(row.staff.id);
                          setAccessOpen(form?.staffMemberId === row.staff.id);
                          setInfo('');
                          setError('');
                        }}
                      >
                        <View style={styles.rowSummary}>
                          <Text style={styles.name}>{row.staff.displayName}</Text>
                          {!!summary && (
                            <Text
                              style={[
                                styles.muted,
                                summary === z.unset && { color: colors.danger },
                              ]}
                            >
                              {summary}
                            </Text>
                          )}
                        </View>
                        <Text aria-hidden style={styles.muted}>
                          ›
                        </Text>
                      </Pressable>
                    ) : (
                      <>
                        <Text style={styles.name}>{row.staff.displayName}</Text>
                        <StaffLanguagesField locale={props.locale} staff={row.staff} t={t} />
                      </>
                    )}
                  </View>
                );
              })}
            </Card>
          ) : null}

          {form && !form.staffMemberId ? (
            inviteForm
          ) : canManageAccess ? (
            <Button
              kind="secondary"
              label={z.newPerson}
              disabled={busy || !accessReady}
              onPress={() => openForm({ staffMemberId: null, name: null })}
            />
          ) : null}

          <Button kind="secondary" label={t.schedule.teamOpen} onPress={props.onOpenHours} />
          {salon.role === 'owner' && (
            <Button
              kind="secondary"
              label={salonPlanWords[props.locale].title}
              onPress={() => {
                setInfo('');
                setGoals(true);
              }}
            />
          )}
          {canManageAccess && (
            <Disclosure label={t.navigation.more}>
              <View style={styles.row}>
                <Button
                  kind="secondary"
                  label={t.rights.open}
                  onPress={() => {
                    setInfo('');
                    setRights(true);
                  }}
                />
              </View>
            </Disclosure>
          )}
          {team === null ? (
            !loadError ? (
              <LoadingCards label={t.loading} />
            ) : null
          ) : (
            <>
              {canManageAccess && team.managers.length > 0 ? (
                <>
                  <Text role="heading" aria-level={2} style={styles.section}>
                    {z.managers}
                  </Text>
                  <Card>
                    {team.managers.map((m, index) => (
                      <View
                        key={m.membershipId}
                        style={[styles.tableRow, index > 0 && styles.tableDivider]}
                      >
                        <Text style={styles.name}>{m.user.name}</Text>
                        <Text style={styles.muted}>{`${roleName(m.role)} · ${m.user.email}`}</Text>
                        {removeButtons(m, m.user.name)}
                      </View>
                    ))}
                  </Card>
                </>
              ) : null}

              {canManageAccess && team.invitations.length > 0 ? (
                <>
                  <Text role="heading" aria-level={2} style={styles.section}>
                    {z.invitations}
                  </Text>
                  <Card>
                    {team.invitations.map((i, index) => (
                      <View key={i.id} style={[styles.tableRow, index > 0 && styles.tableDivider]}>
                        <Text style={styles.name}>{i.email}</Text>
                        <Text style={styles.waiting}>
                          {[roleName(i.role), i.phone && usPhone(i.phone)]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                        <Button
                          kind="link"
                          disabled={busy || !mayCancelInvitation(salon.role, i.role)}
                          label={z.cancelInvitation}
                          a11yLabel={`${z.cancelInvitation}: ${i.email}`}
                          onPress={() => void cancel(i.id)}
                        />
                      </View>
                    ))}
                  </Card>
                </>
              ) : null}
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 12 },
  inviteRow: { minWidth: 44, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  accessStatus: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '100%' },
  rowSummary: { flex: 1, minWidth: 0 },
  tableRow: { gap: 4 },
  tableDivider: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  section: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 8 },
  name: { fontSize: 17, fontWeight: '600', color: colors.ink },
  text: { fontSize: 15, color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  ok: { color: colors.success, fontSize: 15 },
  waiting: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  info: {
    color: colors.success,
    backgroundColor: colors.successSoft,
    borderRadius: 14,
    padding: 14,
    fontSize: 16,
    fontWeight: '600',
  },
  chip: {
    ...chipStyles.button,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { ...chipStyles.label, fontSize: 15, color: colors.ink },
}));
