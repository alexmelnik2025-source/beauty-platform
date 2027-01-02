import { renderFormScroll } from '../FormScrollView';
import { currencySign } from '../money';
import { disabledServiceLabel } from '../locales/serviceStatus';
import { chipStyles } from './chipStyles';
import { ServiceImage } from './ProfilePhotos';
import { FormField } from '../formFields';
import { useFormDraft } from '../formDrafts';
import {
  memo,
  useContext,
  useSyncExternalStore,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { BackHandler, FlatList, Text, TextInput, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type NewService,
  type ServiceCategoryList,
  type StaffList,
  type StaffPrices,
} from '../api';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import {
  bookingProblem,
  byCategoryOrder,
  checkServiceRead,
  PriceListReads,
  orderedRows,
  saveOrder,
  categoryChoices,
  categoryName,
  copiedRates,
  copyForm,
  durationText,
  editServiceForm,
  movedCategoryOrder,
  movedOrder,
  newService,
  newServiceForm,
  priceInput,
  priceList,
  ratesChange,
  ratesForm,
  serviceChange,
  serviceMatches,
  serviceCopy,
  staffChange,
  staffChoices,
  toggled,
  visibleServiceGroups,
  type CopyForm,
  type NewServiceForm,
  type RatesForm,
  type Service,
} from '../services';
import { BusinessNetworkContext, Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { SalonReadCache, useScreenLifetime } from './HistoryScreen';
import { catalogServices, catalogStaff } from './HappyHoursScreen';
import { themedStyles } from '../theme';

const catalogCategories = new SalonReadCache<ServiceCategoryList>();
const catalogRates = new SalonReadCache<StaffPrices>();

const resources = ['services', 'categories', 'staff', 'rates'] as const;
type Resource = (typeof resources)[number];
const noNotice = () => null;
const noSubscription = () => () => {};

function createRetryKey() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `catalog-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  );
}

function rejectedCreate(e: unknown) {
  return (
    e instanceof ApiError &&
    e.status >= 400 &&
    e.status < 500 &&
    e.status !== 409 &&
    e.status !== 408
  );
}

function invalidCategoryName(e: unknown) {
  return (
    e instanceof ApiError &&
    e.code === 'VALIDATION_ERROR' &&
    e.details.some(({ path }) => path === 'name')
  );
}

function uncertain(e: unknown) {
  return !(e instanceof ApiError) || e.status >= 500 || e.code === 'VERSION_CONFLICT';
}

/**
 * Task 93: "Usługi" — the owner or a manager sees the price list by category and changes a
 * service's price, duration and "bookable online" from the phone; ↑ / ↓ set the order clients
 * see (task 253), and the categories' order too (task 255). "Duplikuj" makes a new service as a
 * copy of one (task 310); a service moves to another category, and a new category is added
 * at the end (task 311); who performs it is ticked in "Zmień" (task 312). "Nowa usługa" adds a
 * service from scratch (task 313); "Zmień" changes the name and the description too (task 314).
 * "Usuń" deletes a service that was never used (task 315); a category is renamed or deleted
 * from its heading (task 316). The break after a service and example photos when booking are set
 * in "Zmień" and in a new service (task 317). A specialist's own price and duration are set under
 * their tick in "Zmień" (task 318).
 */
export function ServicesScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  onBack: () => void;
}) {
  const { api, t, salon, locale, onBack } = props;
  const selection = salonSelectionKey(salon);
  const lifetime = useScreenLifetime(salon, selection);
  const u = t.services;
  const [services, setServices] = useState<Service[] | null>(null);
  const [categories, setCategories] = useState<ServiceCategoryList>([]);
  const groups = useMemo(() => services && priceList(services, categories), [services, categories]);
  const [fieldError, setFieldError] = useState<{
    field: keyof typeof u.problem | 'newCategory' | 'newCategoryName';
    name?: string;
    staffId?: string;
  } | null>(null);
  function problemAt(field: NonNullable<typeof fieldError>['field'], staffId?: string) {
    if (fieldError?.field !== field || fieldError.staffId !== staffId) return undefined;
    const key = field === 'newCategory' || field === 'newCategoryName' ? 'category' : field;
    return fill(u.problem[key], { name: fieldError.name ?? '' });
  }
  const [error, setError] = useState('');
  const network = useContext(BusinessNetworkContext);
  const notice = useSyncExternalStore(
    network?.subscribe ?? noSubscription,
    network?.snapshot ?? noNotice,
  );
  const [missing, setMissing] = useState<Partial<Record<Resource, string>>>({});
  const [loading, setLoading] = useState<readonly Resource[]>(resources);
  const unavailable = (key: Resource) => loading.includes(key) || !!missing[key];
  const catalogReady = !unavailable('services') && !unavailable('categories');
  const canCreate = catalogReady && !unavailable('staff');
  const canEdit = canCreate && !unavailable('rates');
  const loadError = notice?.retry ? t.error.network : Object.values(missing)[0];
  const [info, setInfo] = useState('');
  const [editDraft, setEditDraft, clearEdit] = useFormDraft<{
    id: string;
    fields: Partial<NewServiceForm>;
    rates: Record<string, Partial<RatesForm[string]>>;
  } | null>('services.edit', null);
  const editId = editDraft?.id;
  const [rates, setRates] = useState<StaffPrices>({ prices: [], durations: [] });
  const overrides = editDraft?.rates;
  const rateForm = useMemo(
    () => (editId ? ratesForm(rates, editId, overrides) : {}),
    [rates, editId, overrides],
  );

  /** Task 315: the service whose "Usuń" waits for a confirmation. */
  const [removeId, setRemoveId] = useState<string | null>(null);
  /** Task 316: the category being renamed (or deleted), with the name as typed. */
  const [categoryEdit, setCategoryEdit, clearCategoryEdit] = useFormDraft<{
    id: string;
    name?: string;
  } | null>('services.categoryEdit', null);
  /** Task 313: the form of a new service; null = closed. */
  const [newDraft, setNewDraft, clearNew] = useFormDraft<{
    fields: Partial<NewServiceForm>;
    more: boolean;
  } | null>('services.fresh', null);
  /** Task 312: the salon's specialists (who performs a service). */
  const [staff, setStaff] = useState<StaffList>([]);
  /** Task 311: the name of a new category, as typed. */
  const [query, setQuery] = useState('');
  const [activeOnly, setActiveOnly] = useState(false);
  const [options, setOptions] = useState(false);
  const [rowOptions, setRowOptions] = useState<string | null>(null);
  const [newCategory, setNewCategory, clearNewCategory] = useFormDraft('services.newCategory', '');
  const [busy, setBusy] = useState(false);
  /** Task 310: the service being copied, and the copy's name, price, duration, online. */
  const [copyDraft, setCopyDraft, clearCopy] = useFormDraft<{
    id: string;
    fields: Partial<CopyForm>;
  } | null>('services.copy', null);
  const copyId = copyDraft?.id;
  const fresh =
    newDraft && groups && canCreate
      ? { ...newServiceForm(categories, staff), ...newDraft.fields }
      : null;
  const serviceOptions = newDraft?.more ?? false;

  function setServiceOptions(more: boolean) {
    setNewDraft((draft) => draft && { ...draft, more });
  }

  function changeNew(fields: Partial<NewServiceForm>) {
    if (fieldError && Object.hasOwn(fields, fieldError.field)) setFieldError(null);
    setNewDraft((draft) => draft && { ...draft, fields: { ...draft.fields, ...fields } });
  }

  function changeEdit(fields: Partial<NewServiceForm>) {
    if (fieldError && Object.hasOwn(fields, fieldError.field)) setFieldError(null);
    setEditDraft((draft) => draft && { ...draft, fields: { ...draft.fields, ...fields } });
  }

  function changeCopy(fields: Partial<CopyForm>) {
    if (fieldError && Object.hasOwn(fields, fieldError.field)) setFieldError(null);
    setCopyDraft((draft) => draft && { ...draft, fields: { ...draft.fields, ...fields } });
  }

  const writing = useRef(false);
  // A dropped POST response leaves the draft open. Only reconcile a retry of the same
  // request, and never reuse a service that was already listed before the first attempt.
  const [pendingCreate, setPendingCreate] = useFormDraft<{
    known: string[];
    retryKey: string;
    body: NewService;
  } | null>('services.pendingCreate', null);
  function serviceKey(service: NewService) {
    const {
      name,
      description,
      durationMinutes,
      bufferMinutes,
      priceGrosze,
      active,
      categoryId,
      color,
      wishPhotos,
      staffIds,
    } = service;
    return JSON.stringify([
      name,
      description,
      durationMinutes,
      bufferMinutes,
      priceGrosze,
      active,
      categoryId,
      color,
      wishPhotos,
      [...staffIds].sort(),
    ]);
  }

  async function createService(body: NewService) {
    const key = serviceKey(body);
    const pending = pendingCreate && serviceKey(pendingCreate.body) === key ? pendingCreate : null;
    if (pending) {
      const current = await checkServiceRead((signal) =>
        api.services(salon.orgId, salon.locationId, signal),
      );
      const known = new Set(pending.known);
      const matches = current.filter((row) => !known.has(row.id) && serviceKey(row) === key);
      if (matches.length > 1) throw new ApiError(409, 'Ambiguous service creation');
      if (matches[0]) {
        setPendingCreate(null);
        return matches[0];
      }
    }
    // The server compares the exact JSON, including the order of the staff ids.
    const request = pending ?? {
      known: services?.map((row) => row.id) ?? [],
      retryKey: createRetryKey(),
      body,
    };
    setPendingCreate(request);
    try {
      const result = await api.createService(
        salon.orgId,
        salon.locationId,
        request.body,
        request.retryKey,
      );
      setPendingCreate(null);
      return result;
    } catch (e) {
      if (rejectedCreate(e)) setPendingCreate(null);
      throw e;
    }
  }

  function serviceError(e: unknown) {
    const fields = {
      name: 'name',
      description: 'description',
      priceGrosze: 'price',
      durationMinutes: 'duration',
      bufferMinutes: 'buffer',
    } as const;
    if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') {
      const path = e.details.find((detail) => Object.hasOwn(fields, detail.path))?.path;
      if (path) {
        const field = fields[path as keyof typeof fields];
        if (newDraft && field === 'buffer') setServiceOptions(true);
        setFieldError({ field });
        return;
      }
    }
    setError(errorText(e, t) || t.error.network);
  }

  const [errorAt, setErrorAt] = useState('');
  function beginWrite(target = '') {
    if (writing.current) return false;
    setInfo('');
    setError('');
    setErrorAt(target);
    catalogServices.clear(salon);
    catalogCategories.clear(salon);
    catalogRates.clear(salon);
    writing.current = true;
    setBusy(true);
    return true;
  }

  function endWrite() {
    writing.current = false;
    setBusy(false);
  }

  // Publish confirmed rows only. Optimistic reorder positions stay on this screen.
  useEffect(() => {
    if (busy || error || !services || loading.length || Object.keys(missing).length) return;
    if (catalogServices.peek(salon, selection) !== services)
      catalogServices.set(salon, services, selection);
    if (catalogCategories.peek(salon, selection) !== categories)
      catalogCategories.set(salon, categories, selection);
    if (catalogRates.peek(salon, selection) !== rates) catalogRates.set(salon, rates, selection);
  }, [salon, selection, services, categories, rates, busy, error, loading, missing]);

  const [requests] = useState(() => new PriceListReads());
  const load = useCallback(
    (keys: readonly Resource[] = resources, reuse = false) => {
      const args = [salon.orgId, salon.locationId] as const;
      setLoading((current) => [...new Set([...current, ...keys])]);
      setMissing((current) => {
        const next = { ...current };
        for (const key of keys) delete next[key];
        return next;
      });
      for (const key of keys) {
        const run = <T,>(
          cache: SalonReadCache<T>,
          read: (signal: AbortSignal) => Promise<T>,
          apply: (data: T) => void,
        ) => {
          if (!reuse) cache.clear(salon);
          void requests.load(
            key,
            (signal) => cache.read(salon, () => read(signal), selection, signal),
            () => load([key]),
            apply,
            (e) => {
              cache.clear(salon);
              setMissing((current) => ({ ...current, [key]: errorText(e, t) || t.error.network }));
            },
            () => setLoading((current) => current.filter((k) => k !== key)),
          );
        };
        switch (key) {
          case 'services':
            run(catalogServices, (signal) => api.services(...args, signal), setServices);
            break;
          case 'categories':
            run(
              catalogCategories,
              (signal) => api.serviceCategories(...args, signal),
              setCategories,
            );
            break;
          case 'staff':
            run(catalogStaff, (signal) => api.staff(...args, signal), setStaff);
            break;
          case 'rates':
            run(catalogRates, (signal) => api.staffPrices(...args, signal), setRates);
            break;
        }
      }
    },
    [api, salon, selection, t, requests],
  );

  // A restored draft only owns the edited fields. Refresh the base version and
  // untouched fields before allowing the user to save over a colleague's changes.
  const [restoringEdit] = useState(Boolean(editId || copyId || categoryEdit));
  useEffect(() => {
    load(resources, !restoringEdit);
    return () => requests.clear();
  }, [load, requests, restoringEdit]);

  function refresh() {
    if (notice?.retry) return notice.retry();
    const failed = resources.filter((key) => missing[key]);
    if (failed.length) load(failed);
  }

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  function edit(service: Service) {
    clearCopy();
    clearNew();
    setEditDraft({ id: service.id, fields: {}, rates: {} });
    setError('');
    setFieldError(null);
    setInfo('');
  }

  // Staff and rate PUTs replace entire lists. Re-read an unconfirmed step before computing a retry.
  const pendingStep = useRef<{ id: string; key: 'services' | 'rates' } | null>(null);
  async function saveRates(
    id: string,
    own: {
      prices: ReturnType<typeof copiedRates>['prices'] | null;
      durations: ReturnType<typeof copiedRates>['durations'] | null;
    },
  ) {
    const args = [salon.orgId, salon.locationId, id] as const;
    if (own.prices) {
      pendingStep.current = { id, key: 'rates' };
      setRates(await api.saveStaffPrices(...args, own.prices));
      pendingStep.current = null;
    }
    if (own.durations) {
      pendingStep.current = { id, key: 'rates' };
      setRates(await api.saveStaffDurations(...args, own.durations));
      pendingStep.current = null;
    }
  }

  async function save(service: Service, form: NewServiceForm) {
    if (!canEdit || !beginWrite(service.id)) return;
    try {
      let currentRates = rates;
      const pending = pendingStep.current;
      const retry = pending?.id === service.id;
      if (retry) {
        if (pending.key === 'rates') {
          currentRates = await checkServiceRead((signal) =>
            api.staffPrices(salon.orgId, salon.locationId, signal),
          );
          setRates(currentRates);
        } else {
          const list = await checkServiceRead((signal) =>
            api.services(salon.orgId, salon.locationId, signal),
          );
          setServices(list);
          const latest = list.find((row) => row.id === service.id);
          if (!latest) return setError(u.conflict);
          service = latest;
          form = editServiceForm(latest, editDraft?.fields);
        }
        pendingStep.current = null;
      }
      const checked = serviceChange(
        service,
        form.newCategoryName === undefined ? form : { ...form, categoryId: service.categoryId },
      );
      setError('');
      setFieldError(null);
      if (!checked.ok) {
        return setFieldError({ field: checked.problem });
      }
      const people = staffChange(service, form.staffIds);
      // Task 318: own prices and durations — checked against the new price and duration.
      const own = ratesChange(
        currentRates,
        {
          id: service.id,
          priceGrosze: checked.change?.priceGrosze ?? service.priceGrosze,
          durationMinutes: checked.change?.durationMinutes ?? service.durationMinutes,
        },
        currentRates === rates ? rateForm : ratesForm(currentRates, service.id, overrides),
        form.staffIds,
      );
      if (!own.ok) {
        const who = staff.find((m) => m.id === own.staffId)?.displayName ?? '';
        return setFieldError({
          field: own.problem,
          staffId: own.staffId,
          name: who,
        });
      }
      if (
        form.newCategoryName === undefined &&
        !checked.change &&
        !people &&
        !own.prices &&
        !own.durations
      ) {
        clearEdit();
        return setInfo(retry ? fill(u.saved, { name: service.name }) : u.nothing);
      }
      const categoryId = await resolveCategory(form);
      if (categoryId === undefined) return;
      const change =
        categoryId === service.categoryId
          ? checked.change
          : { version: service.version, ...checked.change, categoryId };
      const args = [salon.orgId, salon.locationId] as const;
      const remember = (saved: Service) =>
        setServices((list) => list?.map((row) => (row.id === saved.id ? saved : row)) ?? null);
      if (change) {
        try {
          remember(await api.updateService(...args, service.id, change));
        } catch (e) {
          if (!uncertain(e)) throw e;
          const list = await checkServiceRead((signal) => api.services(...args, signal));
          setServices(list);
          const latest = list.find((row) => row.id === service.id);
          if (!latest || !serviceMatches(latest, change)) throw e;
        }
      }
      if (people) {
        pendingStep.current = { id: service.id, key: 'services' };
        remember(await api.setServiceStaff(...args, service.id, people));
        pendingStep.current = null;
      }
      await saveRates(service.id, own);
      clearEdit();
      setInfo(fill(u.saved, { name: checked.change?.name ?? service.name }));
      setError('');
      setFieldError(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') setError(u.conflict);
      else serviceError(e);
    } finally {
      endWrite();
    }
  }

  /** Task 310: "Duplikuj" — the copy's form, filled as the service. Nothing is created yet. */
  function duplicate(service: Service) {
    setPendingCreate(null);
    clearEdit();
    clearNew();
    setCopyDraft({ id: service.id, fields: {} });
    setError('');
    setFieldError(null);
    setInfo('');
  }

  /**
   * Task 310: creates the copy (as the cabinet's "Duplikuj", task 251) with the specialists'
   * own prices and durations of the source; it lands at the end of its category.
   */
  async function saveCopy(source: Service, copy: CopyForm) {
    if (!canEdit) return;
    const checked = serviceCopy(source, copy);
    setError('');
    setFieldError(null);
    if (!checked.ok) return setFieldError({ field: checked.problem });
    if (!beginWrite(source.id)) return;
    let created: Service | undefined;
    let sourceRates: RatesForm = {};
    try {
      const rates = await checkServiceRead((signal) =>
        api.staffPrices(salon.orgId, salon.locationId, signal),
      );
      setRates(rates);
      sourceRates = ratesForm(rates, source.id);
      created = await createService(checked.service);
      const own = copiedRates(rates, source.id, created.staffIds);
      await saveRates(created.id, {
        prices: own.prices.length ? own.prices : null,
        durations: own.durations.length ? own.durations : null,
      });
      clearCopy();
      setInfo(fill(u.copied, { name: created.name }));
      setError('');
      setFieldError(null);
      load(['services']);
    } catch (e) {
      // Creation succeeded. Retry the remaining rates from the new service's editor.
      if (created) {
        const saved = created;
        setServices((list) => [...(list ?? []), saved]);
        clearCopy();
        setEditDraft({ id: saved.id, fields: {}, rates: sourceRates });
        setRowOptions(saved.id);
        setErrorAt(saved.id);
        setError(errorText(e, t) || t.error.network);
      } else serviceError(e);
    } finally {
      endWrite();
    }
  }

  /**
   * Task 315: deletes a service that was never used. With visits, a reward or a coupon the server
   * keeps it (SERVICE_IN_USE) — the owner hides it from online booking instead.
   */
  async function remove(service: Service) {
    if (!beginWrite(service.id)) return;
    try {
      try {
        await api.deleteService(salon.orgId, salon.locationId, service.id);
        setServices((list) => list?.filter((row) => row.id !== service.id) ?? null);
      } catch (e) {
        if (!uncertain(e) && !(e instanceof ApiError && e.status === 404)) throw e;
        const list = await checkServiceRead((signal) =>
          api.services(salon.orgId, salon.locationId, signal),
        );
        setServices(list);
        if (list.some((row) => row.id === service.id)) throw e;
      }
      setRemoveId(null);
      setInfo(fill(u.removed, { name: service.name }));
      setError('');
      setFieldError(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'SERVICE_IN_USE') setRemoveId(null);
      setError(
        e instanceof ApiError && e.code === 'SERVICE_IN_USE'
          ? fill(u.inUse, { name: service.name })
          : errorText(e, t) || t.error.network,
      );
    } finally {
      endWrite();
    }
  }

  /** Task 316: the category's new name (the server checks the version that was read). */
  async function renameCategory() {
    if (!categoryEdit) return;
    const category = categories.find((c) => c.id === categoryEdit.id);
    if (!category) return clearCategoryEdit();
    const name = categoryName(categoryEdit.name ?? category.name);
    setFieldError(null);
    if (!name) return setFieldError({ field: 'category' });
    if (name === category.name) {
      clearCategoryEdit();
      return setInfo(u.nothing);
    }
    if (!beginWrite('category:' + category.id)) return;
    try {
      try {
        const saved = await api.renameServiceCategory(
          salon.orgId,
          salon.locationId,
          category.id,
          name,
          category.version,
        );
        setCategories((list) => list.map((row) => (row.id === category.id ? saved : row)));
      } catch (e) {
        if (!uncertain(e)) throw e;
        const list = await checkServiceRead((signal) =>
          api.serviceCategories(salon.orgId, salon.locationId, signal),
        );
        setCategories(list);
        if (!list.some((row) => row.id === category.id && row.name === name)) throw e;
      }
      clearCategoryEdit();
      setInfo(fill(u.saved, { name }));
      setFieldError(null);
    } catch (e) {
      if (invalidCategoryName(e)) return setFieldError({ field: 'category' });
      setError(
        e instanceof ApiError && e.code === 'VERSION_CONFLICT'
          ? u.conflict
          : errorText(e, t) || t.error.network,
      );
    } finally {
      endWrite();
    }
  }

  /** Task 316: deletes the category; its services stay, in "Bez kategorii". */
  async function removeCategory(id: string, name: string) {
    if (!beginWrite('category:' + id)) return;
    try {
      try {
        await api.deleteServiceCategory(salon.orgId, salon.locationId, id);
        setCategories((list) => list.filter((row) => row.id !== id));
      } catch (e) {
        if (!uncertain(e) && !(e instanceof ApiError && e.status === 404)) throw e;
        const list = await checkServiceRead((signal) =>
          api.serviceCategories(salon.orgId, salon.locationId, signal),
        );
        setCategories(list);
        if (list.some((row) => row.id === id)) throw e;
      }
      clearCategoryEdit();
      setInfo(fill(u.categoryRemoved, { name }));
      setError('');
      setFieldError(null);
      load(['services']);
    } catch (e) {
      setError(errorText(e, t) || t.error.network);
    } finally {
      endWrite();
    }
  }

  /** Task 313: an empty form of a new service. */
  function startNew() {
    setPendingCreate(null);
    clearEdit();
    clearCopy();
    setNewDraft({ fields: {}, more: false });
    setError('');
    setFieldError(null);
    setInfo('');
  }

  /** Task 313: creates the service; it lands at the end of its category. */
  async function saveNew() {
    if (!fresh || !canCreate) return;
    const checked = newService(fresh);
    setError('');
    setFieldError(null);
    if (!checked.ok) {
      if (checked.problem === 'buffer') setServiceOptions(true);
      return setFieldError({ field: checked.problem });
    }
    if (!beginWrite()) return;
    try {
      const categoryId = await resolveCategory(fresh);
      if (categoryId === undefined) return;
      const created = await createService({
        ...checked.service,
        categoryId,
      });
      clearNew();
      setInfo(fill(u.copied, { name: created.name }));
      setError('');
      setFieldError(null);
      load(['services']);
    } catch (e) {
      serviceError(e);
    } finally {
      endWrite();
    }
  }

  /** Task 312: ticks of who performs a service (also of a new one, task 313). */
  function performersPicker(
    staffIds: string[],
    onChange: (staffIds: string[]) => void,
    /** Task 318: what is shown under a ticked specialist (own price and duration in "Zmień"). */
    under?: (staffId: string, name: string) => ReactNode,
  ) {
    return (
      <>
        <Text style={styles.label}>{u.performers}</Text>
        {staffChoices(staff, staffIds).map((member) => {
          const on = staffIds.includes(member.id);
          const label = member.active
            ? member.displayName
            : `${member.displayName} · ${u.inactive}`;
          return (
            <View key={member.id} style={{ gap: 6 }}>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel={label}
                accessibilityState={{ checked: on }}
                aria-checked={on}
                onPress={() => onChange(toggled(staffIds, member.id))}
                style={styles.check}
              >
                <Text style={[styles.box, on && styles.boxOn]}>{on ? '✓' : ''}</Text>
                <Text style={[styles.text, { flexShrink: 1 }]}>{label}</Text>
              </Pressable>
              {on && under ? under(member.id, member.displayName) : null}
            </View>
          );
        })}
        {staffIds.length === 0 ? <Text style={styles.warn}>{u.nobody}</Text> : null}
      </>
    );
  }

  /**
   * Task 318: a ticked specialist's own price and duration; empty = the service's (shown as the
   * placeholder).
   */
  function ownRates(service: Service, staffId: string, name: string) {
    const row = rateForm[staffId] ?? { price: '', duration: '' };
    const set = (change: { price?: string; duration?: string }) => {
      const field = change.price === undefined ? 'staffDuration' : 'staffPrice';
      if (problemAt(field, staffId)) setFieldError(null);
      setEditDraft(
        (draft) =>
          draft && {
            ...draft,
            rates: { ...draft.rates, [staffId]: { ...draft.rates[staffId], ...change } },
          },
      );
    };
    const priceLabel = fill(u.ownPrice, { name, currency: currencySign(salon.currency) });
    const durationLabel = fill(u.ownDuration, { name });
    return (
      <View style={{ gap: 6, paddingLeft: 34 }}>
        <Text style={styles.muted}>{fill(u.ownHint, { name })}</Text>
        <View style={styles.row}>
          <FormField
            error={problemAt('staffPrice', staffId)}
            accessibilityLabel={priceLabel}
            value={row.price}
            onChangeText={(price) => set({ price })}
            keyboardType="decimal-pad"
            placeholder={
              Number.isFinite(service.priceGrosze)
                ? `${priceInput(service.priceGrosze)} ${currencySign(salon.currency)}`
                : undefined
            }
            containerStyle={styles.small}
            style={[styles.input, { paddingVertical: 8 }]}
          />
          <FormField
            error={problemAt('staffDuration', staffId)}
            accessibilityLabel={durationLabel}
            value={row.duration}
            onChangeText={(duration) => set({ duration })}
            keyboardType="number-pad"
            placeholder={
              Number.isFinite(service.durationMinutes)
                ? `${service.durationMinutes} ${u.units.min}`
                : undefined
            }
            containerStyle={styles.small}
            style={[styles.input, { paddingVertical: 8 }]}
          />
        </View>
      </View>
    );
  }

  /** Task 314: the name and the description of a service (also of a new one, task 313). */
  function nameFields(
    value: { name: string; description: string },
    onChange: (change: { name?: string; description?: string }) => void,
  ) {
    return (
      <>
        <Text style={styles.label}>{u.name}</Text>
        <FormField
          error={problemAt('name')}
          accessibilityLabel={u.name}
          value={value.name}
          onChangeText={(name) => onChange({ name })}
          maxLength={100}
          style={styles.input}
        />
        <Text style={styles.label}>{u.description}</Text>
        <FormField
          error={problemAt('description')}
          accessibilityLabel={u.description}
          value={value.description}
          onChangeText={(description) => onChange({ description })}
          maxLength={500}
          multiline
          placeholder={u.descriptionPlaceholder}
          style={[styles.input, { minHeight: 72, textAlignVertical: 'top' }]}
        />
      </>
    );
  }

  /** Task 317: the break after the service and example photos (also of a new one). */
  function extraFields(
    value: { buffer: string; wishPhotos: boolean },
    onChange: (change: { buffer?: string; wishPhotos?: boolean }) => void,
  ) {
    return (
      <>
        <Text style={styles.label}>{u.buffer}</Text>
        <FormField
          error={problemAt('buffer')}
          accessibilityLabel={u.buffer}
          value={value.buffer}
          onChangeText={(buffer) => onChange({ buffer })}
          keyboardType="number-pad"
          style={styles.input}
        />
        <Text style={styles.muted}>{u.bufferHint}</Text>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={u.photosAsk}
          accessibilityState={{ checked: value.wishPhotos }}
          aria-checked={value.wishPhotos}
          onPress={() => onChange({ wishPhotos: !value.wishPhotos })}
          style={styles.check}
        >
          <Text style={[styles.box, value.wishPhotos && styles.boxOn]}>
            {value.wishPhotos ? '✓' : ''}
          </Text>
          <View style={{ flexShrink: 1 }}>
            <Text style={styles.text}>{u.photosAsk}</Text>
            <Text style={styles.muted}>{u.photosAskHint}</Text>
          </View>
        </Pressable>
      </>
    );
  }

  /** Task 311: a new category at the end of the order; the owner then puts services in it. */
  async function addCategory() {
    const name = categoryName(newCategory);
    setFieldError(null);
    if (!name) return setFieldError({ field: 'newCategory' });
    if (!beginWrite('newCategory')) return;
    try {
      await createCategory(name);
      clearNewCategory();
      setInfo(fill(u.categoryAdded, { name }));
    } catch (e) {
      if (invalidCategoryName(e)) return setFieldError({ field: 'newCategory' });
      setError(errorText(e, t) || t.error.network);
    } finally {
      endWrite();
    }
  }

  const [pendingCategory, setPendingCategory] = useFormDraft<{
    name: string;
    known: string[];
    retryKey: string;
  } | null>('services.pendingCategory', null);
  async function createCategory(name: string) {
    const args = [salon.orgId, salon.locationId] as const;
    let before = categories;
    if (pendingCategory?.name === name) {
      before = await checkServiceRead((signal) => api.serviceCategories(...args, signal));
      setCategories(before);
      const matches = before.filter(
        (row) => row.name === name && !pendingCategory.known.includes(row.id),
      );
      if (matches.length > 1) throw new ApiError(409, 'Ambiguous category creation');
      if (matches[0]) {
        setPendingCategory(null);
        return matches[0];
      }
    }
    const retryKey =
      (pendingCategory?.name === name && pendingCategory.retryKey) || createRetryKey();
    setPendingCategory({ name, known: before.map((row) => row.id), retryKey });
    try {
      const created = await api.createServiceCategory(...args, name, retryKey);
      setPendingCategory(null);
      setCategories([...before, created]);
      return created;
    } catch (e) {
      if (rejectedCreate(e)) setPendingCategory(null);
      throw e;
    }
  }

  async function resolveCategory(form: NewServiceForm) {
    if (form.newCategoryName === undefined) return form.categoryId;
    const name = categoryName(form.newCategoryName);
    if (!name) {
      setFieldError({ field: 'newCategoryName' });
      return undefined;
    }
    const existing = categories.find((row) => row.name === name);
    if (existing && pendingCategory?.name !== name) return existing.id;
    try {
      return (await createCategory(name)).id;
    } catch (e) {
      // Both requests validate "name". Handle the category before saving the service.
      if (!invalidCategoryName(e)) throw e;
      setFieldError({ field: 'newCategoryName' });
      return undefined;
    }
  }

  function serviceCategoryField(
    form: NewServiceForm,
    change: (fields: Partial<NewServiceForm>) => void,
  ) {
    return (
      <>
        {categoryPicker(form.newCategoryName === undefined ? form.categoryId : '', (categoryId) =>
          change({ categoryId, newCategoryName: undefined }),
        )}
        {form.newCategoryName === undefined ? (
          <Button
            kind="link"
            label={u.newCategory}
            onPress={() => change({ newCategoryName: '' })}
          />
        ) : (
          <FormField
            accessibilityLabel={u.categoryNameLabel}
            value={form.newCategoryName}
            error={problemAt('newCategoryName')}
            maxLength={60}
            placeholder={u.newCategoryPlaceholder}
            style={styles.input}
            onChangeText={(newCategoryName) => change({ newCategoryName })}
          />
        )}
      </>
    );
  }

  /** Task 311: the category of a service (or of its copy) — radio chips, "Bez kategorii" last. */
  function categoryPicker(value: string | null, onChange: (id: string | null) => void) {
    const options = [
      ...categoryChoices(categories).map((c) => ({ id: c.id as string | null, name: c.name })),
      { id: null, name: u.other },
    ];
    return (
      <>
        <Text style={styles.label}>{u.category}</Text>
        <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={u.category}>
          {options.map((option) => {
            const on = option.id === value;
            return (
              <Pressable
                key={option.id ?? '-'}
                accessibilityRole="radio"
                accessibilityLabel={option.name}
                accessibilityState={{ checked: on }}
                aria-checked={on}
                onPress={() => onChange(option.id)}
                style={[styles.chip, on && styles.chipOn]}
              >
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{option.name}</Text>
              </Pressable>
            );
          })}
        </View>
      </>
    );
  }

  type OrderKind = 'services' | 'categories';
  const sorting = useRef<{ kind: OrderKind; ids: string[] } | null>(null);
  const [moving, setMoving] = useState<OrderKind | null>(null);

  async function reorder(kind: OrderKind, id: string, step: -1 | 1) {
    if (!services || !catalogReady) return;
    const pending = sorting.current;
    if (pending && pending.kind !== kind) return;
    const list = pending?.kind === 'services' ? orderedRows(services, pending.ids) : services;
    const cats = pending?.kind === 'categories' ? orderedRows(categories, pending.ids) : categories;
    const current = priceList(list, cats);
    const ids =
      kind === 'services'
        ? movedOrder(current, id, step)
        : movedCategoryOrder(cats, current, id, step);
    if (!ids || (!pending && !beginWrite())) return;
    if (kind === 'services') setServices(orderedRows(list, ids));
    else setCategories(orderedRows(cats, ids));
    if (pending) {
      pending.ids = ids;
      return;
    }
    const signal = lifetime.current?.signal;
    const job = { kind, ids };
    sorting.current = job;
    setMoving(kind);
    const args = [salon.orgId, salon.locationId] as const;
    async function persist<T>(
      write: (order: string[]) => Promise<T>,
      read: (signal: AbortSignal) => Promise<T>,
      idsOf: (rows: T) => string[],
      apply: (rows: T) => void,
    ) {
      let checked: T | undefined;
      try {
        const saved = await saveOrder(
          () => job.ids,
          write,
          async () => {
            if (signal?.aborted) throw new Error('Screen closed');
            checked = undefined;
            checked = await checkServiceRead(read);
            return checked;
          },
          idsOf,
        );
        apply(saved);
      } catch (error) {
        // Restore the server order before accepting another move.
        if (checked) apply(checked);
        else if (!signal?.aborted) load([kind]);
        throw error;
      }
    }
    try {
      if (kind === 'services') {
        await persist(
          (order) => api.reorderServices(...args, order),
          (signal) => api.services(...args, signal),
          (rows) => priceList(rows, categories).flatMap((g) => g.services.map((s) => s.id)),
          setServices,
        );
        if (!signal?.aborted) load(['categories']);
      } else {
        await persist(
          (order) => api.reorderServiceCategories(...args, order),
          (signal) => api.serviceCategories(...args, signal),
          (rows) => [...rows].sort(byCategoryOrder).map((c) => c.id),
          setCategories,
        );
        if (!signal?.aborted) load(['services']);
      }
      setInfo(u.orderSaved);
      setFieldError(null);
    } catch (e) {
      setError(errorText(e, t) || t.error.network);
    } finally {
      sorting.current = null;
      setMoving(null);
      endWrite();
    }
  }

  const namedCategories = useMemo(() => groups?.filter((group) => group.id).length ?? 0, [groups]);
  const visibleGroups = useMemo(
    () => visibleServiceGroups(groups ?? [], query, activeOnly, [editId, copyId, removeId]),
    [groups, query, activeOnly, editId, copyId, removeId],
  );
  const toggleRow = useCallback((id: string) => {
    setRowOptions((current) => (current === id ? null : id));
  }, []);

  const items = useMemo(
    () =>
      visibleGroups.flatMap(({ group, groupIndex, rows }) => [
        { key: 'category:' + group.id, group, groupIndex, row: null },
        ...rows.map((row) => ({ key: 'service:' + row.service.id, group, groupIndex, row })),
      ]),
    [visibleGroups],
  );

  // A refresh after a failed write can remove the row that would show its error.
  const hasErrorTarget =
    errorAt === 'newCategory'
      ? options && !!groups
      : !!errorAt && items.some(({ row, key }) => (row ? row.service.id : key) === errorAt);

  const header = (
    <View style={{ gap: 12 }}>
      <View style={styles.row}>
        <Button kind="link" label={u.back} onPress={onBack} />
      </View>
      <Heading>{u.title}</Heading>
      {groups && !fresh ? (
        <Button label={u.addService} disabled={busy || !canCreate} onPress={startNew} />
      ) : null}
      {info ? (
        <Text role="status" style={styles.info}>
          {info}
        </Text>
      ) : null}
      {error && !hasErrorTarget ? <ErrorText>{error}</ErrorText> : null}
      {loadError ? (
        <>
          <ErrorText>{loadError}</ErrorText>
          <Button
            kind="secondary"
            disabled={!notice?.retry && busy}
            label={t.day.refresh}
            onPress={refresh}
          />
        </>
      ) : null}

      {fresh ? (
        <Card>
          <View style={{ gap: 10 }}>
            {services?.length === 0 && (
              <View style={{ gap: 4 }}>
                <Text style={styles.label}>{u.templateLabel}</Text>
                <View style={styles.row}>
                  {[
                    { name: u.haircutName, category: u.haircutCategory },
                    { name: u.beardName, category: u.beardCategory },
                  ].map(({ name, category }) => (
                    <Button
                      key={name}
                      kind="secondary"
                      label={name}
                      onPress={() => changeNew({ name, newCategoryName: category })}
                    />
                  ))}
                </View>
              </View>
            )}
            {nameFields(fresh, changeNew)}
            {serviceCategoryField(fresh, changeNew)}
            <Text style={styles.label}>
              {fill(u.price, { currency: currencySign(salon.currency) })}
            </Text>
            <FormField
              error={problemAt('price')}
              accessibilityLabel={fill(u.price, { currency: currencySign(salon.currency) })}
              value={fresh.price}
              onChangeText={(price) => changeNew({ price })}
              keyboardType="decimal-pad"
              placeholder="90"
              style={styles.input}
            />
            <Text style={styles.label}>{u.duration}</Text>
            <FormField
              error={problemAt('duration')}
              accessibilityLabel={u.duration}
              value={fresh.duration}
              onChangeText={(duration) => changeNew({ duration })}
              keyboardType="number-pad"
              style={styles.input}
            />
            <Button
              kind="link"
              label={`${t.navigation.more} ${serviceOptions ? '▾' : '▸'}`}
              expanded={serviceOptions}
              onPress={() => setServiceOptions(!serviceOptions)}
            />
            {serviceOptions ? (
              <>
                {extraFields(fresh, changeNew)}
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityLabel={u.active}
                  accessibilityState={{ checked: fresh.active }}
                  aria-checked={fresh.active}
                  onPress={() => changeNew({ active: !fresh.active })}
                  style={styles.check}
                >
                  <Text style={[styles.box, fresh.active && styles.boxOn]}>
                    {fresh.active ? '✓' : ''}
                  </Text>
                  <Text style={[styles.text, { flexShrink: 1 }]}>{u.active}</Text>
                </Pressable>
                {performersPicker(fresh.staffIds, (staffIds) => changeNew({ staffIds }))}
                <Text style={styles.muted}>{u.newServiceHint}</Text>
              </>
            ) : null}
            <View style={styles.row}>
              <Button
                label={u.save}
                busy={busy}
                disabled={!canCreate}
                onPress={() => void saveNew()}
              />
              <Button kind="secondary" label={u.cancel} disabled={busy} onPress={clearNew} />
            </View>
          </View>
        </Card>
      ) : null}
      {groups && groups.length > 0 ? (
        <>
          <ServiceSearch t={t} onSearch={setQuery} />
          {services?.some((service) => !service.active) ? (
            <View style={styles.row}>
              <Button
                kind="secondary"
                label={t.navigation.all}
                compact
                selected={!activeOnly}
                onPress={() => setActiveOnly(false)}
              />
              <Button
                kind="secondary"
                label={t.navigation.active}
                compact
                selected={activeOnly}
                onPress={() => setActiveOnly(true)}
              />
            </View>
          ) : null}
        </>
      ) : null}

      {groups ? (
        <Button
          kind="link"
          label={`${t.navigation.serviceCategories} ${options ? '▾' : '▸'}`}
          expanded={options}
          onPress={() => setOptions(!options)}
        />
      ) : null}
      {groups === null ? (
        !loadError ? (
          <Text style={styles.muted}>{t.loading}</Text>
        ) : null
      ) : groups.length === 0 ? (
        canCreate && !fresh ? (
          <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
            {u.none}
          </Text>
        ) : null
      ) : visibleGroups.length === 0 ? (
        <Text style={styles.muted} role="status" accessibilityLiveRegion="polite">
          {t.navigation.noServices}
        </Text>
      ) : null}
    </View>
  );
  const footer = groups && (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 10 }}>
        {options ? (
          <>
            <Text role="heading" aria-level={2} style={styles.section}>
              {u.newCategory}
            </Text>
            {error && errorAt === 'newCategory' ? <ErrorText>{error}</ErrorText> : null}
            <FormField
              error={problemAt('newCategory')}
              accessibilityLabel={u.newCategory}
              value={newCategory}
              onChangeText={(name) => {
                if (problemAt('newCategory')) setFieldError(null);
                setNewCategory(name);
              }}
              maxLength={60}
              placeholder={u.newCategoryPlaceholder}
              style={styles.input}
            />
            <View style={styles.row}>
              <Button
                kind="secondary"
                label={u.addCategory}
                busy={busy}
                disabled={!catalogReady}
                onPress={() => void addCategory()}
              />
            </View>
          </>
        ) : null}
      </View>
      {groups.length > 0 ? <Text style={styles.muted}>{u.hint}</Text> : null}
    </View>
  );
  return (
    <FlatList
      renderScrollComponent={renderFormScroll}
      contentContainerStyle={styles.screen}
      ItemSeparatorComponent={ServiceSeparator}
      ListHeaderComponent={header}
      ListHeaderComponentStyle={{ marginBottom: 10 }}
      ListFooterComponentStyle={{ marginTop: 12 }}
      ListFooterComponent={footer ?? undefined}
      initialNumToRender={10}
      windowSize={7}
      data={items}
      renderItem={({ item: { group, groupIndex, row } }) => {
        if (!row) {
          const id = group.id;
          return (
            <View style={{ gap: 10, marginTop: 2 }}>
              <View style={styles.row}>
                <Text role="heading" aria-level={2} style={[styles.section, { flexShrink: 1 }]}>
                  {group.name ?? u.other}
                </Text>
                {options && id && groupIndex > 0 ? (
                  <Button
                    kind="link"
                    label="↑"
                    a11yLabel={fill(u.categoryUp, { name: group.name ?? '' })}
                    disabled={(busy && moving !== 'categories') || !catalogReady}
                    onPress={() => reorder('categories', id, -1)}
                  />
                ) : null}
                {options && id && groupIndex < namedCategories - 1 ? (
                  <Button
                    kind="link"
                    label="↓"
                    a11yLabel={fill(u.categoryDown, { name: group.name ?? '' })}
                    disabled={(busy && moving !== 'categories') || !catalogReady}
                    onPress={() => reorder('categories', id, 1)}
                  />
                ) : null}
                {options && id && categoryEdit?.id !== id ? (
                  <Button
                    kind="link"
                    label={u.edit}
                    a11yLabel={fill(u.categoryEdit, { name: group.name ?? '' })}
                    onPress={() => {
                      setCategoryEdit({ id });
                      setError('');
                      setFieldError(null);
                      setInfo('');
                    }}
                  />
                ) : null}
              </View>
              {error && errorAt === 'category:' + id ? <ErrorText>{error}</ErrorText> : null}
              {id && categoryEdit?.id === id ? (
                <Card>
                  <View style={{ gap: 10 }}>
                    <Text style={styles.label}>{u.categoryNameLabel}</Text>
                    <FormField
                      error={problemAt('category')}
                      accessibilityLabel={u.categoryNameLabel}
                      value={categoryEdit.name ?? group.name ?? ''}
                      onChangeText={(name) => {
                        if (problemAt('category')) setFieldError(null);
                        setCategoryEdit({ id, name });
                      }}
                      maxLength={60}
                      style={styles.input}
                    />
                    <View style={styles.row}>
                      <Button
                        label={u.save}
                        busy={busy}
                        disabled={!catalogReady}
                        onPress={() => void renameCategory()}
                      />
                      <Button
                        kind="secondary"
                        label={u.cancel}
                        disabled={busy}
                        onPress={clearCategoryEdit}
                      />
                    </View>
                    <Text style={styles.muted}>
                      {fill(u.categoryRemoveHint, { count: String(group.services.length) })}
                    </Text>
                    <View style={styles.row}>
                      <Button
                        kind="secondary"
                        label={u.categoryRemove}
                        busy={busy}
                        disabled={!catalogReady}
                        onPress={() => void removeCategory(id, group.name ?? '')}
                      />
                    </View>
                  </View>
                </Card>
              ) : null}
            </View>
          );
        }
        const { service, index } = row;
        const form =
          editDraft?.id === service.id ? editServiceForm(service, editDraft.fields) : null;
        const copy =
          copyDraft?.id === service.id
            ? { ...copyForm(service, u.copyName), ...copyDraft.fields }
            : null;
        return (
          <ServiceCard
            key={service.id}
            service={service}
            t={t}
            currency={salon.currency}
            locale={locale}
            expanded={rowOptions === service.id}
            onToggle={toggleRow}
            error={
              (copy && (problemAt('description') || problemAt('buffer'))) ||
              (errorAt === service.id ? error : '')
            }
          >
            {form && canEdit ? (
              <View style={{ gap: 10, marginTop: 6 }}>
                {nameFields(form, changeEdit)}
                {serviceCategoryField(form, changeEdit)}
                <Text style={styles.label}>
                  {fill(u.price, { currency: currencySign(salon.currency) })}
                </Text>
                <FormField
                  error={problemAt('price')}
                  accessibilityLabel={fill(u.price, { currency: currencySign(salon.currency) })}
                  value={form.price}
                  onChangeText={(price) => changeEdit({ price })}
                  keyboardType="decimal-pad"
                  style={styles.input}
                />
                <Text style={styles.label}>{u.duration}</Text>
                <FormField
                  error={problemAt('duration')}
                  accessibilityLabel={u.duration}
                  value={form.duration}
                  onChangeText={(duration) => changeEdit({ duration })}
                  keyboardType="number-pad"
                  style={styles.input}
                />
                {extraFields(form, changeEdit)}
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityLabel={u.active}
                  accessibilityState={{ checked: form.active }}
                  aria-checked={form.active}
                  onPress={() => changeEdit({ active: !form.active })}
                  style={styles.check}
                >
                  <Text style={[styles.box, form.active && styles.boxOn]}>
                    {form.active ? '✓' : ''}
                  </Text>
                  <Text style={[styles.text, { flexShrink: 1 }]}>{u.active}</Text>
                </Pressable>

                {performersPicker(
                  form.staffIds,
                  (staffIds) => changeEdit({ staffIds }),
                  (staffId, name) => ownRates(service, staffId, name),
                )}
                <View style={styles.row}>
                  <Button
                    label={u.save}
                    busy={busy}
                    disabled={!canEdit}
                    onPress={() => void save(service, form)}
                  />
                  <Button kind="secondary" label={u.cancel} disabled={busy} onPress={clearEdit} />
                </View>
              </View>
            ) : copy && canEdit ? (
              <View style={{ gap: 10, marginTop: 6 }}>
                <Text role="heading" aria-level={3} style={styles.label}>
                  {u.copyTitle}
                </Text>
                <Text style={styles.muted}>{u.copyHint}</Text>
                <Text style={styles.label}>{u.name}</Text>
                <FormField
                  error={problemAt('name')}
                  accessibilityLabel={u.name}
                  value={copy.name}
                  onChangeText={(name) => changeCopy({ name })}
                  maxLength={100}
                  style={styles.input}
                />
                <Text style={styles.label}>
                  {fill(u.price, { currency: currencySign(salon.currency) })}
                </Text>
                <FormField
                  error={problemAt('price')}
                  accessibilityLabel={fill(u.price, { currency: currencySign(salon.currency) })}
                  value={copy.price}
                  onChangeText={(price) => changeCopy({ price })}
                  keyboardType="decimal-pad"
                  style={styles.input}
                />
                <Text style={styles.label}>{u.duration}</Text>
                <FormField
                  error={problemAt('duration')}
                  accessibilityLabel={u.duration}
                  value={copy.duration}
                  onChangeText={(duration) => changeCopy({ duration })}
                  keyboardType="number-pad"
                  style={styles.input}
                />
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityLabel={u.active}
                  accessibilityState={{ checked: copy.active }}
                  aria-checked={copy.active}
                  onPress={() => changeCopy({ active: !copy.active })}
                  style={styles.check}
                >
                  <Text style={[styles.box, copy.active && styles.boxOn]}>
                    {copy.active ? '✓' : ''}
                  </Text>
                  <Text style={[styles.text, { flexShrink: 1 }]}>{u.active}</Text>
                </Pressable>
                {categoryPicker(copy.categoryId, (categoryId) => changeCopy({ categoryId }))}
                <View style={styles.row}>
                  <Button
                    label={u.save}
                    busy={busy}
                    disabled={!canEdit}
                    onPress={() => void saveCopy(service, copy)}
                  />
                  <Button kind="secondary" label={u.cancel} disabled={busy} onPress={clearCopy} />
                </View>
              </View>
            ) : removeId === service.id ? (
              <View style={{ gap: 10, marginTop: 6 }}>
                <Text style={styles.text}>{fill(u.removeAsk, { name: service.name })}</Text>
                <View style={styles.row}>
                  <Button
                    label={u.remove}
                    a11yLabel={fill(u.removeConfirm, { name: service.name })}
                    disabled={unavailable('services')}
                    busy={busy}
                    onPress={() => void remove(service)}
                  />
                  <Button kind="secondary" label={u.cancel} onPress={() => setRemoveId(null)} />
                </View>
              </View>
            ) : rowOptions === service.id ? (
              <View style={styles.row}>
                <ServiceImage
                  api={api}
                  salon={salon}
                  t={t}
                  service={service}
                  onChange={(photoUrl) =>
                    setServices(
                      (list) =>
                        list?.map((s) => (s.id === service.id ? { ...s, photoUrl } : s)) ?? null,
                    )
                  }
                />

                <Button
                  kind="link"
                  label={u.edit}
                  a11yLabel={`${u.edit}: ${service.name}`}
                  disabled={busy || !canEdit}
                  onPress={() => edit(service)}
                />
                <Button
                  kind="link"
                  label={u.duplicate}
                  a11yLabel={`${u.duplicate}: ${service.name}`}
                  disabled={busy || !canEdit}
                  onPress={() => duplicate(service)}
                />
                <Button
                  kind="link"
                  label={u.remove}
                  a11yLabel={`${u.remove}: ${service.name}`}
                  disabled={busy || unavailable('services')}
                  onPress={() => {
                    clearEdit();
                    clearCopy();
                    setRemoveId(service.id);
                    setError('');
                    setFieldError(null);
                    setInfo('');
                  }}
                />
                {index > 0 ? (
                  <Button
                    kind="link"
                    label="↑"
                    a11yLabel={fill(u.up, { name: service.name })}
                    disabled={(busy && moving !== 'services') || !catalogReady}
                    onPress={() => reorder('services', service.id, -1)}
                  />
                ) : null}
                {index < group.services.length - 1 ? (
                  <Button
                    kind="link"
                    label="↓"
                    a11yLabel={fill(u.down, { name: service.name })}
                    disabled={(busy && moving !== 'services') || !catalogReady}
                    onPress={() => reorder('services', service.id, 1)}
                  />
                ) : null}
              </View>
            ) : null}
          </ServiceCard>
        );
      }}
    />
  );
}

function ServiceSeparator() {
  return <View style={{ height: 10 }} />;
}

const ServiceSearch = memo(function ServiceSearch({
  t,
  onSearch,
}: {
  t: Dictionary;
  onSearch: (query: string) => void;
}) {
  const [text, setText] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => onSearch(text), 120);
    return () => clearTimeout(timer);
  }, [text, onSearch]);
  return (
    <TextInput
      accessibilityLabel={t.navigation.searchServices}
      placeholder={t.fieldHints.search}
      placeholderTextColor={colors.placeholder}
      value={text}
      onChangeText={setText}
      style={styles.input}
    />
  );
});

const ServiceCard = memo(function ServiceCard({
  service,
  t,
  currency,
  locale,
  expanded,
  onToggle,
  error,
  children,
}: {
  service: Service;
  t: Dictionary;
  currency: string;
  locale: Locale;
  expanded: boolean;
  onToggle: (id: string) => void;
  error: string;
  children: ReactNode;
}) {
  const u = t.services;
  const problem = bookingProblem(service);
  const availability =
    problem === 'hidden' ? u.hidden : problem === 'nobody' ? u.nobody : undefined;
  const duration = durationText(service.durationMinutes, u.units);
  const amount = Number.isFinite(service.priceGrosze)
    ? formatPrice(service.priceGrosze, currency, locale)
    : '';
  const detailsId = `service-details-${service.id}`;
  return (
    <Card>
      <Pressable
        accessibilityLabel={service.name}
        accessibilityHint={[duration, amount, availability].filter(Boolean).join(', ')}
        aria-describedby={`${detailsId}-duration ${detailsId}-price${availability ? ` ${detailsId}-availability` : ''}`}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        onPress={() => onToggle(service.id)}
        style={styles.serviceRow}
      >
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 110 }}>
          <Text style={[styles.name, !service.active && { color: colors.muted }]}>
            {service.name}
          </Text>
          {problem === 'hidden' ? (
            <Text
              nativeID={`${detailsId}-availability`}
              accessibilityLabel={u.hidden}
              style={styles.muted}
            >
              {disabledServiceLabel[locale]}
            </Text>
          ) : null}
        </View>
        <Text nativeID={`${detailsId}-duration`} style={styles.text}>
          {duration}
        </Text>
        <Text nativeID={`${detailsId}-price`} style={styles.name}>
          {amount}
        </Text>
        <Text aria-hidden style={styles.muted}>
          {expanded ? '▾' : '›'}
        </Text>
      </Pressable>
      {problem === 'nobody' ? (
        <Text nativeID={`${detailsId}-availability`} style={styles.warn}>
          {availability}
        </Text>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {children}
    </Card>
  );
});

const styles = themedStyles(() => ({
  serviceRow: {
    minHeight: 44,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  screen: { padding: 20 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  section: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 8 },
  name: { maxWidth: '100%', fontSize: 17, fontWeight: '600', color: colors.ink },
  text: { fontSize: 15, color: colors.ink },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted },
  muted: { color: colors.muted, fontSize: 15 },
  warn: { color: colors.danger, fontSize: 14 },
  info: { color: colors.success, fontSize: 15 },
  input: {
    minHeight: 44,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  small: { minWidth: 110, flexGrow: 1, flexBasis: 110 },
  box: {
    flexShrink: 0,
    minWidth: 24,
    minHeight: 24,
    borderWidth: 2,
    borderColor: colors.accent,
    borderRadius: 6,
    textAlign: 'center',
    color: colors.onAccent,
    fontWeight: '700',
  },
  boxOn: { backgroundColor: colors.accent },
  chip: {
    ...chipStyles.button,
    minWidth: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { ...chipStyles.label, color: colors.ink, fontSize: 14 },
  chipTextOn: { color: colors.onAccent, fontWeight: '600' },
}));
