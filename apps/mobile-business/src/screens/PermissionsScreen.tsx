import { FormScrollView as ScrollView } from '../FormScrollView';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Text, TextInput, useWindowDimensions, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type MemberList,
  type PermissionCatalog,
  type StaffCategoryList,
} from '../api';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import {
  categoryBody,
  categoryMatches,
  categoryForm,
  changedMeanwhile,
  draftRights,
  effective,
  exceptionOf,
  isCustom,
  levelOf,
  memberRights,
  memberUnchanged,
  overrideLabel,
  pickLevel,
  specialistsWithAccess,
  STAFF_LEVELS,
  type Exception,
  type OwnerGrant,
  type MemberDraft,
  type MemberRights,
  type PermissionMap,
  type PermissionKey,
  type SectionKey,
  type StaffLevel,
} from '../rights';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { permissionDifferences } from './permissionDifferences';
import { readWhileOpen } from './BookingLinkScreen';
import { SalonReadCache } from './HistoryScreen';
import { SaveBar, useBackButton, useLeaveCheck } from './SaveBar';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

function permissionLabel(key: string, t: Dictionary) {
  if (key === 'frontDesk') return t.rights.frontDesk;
  const label = overrideLabel(key, t);
  return typeof label === 'string' ? label : t.rights.otherPermission;
}

type Category = StaffCategoryList[number];
type Member = MemberList[number];
/** `tune`: "Ustaw osobno" of the person is open. */
type Editor = { kind: 'member' | 'category'; id: string; tune?: boolean };
type CategoryDraft = {
  attempted?: { name: string; permissions: PermissionMap };
  name?: string;
  permissions?: PermissionMap;
};

function permissionChange<K extends string, T>(
  changes: Partial<Record<K, T>> | undefined,
  key: K,
  value: T,
  saved: T,
) {
  const next: Partial<Record<K, T>> = { ...changes };
  if (value === saved) delete next[key];
  else next[key] = value;
  return next;
}

function hasEditableRights(member: Member) {
  return (
    typeof member.membershipId === 'string' &&
    member.membershipId.length > 0 &&
    Number.isInteger(member.version) &&
    !!member.overrides &&
    typeof member.overrides === 'object' &&
    !Array.isArray(member.overrides)
  );
}

interface Directory {
  categories: StaffCategoryList;
  people: MemberList;
}

const catalogCache = new SalonReadCache<PermissionCatalog>();
let directoryCache = new SalonReadCache<Directory>();

interface Props {
  api: BusinessApi;
  t: Dictionary;
  salon: SalonChoice;
  onBack: () => void;
}

/**
 * Tasks 330–331: "Uprawnienia" from "Zespół" — like "Dostęp i uprawnienia" in the cabinet.
 * The owner gives each person with an account one of three levels; "Ustaw osobno" holds the
 * sections of "Specjalista Pro", the category of rights and personal exceptions
 * (as in the category / yes / no). The owner also keeps the categories ("Senior"): name, ticks,
 * delete. A manager sees the same and changes nothing (the server allows the owner only).
 */
export function PermissionsScreen(props: Props) {
  const key = JSON.stringify([props.salon.orgId, props.salon.locationId]);
  return <SalonPermissions key={key} {...props} />;
}

function SalonPermissions(props: Props) {
  const { api, t, salon, onBack } = props;
  const r = t.rights;
  const [access, setAccess] = useState<PermissionCatalog | null>(null);
  const catalog = access?.permissions;
  const isOwner = salon.role === 'owner' && access?.me.role === 'owner';
  const [{ categories, people }, setDirectory] = useState<Directory>({
    categories: [],
    people: [],
  });
  // The offline banner already announces the outage. Keep the action hint readable locally.
  function actionError(message: string) {
    return message === t.error.network ? (
      <Text style={{ color: colors.danger }}>{message}</Text>
    ) : (
      <ErrorText>{message}</ErrorText>
    );
  }
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const { orgId, locationId } = salon;
  const prefix = `permissions.${orgId}.${locationId}`;
  const [editor, setEditor] = useFormDraft<Editor | null>(`${prefix}.editor`, null);
  const memberId = isOwner && editor?.kind === 'member' ? editor.id : null;
  const categoryId = isOwner && editor?.kind === 'category' ? editor.id : null;
  const [memberDraft, setMemberDraft] = useFormDraft<MemberDraft | null>(
    `${prefix}.member.${memberId}`,
    null,
  );
  const [categoryDraft, setCategoryDraft] = useFormDraft<CategoryDraft | null>(
    `${prefix}.category.${categoryId}`,
    null,
  );
  const [nameError, setNameError] = useState<string>();
  const categoryNameInput = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (nameError && !busy) categoryNameInput.current?.focus();
  }, [nameError, busy]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const categoriesById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const member = useMemo(
    () => (memberId ? people.find((person) => person.membershipId === memberId) : undefined),
    [people, memberId],
  );
  const rights = useMemo(
    () => (member && access ? draftRights(member, access, memberDraft) : undefined),
    [member, access, memberDraft],
  );
  const editing = member &&
    rights && {
      ...rights,
      id: member.membershipId,
      // A category deleted meanwhile cannot be given any more.
      categoryId:
        rights.categoryId === null || categoriesById.has(rights.categoryId)
          ? rights.categoryId
          : memberDraft?.level
            ? null
            : member.staffCategoryId,
    };
  const savedCategory = useMemo(() => {
    if (!catalog || !categoryId) return null;
    const existing = categoriesById.get(categoryId);
    return categoryId === 'new' || existing ? categoryForm(existing ?? null, catalog) : null;
  }, [catalog, categoryId, categoriesById]);
  const categoryPermissions = useMemo(
    () => savedCategory && { ...savedCategory.permissions, ...categoryDraft?.permissions },
    [savedCategory, categoryDraft?.permissions],
  );
  const catForm = savedCategory &&
    categoryPermissions && {
      name: categoryDraft?.name ?? savedCategory.name,
      permissions: categoryPermissions,
    };
  const active = useRef<AbortController | null>(null);
  const [loadFailure, setLoadFailure] = useState<{ cause: unknown } | null>(null);
  const load = useCallback(
    async (signal: AbortSignal, includeCatalog: boolean) => {
      try {
        const [perms, directory] = await Promise.all([
          includeCatalog
            ? readWhileOpen(catalogCache, salon, signal, async () => {
                const result = await api.permissions(orgId);
                if (
                  !result?.me?.role ||
                  !result.me.permissions ||
                  !Array.isArray(result.permissions) ||
                  result.permissions.some(
                    (item) => !item?.key || typeof item.default !== 'boolean',
                  ) ||
                  (result.sections != null && !Array.isArray(result.sections))
                )
                  throw new Error('Invalid permission catalog');
                return result;
              })
            : null,
          readWhileOpen(directoryCache, salon, signal, async () => {
            const [categories, members] = await Promise.all([
              api.staffCategories(orgId),
              api.members(orgId),
            ]);
            if (
              !Array.isArray(categories) ||
              !Array.isArray(members) ||
              categories.some((category) => !category?.id || typeof category.name !== 'string')
            )
              throw new Error('Invalid permission directory');
            const people = specialistsWithAccess(members, locationId);
            if (!people.every(hasEditableRights)) throw new Error('Incomplete staff permissions');
            return { categories, people };
          }),
        ]);
        if (signal.aborted) return false;
        if (perms) setAccess(perms);
        setDirectory(directory);
        setLoadFailure(null);
        return directory;
      } catch (cause) {
        if (!signal.aborted) setLoadFailure({ cause });
        return false;
      }
    },
    [api, salon, orgId, locationId],
  );

  useEffect(() => {
    const scope = new AbortController();
    active.current = scope;
    void load(scope.signal, true);
    return () => scope.abort();
  }, [load]);

  const personOpen = !!editing;
  const tuning = personOpen && !!editor?.tune && rights?.access !== 'reception';
  const memberDirty =
    !!member &&
    !!editing &&
    !memberUnchanged(member, editing.categoryId, editing.overrides, editing.access);
  const categoryDirty =
    !!savedCategory &&
    !!catForm &&
    (savedCategory.name !== catForm.name ||
      Object.entries(catForm.permissions).some(
        ([key, on]) => savedCategory.permissions[key as PermissionKey] !== on,
      ));
  const check = useLeaveCheck({
    t,
    dirty: personOpen ? memberDirty : categoryDirty,
    what: t.settings.changed.rights,
    busy,
    save: async () => (member ? saveMember(member) : saveCategory()),
    discard: closeEditor,
  });
  /** One step back: "Ustaw osobno" → the person → the list → the team. */
  function goBack() {
    if (pending.current) return;
    setError('');
    if (tuning) setEditor((current) => current && { ...current, tune: false });
    else if (personOpen) check.leave(() => setEditor(null));
    else check.leave(onBack);
  }
  useBackButton(goBack);

  async function run(
    action: (() => Promise<Directory>) | 'reload',
    done: string,
    onSaved?: () => void,
    matches?: (current: Directory) => boolean,
    onSaveError?: (err: unknown) => boolean,
  ): Promise<boolean> {
    const signal = active.current?.signal;
    if (!signal || signal.aborted || pending.current) return false;
    pending.current = true;
    setBusy(true);
    setLoadFailure(null);
    setError('');
    setInfo('');
    const refresh = async (conflict?: unknown) => {
      const current = await load(signal, false);
      if (!current || signal.aborted) return false;
      if (matches?.(current)) {
        onSaved?.();
        setInfo(done);
        return true;
      }
      // Drafts contain only explicit choices. Render them over the latest directory.
      if (conflict === undefined || !onSaveError?.(conflict)) setError(r.changedMeanwhile);
      return false;
    };
    try {
      if (action === 'reload') return await refresh();
      // Rights belong to the organization. Drop other salons' snapshots too. A return
      // to this salon during the save waits for the same authoritative result.
      directoryCache = new SalonReadCache<Directory>();
      const updated = await directoryCache.read(salon, action);
      onSaved?.();
      if (signal.aborted) return false;
      setInfo(done);
      setDirectory(updated);
      return true;
    } catch (e) {
      if (signal.aborted) return false;
      if (
        e instanceof ApiError &&
        (changedMeanwhile(e) ||
          e.code === 'NOT_A_STAFF_MEMBER' ||
          e.status === 404 ||
          (e.code === 'CATEGORY_NAME_TAKEN' && categoryDraft?.attempted))
      ) {
        return await refresh(e);
      } else if (!onSaveError?.(e)) setError(errorText(e, t) || t.error.network);
      return false;
    } finally {
      pending.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  function closeEditor() {
    if (editor?.kind === 'member') setMemberDraft(null);
    if (editor?.kind === 'category') setCategoryDraft(null);
    setEditor((current) => (current === editor ? null : current));
    setNameError(undefined);
  }

  async function saveMember(member: Member): Promise<boolean> {
    if (!editing) return false;
    const matches = (current: Directory) =>
      current.people.some(
        (person) =>
          person.membershipId === member.membershipId &&
          memberUnchanged(person, editing.categoryId, editing.overrides, editing.access),
      );
    // A conflict invalidated the member version. Retry only the failed read.
    if (loadFailure) {
      return run('reload', r.saved, closeEditor, matches);
    }
    if (memberUnchanged(member, editing.categoryId, editing.overrides, editing.access)) {
      closeEditor();
      setInfo(r.nothing);
      return true;
    }
    return run(
      async () => {
        const saved = await api.setMemberPermissions(salon.orgId, member.membershipId, {
          version: member.version,
          ...(editing.access === levelOf(member) ? {} : { access: editing.access }),
          staffCategoryId: editing.categoryId,
          overrides: editing.overrides,
        });
        if (
          saved?.membershipId !== member.membershipId ||
          !specialistsWithAccess([saved], locationId).length ||
          !hasEditableRights(saved) ||
          !saved.permissions
        )
          throw new Error('Invalid saved staff member');
        return {
          people: people.map((person) =>
            person.membershipId === saved.membershipId ? saved : person,
          ),
          categories:
            member.staffCategoryId === saved.staffCategoryId
              ? categories
              : categories.map((category) => {
                  if (category.id === member.staffCategoryId)
                    return { ...category, memberCount: category.memberCount - 1 };
                  if (category.id === saved.staffCategoryId)
                    return { ...category, memberCount: category.memberCount + 1 };
                  return category;
                }),
        };
      },
      r.saved,
      closeEditor,
      matches,
    );
  }

  async function saveCategory(): Promise<boolean> {
    if (!catForm || !categoryId || !catalog) return false;
    const body = categoryBody(catForm);
    if (!body.ok) {
      setError('');
      setNameError(r.noName);
      categoryNameInput.current?.focus();
      return false;
    }
    const existing = categoriesById.get(categoryId);
    const matches = (category: Category) =>
      categoryMatches(category, body.name, body.permissions, catalog);
    const retry = !existing && categoryDraft?.attempted;
    const canRecover =
      retry &&
      retry.name === body.name &&
      catalog.every(({ key }) => retry.permissions[key] === body.permissions[key]);
    return run(
      async () => {
        let list = categories;
        if (canRecover) {
          list = await api.staffCategories(orgId);
          if (list.some(matches)) return { people, categories: list };
        }
        if (!existing && !list.some((category) => category.name === body.name)) {
          setCategoryDraft((current) => ({
            ...current,
            attempted: { name: body.name, permissions: body.permissions },
          }));
        }
        const saved = existing
          ? await api.updateStaffCategory(salon.orgId, existing.id, existing.version, {
              name: body.name,
              permissions: body.permissions,
            })
          : await api.createStaffCategory(salon.orgId, {
              name: body.name,
              permissions: body.permissions,
            });
        const next = list.filter((category) => category.id !== saved.id);
        next.push(saved);
        return { people, categories: next.sort((a, b) => a.name.localeCompare(b.name)) };
      },
      r.categorySaved,
      closeEditor,
      (current) =>
        current.categories.some(
          (category) => (existing ? category.id === existing.id : canRecover) && matches(category),
        ),
      (err) => {
        if (
          err instanceof ApiError &&
          (err.code === 'CATEGORY_NAME_TAKEN' || err.details.some(({ path }) => path === 'name'))
        ) {
          if (!existing)
            setCategoryDraft((current) => current && { ...current, attempted: undefined });
          setNameError(errorText(err, t));
          return true;
        }

        return false;
      },
    );
  }

  const editMember = useCallback(
    (member: Member) => {
      setInfo('');
      setError('');
      setNameError(undefined);
      setExpandedId(null);
      setEditor({ kind: 'member', id: member.membershipId });
    },
    [setEditor],
  );

  const selectLevel = useCallback(
    (level: StaffLevel) => {
      if (!member || !access) return;
      setMemberDraft((current) => {
        const next = pickLevel(member, access, level);
        // Selling vouchers is not a part of any level: a choice made just before stays.
        const sell = current?.exceptions?.sellVouchers;
        return sell ? { ...next, exceptions: { sellVouchers: sell } } : next;
      });
    },
    [member, access, setMemberDraft],
  );

  const selectMemberCategory = useCallback(
    (id: string | null) => {
      if (!member) return;
      setMemberDraft((current) => ({
        ...current,
        categoryId: id === (current?.level ? null : member.staffCategoryId) ? undefined : id,
      }));
    },
    [member, setMemberDraft],
  );

  const changeException = useCallback(
    (permission: PermissionKey | SectionKey, value: Exception) => {
      if (!member) return;
      setMemberDraft((current) => ({
        ...current,
        exceptions: permissionChange(
          current?.exceptions,
          permission,
          value,
          exceptionOf(current?.level ? {} : member.overrides, permission),
        ),
      }));
    },
    [member, setMemberDraft],
  );

  /** "Może sprzedawać bony": off by default; taking it back is said to the server as "no". */
  function toggleSelling() {
    if (!member || !editing) return;
    const saved = exceptionOf(member.overrides, 'sellVouchers');
    const on = editing.overrides.sellVouchers !== true;
    setMemberDraft((current) => ({
      ...current,
      exceptions: permissionChange(
        current?.exceptions,
        'sellVouchers',
        on === (saved === 'yes') ? saved : on ? 'yes' : 'no',
        saved,
      ),
    }));
  }

  // A failed update shows the confirmed ticks. Keep the submitted choices for Retry,
  // but start an explicit toggle from the value the owner currently sees.
  const showConfirmed = categoryId !== 'new' && error === t.error.network;
  const toggleCategoryPermission = useCallback(
    (key: PermissionKey) => {
      if (!savedCategory) return;
      const saved = savedCategory.permissions[key];
      if (showConfirmed) setError('');
      setCategoryDraft((current) => ({
        ...current,
        permissions: permissionChange(
          current?.permissions,
          key,
          !(showConfirmed ? saved : (current?.permissions?.[key] ?? saved)),
          saved,
        ),
      }));
    },
    [savedCategory, setCategoryDraft, showConfirmed],
  );

  function memberCard(member: Member) {
    if (!access) return null;
    return (
      <MemberSummary
        key={member.membershipId}
        member={member}
        category={categoriesById.get(member.staffCategoryId ?? '') ?? null}
        catalog={access}
        expanded={expandedId === member.membershipId}
        onExpand={setExpandedId}
        t={t}
        onEdit={isOwner ? editMember : undefined}
        disabled={busy}
      />
    );
  }

  /** "Ustaw osobno": the opened sections, the category and the exceptions of one person. */
  function fineTuning(open: MemberRights) {
    if (!access || !catalog) return null;
    const chosen = (open.categoryId && categoriesById.get(open.categoryId)) || null;
    const now = effective(catalog, chosen, open.overrides);
    const sections = open.access === 'specialist_pro' ? (access.sections ?? []) : [];
    return (
      <>
        {sections.length > 0 ? (
          <Card>
            <Text style={styles.label}>{r.sections}</Text>
            {sections.map((key) => (
              <CategoryPermission
                key={key}
                permission={key}
                label={permissionLabel(key, t)}
                on={open.overrides[key] === true}
                busy={busy}
                onChange={toggleSection}
              />
            ))}
          </Card>
        ) : null}
        <Card>
          {categories.length > 0 ? (
            <>
              <Text style={styles.label}>{r.category}</Text>
              <CategoryPicker
                categories={categories}
                defaultLabel={r.defaultPerms}
                selected={open.categoryId}
                busy={busy}
                onSelect={selectMemberCategory}
              />
            </>
          ) : null}
          <Text style={[styles.label, categories.length > 0 && { marginTop: 12 }]}>
            {r.exceptions}
          </Text>
          {catalog.map(({ key }) => (
            <MemberPermission
              key={key}
              permission={key}
              label={permissionLabel(key, t)}
              r={r}
              allowed={now[key]}
              value={exceptionOf(open.overrides, key)}
              busy={busy}
              onChange={changeException}
            />
          ))}
        </Card>
      </>
    );
  }

  /** One choice of three. Rights set one by one are a choice of their own, never a level. */
  function levels(member: Member, open: MemberRights) {
    if (!access || !catalog) return null;
    const saved = memberRights(member);
    const savedCustom = isCustom(saved, access);
    const custom = isCustom(open, access);
    const shown = custom ? open : saved;
    const opened = (access.sections ?? []).filter((key) => open.overrides[key] === true);
    return (
      <>
        <View accessibilityRole="radiogroup" accessibilityLabel={r.title} style={styles.levels}>
          {STAFF_LEVELS.map((level) => (
            <LevelOption
              key={level}
              name={r.levels[level]}
              hint={r.levelHints[level]}
              on={!custom && open.access === level}
              busy={busy}
              onPress={() => selectLevel(level)}
            />
          ))}
          {custom || savedCustom ? (
            <LevelOption
              name={r.custom}
              hint={customSummary(
                shown,
                access,
                categoriesById.get(shown.categoryId ?? '') ?? null,
                t,
              )}
              on={custom}
              busy={busy}
              onPress={() => {
                if (!custom) setMemberDraft(null);
              }}
            />
          ) : null}
        </View>
        {savedCustom && !custom ? (
          <Text role="status" style={styles.small}>
            {r.replacesCustom}
          </Text>
        ) : null}
        {open.access !== 'reception' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={r.tune}
            disabled={busy}
            onPress={() => setEditor((current) => current && { ...current, tune: true })}
            style={styles.tune}
          >
            <View style={{ flexShrink: 1, minWidth: 0 }}>
              <Text style={styles.tuneText}>{r.tune}</Text>
              {open.access === 'specialist_pro' ? (
                <Text style={styles.small}>
                  {r.sections}:{' '}
                  {opened.map((key) => permissionLabel(key, t)).join(', ') || r.noSections}
                </Text>
              ) : null}
            </View>
            <Text aria-hidden style={styles.tuneText}>
              ›
            </Text>
          </Pressable>
        ) : null}
      </>
    );
  }

  function personPage(member: Member, open: MemberRights) {
    return (
      <View style={styles.page}>
        <ScrollView
          key={tuning ? 'tune' : 'person'}
          contentContainerStyle={styles.screen}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.row}>
            <Button kind="link" disabled={busy} label={r.back} onPress={goBack} />
          </View>
          <Heading>{member.user.name}</Heading>
          <Text style={styles.muted}>
            {tuning ? `${r.tune} · ${r.levels[open.access]}` : r.title}
          </Text>
          {tuning ? fineTuning(open) : levels(member, open)}
          {!tuning && access?.me.permissions.sellVouchers ? (
            <CategoryPermission
              permission="sellVouchers"
              label={r.names.sellVouchers}
              on={open.overrides.sellVouchers === true}
              busy={busy}
              onChange={toggleSelling}
            />
          ) : null}
        </ScrollView>
        {loadFailure || error ? (
          <View style={{ paddingHorizontal: 20 }}>
            {actionError(loadFailure ? errorText(loadFailure.cause, t) || t.error.network : error)}
          </View>
        ) : null}
        {memberDirty || loadFailure ? (
          <SaveBar
            label={loadFailure ? t.retry : r.save}
            busy={busy}
            onSave={() => saveMember(member)}
          />
        ) : null}
        {check.sheet}
      </View>
    );
  }

  function toggleSection(key: PermissionKey | SectionKey) {
    if (!editing) return;
    // A section is open or not: no exception means "closed".
    changeException(key, editing.overrides[key] === true ? 'category' : 'yes');
  }

  const visiblePermissions =
    showConfirmed && savedCategory ? savedCategory.permissions : categoryPermissions;
  const categorySwitches = useMemo(
    () =>
      visiblePermissions &&
      catalog &&
      catalog.map(({ key }) => (
        <CategoryPermission
          key={key}
          permission={key}
          label={permissionLabel(key, t)}
          on={visiblePermissions[key]}
          busy={busy}
          onChange={toggleCategoryPermission}
        />
      )),
    [catalog, t, visiblePermissions, busy, toggleCategoryPermission],
  );

  function categoryEditor() {
    if (!catForm || !catalog || !savedCategory) return null;
    return (
      <Card>
        <Text nativeID="category-name-label" style={styles.label}>
          {r.categoryName}
        </Text>
        <TextInput
          ref={categoryNameInput}
          editable={!busy}
          accessibilityLabel={r.categoryName}
          aria-labelledby="category-name-label"
          accessibilityHint={nameError}
          aria-invalid={!!nameError}
          aria-describedby={nameError ? 'category-name-error' : undefined}
          value={catForm.name}
          maxLength={60}
          onChangeText={(name) => {
            setNameError(undefined);
            setCategoryDraft((current) => ({
              ...current,
              name: name === savedCategory.name ? undefined : name,
            }));
          }}
          style={[styles.input, nameError && styles.invalid]}
        />
        {nameError ? (
          <Text
            nativeID="category-name-error"
            role="alert"
            accessibilityLiveRegion="assertive"
            style={styles.fieldError}
          >
            ! {nameError}
          </Text>
        ) : null}
        {categorySwitches}
        {error ? actionError(error) : null}
        {categoryDirty ? (
          <Button
            label={r.save}
            busy={busy}
            onPress={async () => {
              await saveCategory();
            }}
          />
        ) : (
          <Button kind="link" disabled={busy} label={r.cancel} onPress={closeEditor} />
        )}
      </Card>
    );
  }

  const editCategory = useCallback(
    (id: string) => {
      setInfo('');
      setError('');
      setNameError(undefined);
      setEditor({ kind: 'category', id });
    },
    [setEditor],
  );

  function removeCategory(category: Category) {
    void run(
      async () => {
        await api.deleteStaffCategory(salon.orgId, category.id);
        return {
          categories: categories.filter((c) => c.id !== category.id),
          people: people.map((person) =>
            person.staffCategoryId === category.id ? { ...person, staffCategoryId: null } : person,
          ),
        };
      },
      r.removed,
      undefined,
      (current) => !current.categories.some((c) => c.id === category.id),
    ).then((ok) => {
      if (ok) setRemoving(null);
    });
  }

  function categoryCard(category: Category) {
    if (categoryId === category.id) return <View key={category.id}>{categoryEditor()}</View>;
    return (
      <CategorySummary
        key={category.id}
        category={category}
        r={r}
        busy={busy}
        onEdit={isOwner && catalog ? editCategory : undefined}
        onRemove={setRemoving}
        confirm={isOwner && removing === category.id ? removeCategory : undefined}
      />
    );
  }

  if (member && editing) return personPage(member, editing);

  return (
    <ScrollView
      key="list"
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.row}>
        <Button kind="link" label={r.back} onPress={goBack} />
      </View>
      <Heading>{r.title}</Heading>
      <Text style={styles.muted}>{r.hint}</Text>
      {access && !isOwner ? <Text style={styles.small}>{r.ownerOnly}</Text> : null}
      {info ? (
        <Text role="status" style={styles.info}>
          {info}
        </Text>
      ) : null}
      {error && !catForm ? actionError(error) : null}
      {loadFailure ? (
        <View style={{ gap: 8 }}>
          {actionError(errorText(loadFailure.cause, t) || t.error.network)}
          <Button
            label={t.retry}
            disabled={busy}
            onPress={() => {
              const signal = active.current?.signal;
              if (signal && !signal.aborted) {
                setLoadFailure(null);
                void load(signal, !catalog);
              }
            }}
          />
        </View>
      ) : null}

      {!catalog ? (
        !error && !loadFailure ? (
          <Text style={styles.muted}>{t.loading}</Text>
        ) : null
      ) : (
        <>
          <Text role="heading" aria-level={2} style={styles.section}>
            {r.people}
          </Text>
          {people.length === 0 ? (
            <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
              {r.noPeople}
            </Text>
          ) : null}
          {people.map(memberCard)}

          <Text role="heading" aria-level={2} style={styles.section}>
            {r.categories}
          </Text>
          <Text style={styles.small}>{r.categoriesHint}</Text>
          {categories.length === 0 ? (
            <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
              {r.noCategories}
            </Text>
          ) : null}
          {categories.map(categoryCard)}
          {categoryId === 'new' ? categoryEditor() : null}
          {isOwner && !catForm ? (
            <Button
              kind="secondary"
              disabled={busy}
              label={r.addCategory}
              onPress={() => editCategory('new')}
            />
          ) : null}
        </>
      )}
      {check.sheet}
    </ScrollView>
  );
}

export const CategorySummary = memo(function CategorySummary({
  category,
  r,
  busy,
  onEdit,
  onRemove,
  confirm,
}: {
  category: Category;
  r: Dictionary['rights'];
  busy: boolean;
  onEdit?: (id: string) => void;
  onRemove: (id: string | null) => void;
  confirm?: (category: Category) => void;
}) {
  return (
    <Card>
      <Text style={styles.name}>{category.name}</Text>
      {category.memberCount > 0 ? (
        <Text style={styles.muted}>{fill(r.members, { count: String(category.memberCount) })}</Text>
      ) : null}
      {confirm ? (
        <View style={{ gap: 8 }}>
          <Text style={styles.text}>{fill(r.removeAsk, { name: category.name })}</Text>
          <View style={styles.row}>
            <Button label={r.yes} busy={busy} onPress={() => confirm(category)} />
            <Button kind="secondary" disabled={busy} label={r.no} onPress={() => onRemove(null)} />
          </View>
        </View>
      ) : onEdit ? (
        <View style={styles.row}>
          <Button
            kind="secondary"
            disabled={busy}
            label={r.change}
            a11yLabel={`${r.change}: ${category.name}`}
            onPress={() => onEdit(category.id)}
          />
          <Button
            kind="link"
            disabled={busy}
            label={r.remove}
            a11yLabel={`${r.remove}: ${category.name}`}
            onPress={() => onRemove(category.id)}
          />
        </View>
      ) : null}
    </Card>
  );
});

const CategoryPicker = memo(function CategoryPicker({
  categories,
  defaultLabel,
  selected,
  busy,
  onSelect,
}: {
  categories: StaffCategoryList;
  defaultLabel: string;
  selected: string | null;
  busy: boolean;
  onSelect: (id: string | null) => void;
}) {
  const { fontScale } = useWindowDimensions();
  function option(id: string | null, name: string) {
    const on = selected === id;
    return (
      <Pressable
        key={id ?? 'default'}
        accessibilityLabel={name}
        accessibilityRole="button"
        aria-pressed={on}
        disabled={busy}
        accessibilityState={{ selected: on, disabled: busy }}
        onPress={() => onSelect(id)}
        style={[styles.chip, fontScale >= 1.5 && styles.fullWidth, on && styles.chipOn]}
      >
        <Text style={[styles.chipText, on && { color: colors.onAccent }]}>{name}</Text>
      </Pressable>
    );
  }
  return (
    <View style={styles.row}>
      {option(null, defaultLabel)}
      {categories.map((category) => option(category.id, category.name))}
    </View>
  );
});

const MemberPermission = memo(function MemberPermission({
  permission,
  label,
  r,
  allowed,
  value,
  busy,
  onChange,
}: {
  permission: PermissionKey;
  label: string;
  r: Dictionary['rights'];
  allowed: boolean;
  value: Exception;
  busy: boolean;
  onChange: (key: PermissionKey, value: Exception) => void;
}) {
  const { fontScale } = useWindowDimensions();
  const options: [Exception, string][] = [
    ['category', r.asCategory],
    ['yes', r.allow],
    ['no', r.deny],
  ];
  return (
    <View style={styles.perm}>
      <Text style={styles.text}>
        {label}
        <Text style={styles.small}> · {allowed ? r.allow : r.deny}</Text>
      </Text>
      <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map(([key, text]) => {
          const on = value === key;
          return (
            <Pressable
              key={key}
              accessibilityRole="radio"
              accessibilityLabel={`${label}: ${text}`}
              disabled={busy}
              accessibilityState={{ checked: on, disabled: busy }}
              aria-checked={on}
              onPress={() => onChange(permission, key)}
              style={[styles.seg, fontScale >= 1.5 && styles.fullWidth, on && styles.chipOn]}
            >
              <Text style={[styles.segText, on && { color: colors.onAccent }]}>{text}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
});

/** What rights set one by one come to: the level they start from, the category, the differences. */
function customSummary(
  rights: MemberRights,
  catalog: PermissionCatalog,
  category: Category | null,
  t: Dictionary,
) {
  const sections: readonly string[] = catalog.sections ?? [];
  return [
    t.rights.levels[rights.access],
    category?.name,
    ...permissionDifferences(catalog.permissions, category, rights.overrides)
      .filter(([key]) => rights.access === 'specialist_pro' || !sections.includes(key))
      .map(
        ([key, value]) => `${permissionLabel(key, t)} — ${value ? t.rights.allow : t.rights.deny}`,
      ),
  ]
    .filter(Boolean)
    .join('; ');
}

function LevelOption({
  name,
  hint,
  on,
  busy,
  onPress,
}: {
  name: string;
  hint: string;
  on: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={name}
      accessibilityHint={hint}
      accessibilityState={{ checked: on, disabled: busy }}
      aria-checked={on}
      disabled={busy}
      onPress={onPress}
      style={[styles.level, on && styles.levelOn]}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text style={styles.levelName}>{name}</Text>
        <Text style={styles.muted}>{hint}</Text>
      </View>
      <View style={[styles.radio, on && styles.radioOn]} />
    </Pressable>
  );
}

const CategoryPermission = memo(function CategoryPermission({
  permission,
  label,
  on,
  busy,
  onChange,
}: {
  permission: PermissionKey | SectionKey | OwnerGrant;
  label: string;
  on: boolean;
  busy: boolean;
  onChange(key: PermissionKey | SectionKey | OwnerGrant): void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      disabled={busy}
      accessibilityState={{ checked: on, disabled: busy }}
      aria-checked={on}
      onPress={() => onChange(permission)}
      style={styles.check}
    >
      <View style={[styles.box, on && styles.boxOn]}>
        {on ? <Text style={styles.tick}>✓</Text> : null}
      </View>
      <Text style={[styles.text, { flexShrink: 1, minWidth: 0 }]}>{label}</Text>
    </Pressable>
  );
});

export const MemberSummary = memo(function MemberSummary({
  member,
  category,
  catalog,
  expanded,
  onExpand,
  t,
  onEdit,
  disabled,
}: {
  member: Member;
  category: Category | null;
  catalog: PermissionCatalog;
  expanded: boolean;
  onExpand: (id: string | null) => void;
  t: Dictionary;
  disabled: boolean;
  onEdit?: (member: Member) => void;
}) {
  const r = t.rights;
  const level = levelOf(member);
  // The server ignores the category and the exceptions of the reception.
  const reception = level === 'reception';
  const exceptions = reception
    ? []
    : permissionDifferences(catalog.permissions, category, member.overrides).map(
        ([key, value]) => `${permissionLabel(key, t)} — ${value ? r.allow : r.deny}`,
      );
  return (
    <Card>
      <Text style={styles.name}>{member.user.name}</Text>
      <Text style={styles.muted}>
        {[
          r.levels[level],
          isCustom(memberRights(member), catalog) ? r.custom : null,
          reception ? null : category?.name,
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      {exceptions.length > 0 ? (
        <Text style={styles.small}>
          {r.exceptions}: {exceptions.join('; ')}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${r.allPermissions}: ${member.user.name}`}
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        onPress={() => onExpand(expanded ? null : member.membershipId)}
        style={styles.disclosure}
      >
        <Text style={styles.text}>
          {r.allPermissions} {expanded ? '▴' : '▾'}
        </Text>
      </Pressable>
      {expanded ? (
        <View style={{ gap: 4 }}>
          {Object.entries({
            ...(reception
              ? Object.fromEntries(
                  catalog.permissions.map(({ key }) => [key, member.permissions[key]]),
                )
              : effective(catalog.permissions, category, member.overrides)),
            ...Object.fromEntries(
              (catalog.sections ?? []).map((key) => [key, member.permissions[key]]),
            ),
          }).map(([key, allowed]) => (
            <Text key={key} style={styles.text}>
              {permissionLabel(key, t)} — {allowed ? r.allow : r.deny}
            </Text>
          ))}
        </View>
      ) : null}
      {onEdit ? (
        <View style={styles.row}>
          <Button
            kind="secondary"
            label={r.change}
            a11yLabel={`${r.change}: ${member.user.name}`}
            disabled={disabled}
            onPress={() => onEdit(member)}
          />
        </View>
      ) : null}
    </Card>
  );
});

const styles = themedStyles(() => ({
  page: { flex: 1 },
  footer: { padding: 12, gap: 8, backgroundColor: colors.card },
  levels: { gap: 10, marginTop: 6 },
  level: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    // The thick border of the chosen level takes its place from the padding.
    padding: 17,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    backgroundColor: colors.card,
  },
  levelOn: { padding: 15, borderWidth: 3, borderColor: colors.accent },
  levelName: { fontSize: 18, fontWeight: '700', color: colors.ink },
  radio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.tabInactive,
    backgroundColor: colors.card,
  },
  radioOn: { borderWidth: 7, borderColor: colors.accent },
  tune: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 6,
  },
  tuneText: { fontSize: 16, fontWeight: '600', color: colors.ink },
  screen: { padding: 20, gap: 10 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  section: {
    marginTop: 10,
    fontSize: 13,
    fontWeight: '700',
    color: colors.muted,
    letterSpacing: 1,
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
    letterSpacing: 1,
    marginBottom: 6,
  },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink },
  text: { fontSize: 15, color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  info: { color: colors.ink, fontSize: 15 },
  perm: { gap: 6, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
  invalid: { borderColor: colors.danger },
  fieldError: { color: colors.danger, fontSize: 15 },
  input: {
    minWidth: 0,
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
    marginBottom: 8,
  },
  disclosure: { minHeight: 44, justifyContent: 'center' },
  fullWidth: { width: '100%' },
  chip: {
    maxWidth: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { maxWidth: '100%', textAlign: 'center', fontSize: 15, color: colors.ink },
  seg: {
    maxWidth: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: colors.card,
  },
  segText: { maxWidth: '100%', textAlign: 'center', fontSize: 14, color: colors.ink },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  box: {
    flexShrink: 0,
    minWidth: 24,
    minHeight: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.accent,
    borderRadius: 6,
  },
  tick: { color: colors.onAccent, fontWeight: '700' },
  boxOn: { backgroundColor: colors.accent },
}));
