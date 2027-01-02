import { clockText } from '../american';
import { preferenceWords } from '../locales/preferenceWords';
import { FormScrollView } from '../FormScrollView';
import type { ComponentRef, ReactNode } from 'react';
import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AppState,
  BackHandler,
  Platform,
  RefreshControl,
  ScrollView,
  type ScrollViewProps,
  Share,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type {
  BusinessApi,
  Calendar,
  Locale,
  PermissionCatalog,
  SalonDayPlan,
  SalonReport,
  StaffList,
  TillClose,
  TimeBlockList,
  TimeBlock,
} from '../api';
import { BusinessTabPager, type MainTab } from '../BusinessTabPager';
import { gridId } from '../usePagerDrag';
import { calendarCards, calendarFilters, calendarForTeam, onlyColumn } from '../calendarColumns';
import {
  hideSetup,
  knownPinnedWeek,
  readOwnCalendar,
  readPinnedWeek,
  readSetupHidden,
  saveOwnCalendar,
  savePinnedWeek,
} from '../storage';
import { useColumnHeaders } from '../CalendarColumnHeader';
import { MoveUndo, restoreMove, useMoveUndo } from '../MoveUndo';
import { ApiError } from '../api';
import { CalendarGrid } from '../CalendarGrid';
import { clock, type CalendarAction, type CalendarSelection } from '../calendarTouch';
import { activeServices, mayAddVisits, mayInColumn, type MyRights } from '../newVisit';
import { blockTargets } from '../blocks';
import { dayTitle, formatPrice, myStaffId, todayIn } from '../day';
import { CalendarHeader } from './CalendarHeader';
import { CalendarScope } from './CalendarScope';
import { calendarVisit } from '../calendarVisit';
import { dayVisitLabel, useDayList } from './useDayList';
import { calendarHeaderWords, visitCount } from './calendarHeaderWords';
import { DayReport } from './DayReport';
import { hiddenLayer } from './DaySummaryScreen';
import { useCalendarJump } from '../calendarNavigation';
import { overview } from '../dayOverview';
import { tillOf } from '../till';
import { dayPlanText } from '../dayPlan';
import { shareText, type TextShareTools } from '../share';
import { errorText } from '../errors';
import { useSettleDay } from './SettleGate';
import { SettleStrip } from './SettleWindow';
import { SettlementEntry, SettlementScreen } from './SettlementScreen';
import { screenRead, OfflineError } from '../network';
import { boundedRead, DayOverview } from './DayOverview';
import { fill, type Dictionary } from '../i18n';
import {
  BusinessNetworkContext,
  BusinessTabBar,
  Button,
  colors,
  ErrorText,
  LoadingCards,
  NewVisitButton,
  Pressable,
} from '../ui';
import { ClientFiltersSheet } from './ClientFiltersSheet';
import { BlockScreen } from './BlockScreen';
import { NotificationsScreen } from './NotificationsScreen';
import { ProfileScreen } from './ProfileScreen';
import { ClientsScreen } from './ClientsScreen';
import { NewVisitScreen } from './NewVisitScreen';
import type { SalonChoice } from './SalonsScreen';
import { ReportsScreen } from './ReportsScreen';
import { HappyHoursScreen } from './HappyHoursScreen';
import { LoyaltyScreen } from './LoyaltyScreen';
import { ServicesScreen } from './ServicesScreen';
import { TeamScreen } from './TeamScreen';
import { VatSettingsScreen } from './VatSettingsScreen';
import { LookScreen } from './LookScreen';
import { BrandColorScreen } from './BrandColorScreen';
import { HistoryScreen } from './HistoryScreen';
import { ReviewsScreen } from './ReviewsScreen';
import { BookingLinkScreen, MyLinkScreen } from './BookingLinkScreen';
import { useWaitingCount } from '../waitingCount';
import { MyClientsScreen } from './MyClientsScreen';
import { MyWaitlistScreen } from './MyWaitlistScreen';
import { GuardScreen } from './GuardScreen';
import { VouchersScreen } from './VouchersScreen';
import { MyShopScreen } from './MyShopScreen';
import { ScheduleScreen } from './ScheduleScreen';
import { SalonScreen } from './SalonScreen';
import { MessagesScreen } from './MessagesScreen';
import { maySeeSalon } from '../salon';
import { TeamHoursScreen } from './TeamHoursScreen';
import { VisitScreen } from './VisitScreen';
import { WeekScreen } from './WeekScreen';
import { dayRead, useDayRead, TillCloseSection, TillReminder } from './TillCloseSection';
import { ClientsNowCard } from './ClientsNowCard';
import { SetupCard } from './SetupCard';
import { presetFromEntry, type NewVisitPreset } from '../waitlist';

import { businessMenuAccess } from '../businessMenu';
import { AnalysisScreen } from './AnalysisScreen';
import { BusinessMenu, type MenuDestination } from './BusinessMenu';
import { MenuDetail, type DetailPage } from './MenuDetail';
import { themedStyles } from '../theme';
import { planFigures, planProgress, validDayPlan } from '../salonPlan';
import { salonPlanWords } from '../salonPlanWords';
import { DayPlanRow, DayPlanScreen } from './DayPlanScreen';
import { SalonGoalsScreen } from './SalonGoalsScreen';

const REFRESH_MS = 30_000;

// Only reads may be retried by the banner. Reconcile an uncertain write on the
// next explicit tap, even if the user closed and reopened the same series.
export function dayActions() {
  const attempted = new Set<string>();
  let busy = false;
  return async (
    target: { seriesId: string } | { date: string; staffId: string },
    checkDay: () => Promise<Calendar>,
    write: () => Promise<void>,
    finish: () => Promise<void>,
    setBusy?: (busy: boolean) => void,
  ) => {
    if (busy) return;
    busy = true;
    setBusy?.(true);
    const key = 'seriesId' in target ? target.seriesId : target.date + ':' + target.staffId;
    try {
      let needed = true;
      if (attempted.has(key)) {
        const { blocks, reminder } = await checkDay();
        needed =
          'seriesId' in target
            ? blocks.some((block) => block.seriesId === target.seriesId && !block.deleted)
            : reminder?.date === target.date &&
              reminder.staffId === target.staffId &&
              reminder.canSnooze;
      }
      if (needed) {
        attempted.add(key);
        await dayRead(new AbortController().signal, write());
      }
      await finish();
    } finally {
      setBusy?.(false);
      busy = false;
    }
  };
}

/** One day of the salon's calendar; a specialist's own column comes first (the server decides whose they see). */
type DayScreenProps = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  canChangeSalon: boolean;
  onChangeSalon: () => void;
  onSignOut: () => void;
  localeError?: string;
  onLocale: (locale: Locale) => void;
};

export function DayScreen(props: DayScreenProps) {
  const { orgId, locationId, role } = props.salon;
  return <SalonDay key={JSON.stringify([orgId, locationId, role, props.timeZone])} {...props} />;
}

function SalonDay(props: DayScreenProps) {
  const { api, t, salon } = props;
  const insets = useSafeAreaInsets();
  const [today, setToday] = useState(() => todayIn(props.timeZone));
  const [date, setDate] = useState(today);
  const undo = useMoveUndo(salon.orgId + '/' + salon.locationId + '/' + date);
  const [moveError, setMoveError] = useState('');
  const [dayResponse, setCalendar] = useState<Calendar | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [teamHoursOpen, setTeamHoursOpen] = useState(false);
  const [tab, setTab] = useState<MainTab>('calendar');
  const [detail, setDetail] = useState<DetailPage | null>(null);
  const [teamOpen, setTeamOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [lookOpen, setLookOpen] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  const [reviewsOpen, setReviewsOpen] = useState(false);
  const [guardOpen, setGuardOpen] = useState(false);
  const [vouchersOpen, setVouchersOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [servicesOpen, setServicesOpen] = useState(false);
  const [happyOpen, setHappyOpen] = useState(false);
  const [loyaltyOpen, setLoyaltyOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [vatOpen, setVatOpen] = useState(false);
  /** N34: "Plan na dziś" or the owner's "Cele" over the day summary. */
  const [planStep, setPlanStep] = useState<'plan' | 'goals' | null>(null);
  const [dayPlan, setDayPlan] = useState<SalonDayPlan | null>(null);
  const calendarViewport = useRef<ComponentRef<typeof ScrollView>>(null);
  const headers = useColumnHeaders(calendarViewport);
  const pullStart = useRef<{ x: number; y: number } | null>(null);
  const [locked, setLocked] = useState(false);
  const [slot, setSlot] = useState<{
    selection: CalendarSelection;
    edit?: TimeBlock;
  } | null>(null);
  const [seriesOpen, setSeriesOpen] = useState(false);
  const [confirmSeries, setConfirmSeries] = useState(false);
  const [perform] = useState(dayActions);
  const [seriesError, setSeriesError] = useState('');
  const [removing, setRemoving] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [blocks, setBlocks] = useState<{ date: string; list: TimeBlockList } | null>(null);
  const [staffList, setStaffList] = useState<StaffList>([]);
  const [myPerms, setMyPerms] = useState<PermissionCatalog['me'] | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [info, setInfo] = useState('');
  const [canChange, setCanChange] = useState(salon.role !== 'staff');
  const [userId, setUserId] = useState<string | null>(null);
  const [userName, setUserName] = useState('');
  /** A specialist's own screen opened from «Ещё». */
  const [mine, setMine] = useState<'clients' | 'waitlist' | 'link' | null>(null);
  const mineId = userId ? myStaffId(staffList, userId) : null;
  const [filterId, setStaffId] = useState(() => calendarFilters.get(salon) ?? null);
  // A specialist's day (counts, money, plan to share) stays about their own visits.
  const ownDay = salon.role === 'staff' && !myPerms?.permissions.frontDesk;
  const seesAll = salon.role !== 'staff' || !!myPerms?.permissions.viewAllAppointments;
  const [filterUnsaved, setFilterUnsaved] = useState(false);
  const filterWrite = useRef(0);
  /** Calendar preferences on this device, null until read. */
  const [setupHidden, setSetupHidden] = useState<boolean | null>(null);
  const [ownOnly, setOwnOnly] = useState<boolean | null>(null);
  useEffect(() => {
    if (!userId) return;
    let active = true;
    if (maySeeSalon(salon.role)) {
      void readSetupHidden(userId, salon.locationId).then((hidden) => {
        if (active) setSetupHidden(hidden);
      });
    }
    void readOwnCalendar(userId, salon.locationId).then((own) => {
      if (active) setOwnOnly(own);
    });
    return () => {
      active = false;
    };
  }, [userId, salon.locationId, salon.role]);
  const [weekPinned, setWeekPinned] = useState<boolean | undefined>();
  useEffect(() => {
    if (!userId) return;
    let active = true;
    void readPinnedWeek(userId).then((pinned) => {
      if (active) setWeekPinned(pinned);
    });
    return () => {
      active = false;
    };
  }, [userId]);
  // Without a specialist's profile there is no own column to narrow the calendar to.
  const unlinked = staffList.length > 0 && !!userId && !mineId;
  const canBrowse = seesAll && (!ownDay || ownOnly === false || unlinked);
  const calendar = useMemo(
    () => dayResponse && calendarForTeam(dayResponse, staffList, salon, mineId, canBrowse),
    [dayResponse, staffList, salon, mineId, canBrowse],
  );
  const targets = useMemo(
    () => (myPerms ? blockTargets(myPerms, staffList, mineId) : []),
    [myPerms, staffList, mineId],
  );
  const [rights, setRights] = useState<MyRights | null>(null);
  const [adding, setAdding] = useState(false);
  const [canReport, setCanReport] = useState(salon.role !== 'staff');
  const [reportsOpen, setReportsOpen] = useState(false);
  const [weekOpen, setWeekOpen] = useState(false);
  const [settlementDate, setSettlementDate] = useState<string>();
  /** The settings, or straight the VAT among them. */
  const [salonOpen, setSalonOpen] = useState<false | 'menu' | 'vat'>(false);
  const [messagesOpen, setMessagesOpen] = useState(false);
  const [salonName, setSalonName] = useState(salon.locationName);
  const [preset, setPreset] = useState<NewVisitPreset | null>(null);
  const [reloads, setReloads] = useState(0);
  /** Task 228: "Kasa dnia" — the report of the shown day. */
  const [dayReport, setDayReport] = useState<{
    report: SalonReport;
    close: TillClose | null;
  } | null>(null);

  const network = useContext(BusinessNetworkContext);
  // A stalled team must not delay permissions or repeat successful requests.
  useEffect(() => {
    function setup<T>(read: (signal: AbortSignal) => Promise<T>, apply: (data: T) => void) {
      let controller: AbortController;
      function run() {
        controller?.abort();
        controller = screenRead(run);
        const { signal } = controller;
        void read(signal).then(
          (data) => {
            if (!signal.aborted) apply(data);
          },
          () => undefined,
        );
      }
      run();
      return () => controller.abort();
    }
    const stopPermissions = setup(
      (signal) => dayRead(signal, api.permissions(salon.orgId, signal)),
      ({ me: p }) => {
        setMyPerms(p);
        setRights(p);
        setCanChange(p.role !== 'staff' || p.permissions.changeOwnAppointments);
        setCanReport(p.role !== 'staff' || p.permissions.viewOwnEarnings);
      },
    );
    const stopProfile = setup(
      (signal) => boundedRead(network, signal, () => api.me()),
      (me) => {
        setUserId(me.user.id);
        setUserName(me.user.name);
      },
    );
    const stopStaff = setup(
      (signal) => boundedRead(network, signal, () => api.staff(salon.orgId, salon.locationId)),
      setStaffList,
    );
    return () => {
      stopPermissions();
      stopProfile();
      stopStaff();
    };
  }, [api, salon, network]);

  // Only the newest answer is shown: tapping through days quickly must not leave an older day.
  const startCheck = useDayRead();
  const startCalendar = useDayRead();
  const startBlocks = useDayRead();
  const startUnread = useDayRead();
  const activeDate = useRef(date);
  const dayHeight = useRef(0);
  const load = useCallback(async () => {
    if (activeDate.current !== date) return;
    function readBlocks() {
      const { signal } = startBlocks(readBlocks);
      void boundedRead(network, signal, () =>
        api.timeBlocks(salon.orgId, salon.locationId, date),
      ).then(
        (list) => {
          if (!signal.aborted) setBlocks({ date, list });
        },
        (e) => {
          if (!signal.aborted && !(e instanceof OfflineError)) setBlocks(null);
        },
      );
    }
    function readUnread() {
      const { signal } = startUnread(readUnread);
      void boundedRead(network, signal, () =>
        api.unreadNotifications({ locationId: salon.locationId }),
      ).then(
        ({ unread }) => {
          if (!signal.aborted) setUnread(unread);
        },
        () => undefined,
      );
    }
    async function readCalendar() {
      const { signal } = startCalendar(() => void readCalendar());
      setLoading(true);
      try {
        const currentDay = await dayRead(
          signal,
          api.calendar(salon.orgId, salon.locationId, date, signal),
        );
        if (signal.aborted) return;
        if (
          currentDay.from !== date ||
          (currentDay.to != null && currentDay.to !== date) ||
          !currentDay.location ||
          (currentDay.location.id != null && currentDay.location.id !== salon.locationId) ||
          !Array.isArray(currentDay.staff) ||
          !currentDay.staff.every(
            (person) =>
              Array.isArray(person?.days) &&
              person.days.every(
                (day) =>
                  day &&
                  Array.isArray(day.intervals) &&
                  day.intervals.every(
                    (interval) =>
                      typeof interval?.start === 'string' && typeof interval.end === 'string',
                  ),
              ),
          ) ||
          !Array.isArray(currentDay.appointments) ||
          (currentDay.blocks != null &&
            (!Array.isArray(currentDay.blocks) || !currentDay.blocks.every(Boolean)))
        ) {
          setError(t.error.generic);
          return;
        }
        let appointments = currentDay.appointments;
        for (const [index, visit] of currentDay.appointments.entries()) {
          if (!visit?.service || typeof visit.service !== 'object') {
            setError(t.error.generic);
            return;
          }
          const { name } = visit.service;
          if (typeof name === 'string' && name.trim()) continue;
          // Copy only on the first repair, keeping valid days intact.
          if (appointments === currentDay.appointments) appointments = appointments.slice();
          appointments[index] = {
            ...visit,
            service: {
              ...visit.service,
              name: calendarHeaderWords[props.locale].missingServiceName,
            },
          };
        }
        setCalendar({
          ...currentDay,
          location: {
            ...currentDay.location,
            timezone: currentDay.location.timezone || props.timeZone,
          },
          appointments,
        });
        setReloads((n) => n + 1);
        setError('');
      } catch (e) {
        if (!signal.aborted) setError(errorText(e, t));
      } finally {
        if (!signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }
    readBlocks();
    readUnread();
    await readCalendar();
  }, [
    api,
    salon,
    date,
    t,
    props.locale,
    props.timeZone,
    network,
    startCalendar,
    startBlocks,
    startUnread,
  ]);

  const changedVisit =
    undo.move && dayResponse?.appointments.find((a) => a.id === undo.move?.after.id);
  const staleMove = undo.move && changedVisit && changedVisit.version > undo.move.after.version;
  useEffect(() => {
    if (staleMove) {
      undo.clear();
      setMoveError(t.visit.conflict);
    }
  }, [staleMove, undo.clear, t.visit.conflict]);
  useEffect(() => {
    if (!moveError) return;
    const timer = setTimeout(() => setMoveError(''), 5000);
    return () => clearTimeout(timer);
  }, [moveError]);

  async function undoGridMove() {
    const move = undo.take();
    if (!move || staleMove) return;
    try {
      const updated = await restoreMove(api, salon, move);
      setCalendar((current) =>
        current && current.from === date
          ? {
              ...current,
              appointments: current.appointments.map((a) =>
                a.id === updated.id && a.version < updated.version ? updated : a,
              ),
            }
          : current,
      );
    } catch (e) {
      if (activeDate.current === date)
        setMoveError(
          e instanceof ApiError && e.code === 'VERSION_CONFLICT'
            ? t.visit.conflict
            : errorText(e, t) || t.error.network,
        );
    }
    await load();
  }

  const refreshDay = useEffectEvent(() => {
    const next = todayIn(props.timeZone);
    if (next !== today) {
      setToday(next);
      // Also behind another tab, so the calendar does not open on yesterday in the morning.
      // Keep an open form or report on its original date.
      if (
        date === today &&
        !detail &&
        !summaryOpen &&
        !weekOpen &&
        !openId &&
        !adding &&
        !blockOpen &&
        !seriesOpen &&
        !settlementDate &&
        !locked
      ) {
        setDate(next);
        return;
      }
    }
    void load();
  });

  useEffect(() => {
    activeDate.current = date;
    setError('');
    setCalendar(null);
    setBlocks(null);
    void load();
    const timer = setInterval(() => refreshDay(), REFRESH_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshDay();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [load]);

  const [reportAttempt, retryReport] = useState(0);
  // Task 228: "Kasa dnia" for today and past days, once for each loaded calendar.
  useEffect(() => {
    if (!canReport || dayResponse?.from !== date || date > today) {
      setDayReport(null);
      return;
    }
    const controller = screenRead(() => retryReport((n) => n + 1));
    const { signal } = controller;
    dayRead(signal, api.report(salon.orgId, salon.locationId, date, date, signal))
      .then(async (report) => {
        if (signal.aborted) return;
        if (salon.role === 'staff' && report.scope !== 'own') {
          setDayReport(null);
          return;
        }
        const close =
          report.scope === 'location'
            ? await dayRead(
                signal,
                api.tillClose(salon.orgId, salon.locationId, date, signal),
              ).catch((e) => {
                if (e instanceof OfflineError) throw e;
                return null;
              })
            : null;
        if (!signal.aborted) setDayReport({ report, close });
      })
      .catch((e) => {
        if (!signal.aborted && !(e instanceof OfflineError)) setDayReport(null);
      });
    return () => {
      controller.abort();
    };
  }, [api, salon, date, today, canReport, dayResponse, reportAttempt]);
  const [planAttempt, retryPlan] = useState(0);
  // N34: the plan is extra, so the calendar stays as it was when it cannot be read.
  useEffect(() => {
    if (dayResponse?.from !== date) return;
    const controller = screenRead(() => retryPlan((n) => n + 1));
    const { signal } = controller;
    dayRead(signal, (async () => api.dayPlan(salon.orgId, salon.locationId, date, signal))()).then(
      (plan) => {
        if (!signal.aborted) setDayPlan(validDayPlan(plan, date) && plan.visible ? plan : null);
      },
      (e) => {
        if (!signal.aborted && !(e instanceof OfflineError)) setDayPlan(null);
      },
    );
    return () => controller.abort();
  }, [api, salon, date, dayResponse, planAttempt]);
  const shownPlan = dayPlan?.date === date ? dayPlan : null;
  // In simple mode today needs no count without receipts. Keep manual reconciliation
  // accessible when management revisits a past day, even before recording cash.
  const till =
    dayReport?.report.from === date &&
    (date < today ||
      dayReport.close?.controlled !== false ||
      dayReport.close.close ||
      dayReport.report.totals.paid ||
      dayReport.close.movements.length ||
      dayReport.close.otherPayments.length ||
      dayReport.close.vouchersCashGrosze)
      ? tillOf(dayReport.report, date, dayReport.close)
      : null;

  const access = businessMenuAccess(salon.role, myPerms?.permissions);
  const waiting = useWaitingCount(
    api,
    salon,
    tab === 'more' && !mine && !!mineId && access.specialist,
  );
  const filterStaff = calendar?.staff ?? staffList.filter((person) => person.active);
  const selectedStaff = filterStaff.find((staff) => staff.id === filterId);
  const staffId = canBrowse ? (selectedStaff?.id ?? null) : null;
  const summaryCalendar = useMemo(
    () => (ownDay ? dayResponse && onlyColumn(dayResponse, mineId) : calendar),
    [calendar, dayResponse, ownDay, mineId],
  );
  const listedBlocks =
    blocks?.date === date ? blocks.list : calendar?.from === date ? calendar.blocks : null;
  const list = useDayList(
    calendar,
    date,
    staffId,
    listedBlocks,
    staffList,
    props.timeZone,
    staffId,
  );
  const { visits } = list;
  const ownList = useDayList(
    ownDay ? summaryCalendar : null,
    date,
    null,
    listedBlocks,
    staffList,
    props.timeZone,
    mineId ?? 'none',
  );
  const plan = ownDay ? ownList : list;

  useCalendarJump(weekOpen ? null : calendar, date, canBrowse ? staffId : mineId);
  const summary = useMemo(() => {
    if (summaryCalendar?.from !== date) return '';
    const locale = props.locale;
    const totals = overview(
      summaryCalendar.appointments,
      date,
      canReport,
      ownDay ? mineId : undefined,
    );
    const parts = [visitCount(totals.visits, locale)];
    const report = dayReport?.report;
    const goal = shownPlan && planFigures(shownPlan, ownDay ? mineId : null);
    if (goal) {
      parts.push(planProgress(shownPlan, goal, today, locale));
    } else if (
      canReport &&
      report?.from === date &&
      report.to === date &&
      (!ownDay || report.scope === 'own')
    ) {
      parts.push(
        formatPrice(
          till?.revenueGrosze ?? report.totals.revenueGrosze,
          report.location.currency,
          locale,
        ),
      );
    } else if (date > today && totals.expected != null) {
      parts.push(
        '~' +
          formatPrice(totals.expected, summaryCalendar.location.currency ?? salon.currency, locale),
      );
    }
    return parts.join(' · ');
  }, [
    summaryCalendar,
    date,
    today,
    props.locale,
    canReport,
    ownDay,
    mineId,
    dayReport,
    shownPlan,
    till?.revenueGrosze,
    salon.currency,
  ]);

  const cards = useMemo(() => calendarCards(visits ?? []), [visits]);
  const appointments = useMemo(() => {
    const byId = new Map<string, Calendar['appointments'][number]>();
    for (const visit of calendar?.appointments ?? []) byId.set(visit.id, visit);
    return byId;
  }, [calendar]);
  const dayVisitsById = useMemo(() => new Map(visits?.map((visit) => [visit.id, visit])), [visits]);

  useEffect(() => {
    if (tab !== 'more' || detail) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setTab('calendar');
      return true;
    });
    return () => sub.remove();
  }, [tab, detail]);

  useEffect(() => {
    if (!actionsOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setActionsOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [actionsOpen]);

  /** Task 223, N11: the new-visit form with the same client, service and specialist. */
  const bookAgain =
    rights && mayAddVisits(rights, mineId)
      ? (next: NewVisitPreset) => {
          setOpenId(null);
          setMine(null);
          setReportsOpen(false);
          setPreset(next);
          setAdding(true);
        }
      : undefined;

  function selectTab(id: MainTab) {
    setActionsOpen(false);
    setDetail(null);
    setTab(id);
  }

  function withNavigation(calendarPage: ReactNode) {
    const tabs: { id: MainTab; icon: string; label: string }[] = [
      { id: 'calendar', icon: '▦', label: t.navigation.calendar },
      ...(access.clients ? [{ id: 'clients' as const, icon: '♙', label: t.clients.open }] : []),
      ...(access.orders
        ? [
            {
              id: 'shop' as const,
              icon: '▣',
              label: access.shop ? t.shop.open : t.businessMenu.orders.title,
            },
          ]
        : []),
      { id: 'more', icon: '⋯', label: t.navigation.more },
    ];
    return (
      <View style={styles.shell}>
        <View style={styles.shell}>
          {detail ? (
            menuDetail(detail)
          ) : (
            <BusinessTabPager
              tabs={tabs}
              selected={tab}
              onSelect={selectTab}
              enabled={!locked && !actionsOpen && !seriesOpen}
            >
              {{
                calendar: calendarPage,
                clients: (
                  <ClientsScreen
                    api={api}
                    t={t}
                    locale={props.locale}
                    salon={salon}
                    timeZone={props.timeZone}
                    onBookAgain={bookAgain}
                    onBack={() => setTab('calendar')}
                  />
                ),
                shop: access.shop ? (
                  <MyShopScreen
                    canEdit={access.settings}
                    timeZone={props.timeZone}
                    mayFindClients={access.clients}
                    api={api}
                    t={t}
                    locale={props.locale}
                    salon={salon}
                    onBack={() => setTab('calendar')}
                  />
                ) : (
                  menuDetail('orders')
                ),
                more: businessMenu(),
              }}
            </BusinessTabPager>
          )}
          {tab === 'calendar' && !detail && (
            <>
              {actionsOpen && (
                <>
                  <Pressable
                    accessible={false}
                    style={StyleSheet.absoluteFill}
                    onPress={() => setActionsOpen(false)}
                  />
                  <View testID="calendar-actions" style={styles.actions}>
                    {rights && mayAddVisits(rights, mineId) && (
                      <Button
                        kind="link"
                        label={t.newVisit.title}
                        onPress={() => {
                          setActionsOpen(false);
                          setAdding(true);
                        }}
                      />
                    )}
                    {targets.length > 0 && (
                      <Button
                        kind="link"
                        label={t.blocks.add}
                        onPress={() => {
                          setActionsOpen(false);
                          setInfo('');
                          setBlockOpen(true);
                        }}
                      />
                    )}
                    <Button
                      kind="link"
                      label={t.day.send}
                      disabled={!visits}
                      onPress={() => {
                        setActionsOpen(false);
                        void sharePlan();
                      }}
                    />
                  </View>
                </>
              )}
              {!actionsOpen && !locked && (undo.move || moveError) && (
                <View
                  style={{
                    position: 'absolute',
                    bottom: 62,
                    left: 12,
                    right: 12,
                    backgroundColor: colors.card,
                    borderRadius: 14,
                  }}
                >
                  {undo.move ? (
                    <MoveUndo
                      key={undo.move.expires}
                      move={undo.move}
                      t={t}
                      timeZone={props.timeZone}
                      onUndo={() => void undoGridMove()}
                    />
                  ) : (
                    <Text
                      accessibilityLiveRegion="polite"
                      style={{ padding: 12, color: colors.danger }}
                    >
                      {moveError}
                    </Text>
                  )}
                </View>
              )}
              <NewVisitButton label={t.day.actions} onPress={() => setActionsOpen((v) => !v)} />
            </>
          )}
        </View>
        <BusinessTabBar
          tabs={tabs}
          selected={tab}
          bottomInset={insets.bottom}
          onSelect={selectTab}
        />
      </View>
    );
  }

  async function calendarAction(
    action: CalendarAction,
    selection: CalendarSelection,
    edit?: TimeBlock,
  ) {
    if (action === 'visit') {
      const services = activeServices(await api.services(salon.orgId, salon.locationId)).filter(
        (s) => s.staffIds.includes(selection.staffId),
      );
      if (!services.length) throw new Error(t.newVisit.noServices);
      setPreset({
        slot: true,
        // Never guess: only a single service is chosen by itself.
        serviceId: services.length === 1 ? services[0]!.id : '',
        staffId: selection.staffId,
        date: selection.date,
        time: clock(selection.start),
        client: { name: '', phone: '', email: '' },
      });
      setAdding(true);
    } else {
      setSlot({ selection, edit });
      if (edit?.seriesId) {
        setConfirmSeries(false);
        setSeriesError('');
        setSeriesOpen(true);
      } else setBlockOpen(true);
    }
    setDate(selection.date);
    setWeekOpen(false);
    setLocked(false);
    setInfo('');
  }
  const lockGrid = useCallback((value: boolean) => {
    if (value) pullStart.current = null;
    setLocked(value);
  }, []);
  function renderGrid(
    cal: Calendar,
    day: string,
    refresh: () => Promise<void>,
    lock: (v: boolean) => void,
  ) {
    return (
      <CalendarGrid
        key={day}
        headers={headers}
        onMoved={(before, after) => {
          if (activeDate.current !== day) return;
          setMoveError(after.version === before.version + 1 ? '' : t.visit.conflict);
          undo.offer(before, after);
        }}
        detailed={!!staffId || !canBrowse || cal.staff.length === 1}
        dayVisits={weekOpen ? undefined : dayVisitsById}
        calendar={cal}
        date={day}
        salon={salon}
        t={t}
        api={api}
        filter={canBrowse ? staffId : mineId}
        mine={mineId}
        rights={rights}
        targets={targets}
        lock={lock}
        refresh={refresh}
        onAction={calendarAction}
        onVisit={(id) => {
          setDate(day);
          setWeekOpen(false);
          setLocked(false);
          setOpenId(id);
        }}
      />
    );
  }
  async function checkDay() {
    const { signal } = startCheck(() => void load());
    const fresh = await dayRead(signal, api.calendar(salon.orgId, salon.locationId, date, signal));
    if (fresh.from !== date || activeDate.current !== date) throw new Error('Day changed');
    return fresh;
  }
  const settle = useSettleDay(dayResponse?.from === date ? dayResponse : null, {
    settling: settlementDate,
    open: setSettlementDate,
  });
  const refreshProps: ScrollViewProps = {
    ...(Platform.OS === 'web' && {
      onTouchStart: (event) => {
        const { pageX: x, pageY: y } = event.nativeEvent.touches[0] ?? event.nativeEvent;
        const element = event.currentTarget as unknown as HTMLElement;
        pullStart.current =
          !locked && element.scrollTop <= 0 && element.contains(event.target as unknown as Node)
            ? { x, y }
            : null;
      },
      onTouchEnd: (event) => {
        const start = pullStart.current;
        pullStart.current = null;
        const { pageX: x, pageY: y } = event.nativeEvent.changedTouches[0] ?? event.nativeEvent;
        if (start && !locked && y - start.y >= 64 && y - start.y > Math.abs(x - start.x) * 1.5)
          void load();
      },
      onTouchCancel: () => {
        pullStart.current = null;
      },
    }),
    refreshControl: (
      <RefreshControl
        enabled={!locked}
        refreshing={refreshing}
        onRefresh={() => {
          setRefreshing(true);
          void load();
        }}
      />
    ),
  };
  let summaryDetail: ReactNode = null;
  // The report waits under a visit opened from one of its lists, at the same place.
  const reportWaits = !!openId && !settlementDate && !vatOpen && !planStep;
  if (settlementDate) {
    summaryDetail = (
      <SettlementScreen
        key={settlementDate}
        api={api}
        salon={salon}
        t={t}
        locale={props.locale}
        date={settlementDate}
        timeZone={props.timeZone}
        onBack={(settled) => {
          setSettlementDate(undefined);
          // Do not ask again for the shift that has just been finished.
          if (settled) setCalendar((day) => day && { ...day, settle: undefined });
          void load();
        }}
      />
    );
  } else if (vatOpen && summaryOpen) {
    summaryDetail = (
      <VatSettingsScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        backLabel={calendarHeaderWords[props.locale].title}
        onBack={() => setVatOpen(false)}
        onTeam={() => setTeamOpen(true)}
      />
    );
  } else if (planStep === 'goals' && summaryOpen) {
    const below = shownPlan && planFigures(shownPlan) ? 'plan' : null;
    summaryDetail = (
      <SalonGoalsScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        back={
          below
            ? salonPlanWords[props.locale][date === today ? 'today' : 'day']
            : calendarHeaderWords[props.locale].title
        }
        onSaved={() => retryPlan((n) => n + 1)}
        onBack={() => setPlanStep(below)}
      />
    );
  } else if (planStep === 'plan' && shownPlan && summaryOpen) {
    summaryDetail = (
      <DayPlanScreen
        plan={shownPlan}
        today={today}
        locale={props.locale}
        refreshProps={refreshProps}
        onBack={() => setPlanStep(null)}
        onGoals={salon.role === 'owner' ? () => setPlanStep('goals') : undefined}
      />
    );
  }
  // Keep the calendar and an active settlement mounted across reminder refreshes.
  if (summaryDetail && !summaryOpen) return summaryDetail;

  const scope =
    ownDay && seesAll && mineId && ownOnly !== null ? (
      <>
        <CalendarScope
          t={t}
          own={ownOnly}
          onChange={(own) => {
            setOwnOnly(own);
            if (!userId) return;
            const attempt = ++filterWrite.current;
            setFilterUnsaved(false);
            void saveOwnCalendar(userId, salon.locationId, own).then((saved) => {
              if (attempt === filterWrite.current) setFilterUnsaved(!saved);
            });
          }}
        />
        {filterUnsaved && <ErrorText>{preferenceWords[props.locale].calendar}</ErrorText>}
      </>
    ) : undefined;

  if (weekOpen) {
    return (
      <WeekScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        date={date}
        today={today}
        viewport={calendarViewport}
        renderGrid={renderGrid}
        scope={scope}
        onlyStaffId={scope && ownOnly ? mineId : null}
        onOpenDay={(day) => {
          setDate(day);
          setWeekOpen(false);
        }}
        onBack={() => setWeekOpen(false)}
      />
    );
  }

  if (reportsOpen) {
    return (
      <ReportsScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        today={today}
        timeZone={props.timeZone}
        team={staffList}
        onBookAgain={bookAgain}
        onBack={() => setReportsOpen(false)}
        onOpenDay={(day) => {
          setDate(day);
          setReportsOpen(false);
          setTab('calendar');
        }}
      />
    );
  }

  if (teamHoursOpen) {
    return (
      <TeamHoursScreen
        rights={myPerms}
        mineId={mineId}
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        today={today}
        onBack={() => {
          setTeamHoursOpen(false);
          void load();
        }}
      />
    );
  }

  if (scheduleOpen && mineId) {
    return (
      <ScheduleScreen
        mineId={mineId}
        rights={myPerms}
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        staffId={mineId}
        today={today}
        onBack={() => setScheduleOpen(false)}
      />
    );
  }

  const ownManagementProfile = !!mineId && (salon.role === 'owner' || salon.role === 'manager');
  if (analysisOpen && (access.analysis || ownManagementProfile)) {
    return (
      <AnalysisScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        back={profileOpen ? t.profile.title : t.navigation.more}
        onBack={() => setAnalysisOpen(false)}
      />
    );
  }

  if (adding && rights) {
    return (
      <NewVisitScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        timeZone={props.timeZone}
        today={today}
        date={date}
        me={rights}
        mineId={mineId}
        staffId={staffId}
        preset={preset ?? undefined}
        onBack={() => {
          setAdding(false);
          setPreset(null);
        }}
        onCreated={(visit) => {
          // The new visit's card, and its day behind it.
          // Another day loads by itself; the same day is read again (an older answer for the
          // previous day must not arrive after the new one).
          setAdding(false);
          setPreset(null);
          setOpenId(visit.id);
          if (visit.date === date) void load();
          else setDate(visit.date);
        }}
      />
    );
  }

  if (profileOpen && mineId) {
    return (
      <ProfileScreen
        onGoal={ownManagementProfile ? () => setAnalysisOpen(true) : undefined}
        canViewEarnings={canReport}
        locale={props.locale}
        api={api}
        t={t}
        salon={salon}
        staffId={mineId}
        onBack={() => setProfileOpen(false)}
      />
    );
  }

  if (bellOpen) {
    return (
      <NotificationsScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        timeZone={props.timeZone}
        canChange={canChange}
        ownStaffId={mineId}
        ownName={
          salon.role === 'staff'
            ? (staffList.find((person) => person.id === mineId)?.displayName ?? null)
            : undefined
        }
        showSalon={props.canChangeSalon}
        onBack={() => {
          setBellOpen(false);
          void load();
        }}
      />
    );
  }

  const blockEditor = blockOpen && (
    <BlockScreen
      api={api}
      t={t}
      locale={props.locale}
      salon={salon}
      date={date}
      today={today}
      timeZone={props.timeZone}
      selection={slot?.selection}
      edit={slot?.edit}
      targets={targets}
      onBack={() => {
        setSlot(null);
        setBlockOpen(false);
      }}
      onSaved={(message) => {
        setBlockOpen(false);
        setSlot(null);
        setInfo(message);
        void load();
      }}
    />
  );
  if (blockOpen && !slot) return blockEditor;

  if (salonOpen && !teamOpen) {
    return (
      <SalonScreen
        initialSection={salonOpen === 'vat' ? 'vat' : null}
        openServices={
          access.services
            ? () => {
                setSalonOpen(false);
                setServicesOpen(true);
              }
            : undefined
        }
        openTeam={
          access.team
            ? () => {
                setSalonOpen(false);
                setTeamHoursOpen(true);
              }
            : undefined
        }
        openPercents={() => {
          // Back from the team leads here again.
          setSalonOpen('vat');
          setTeamOpen(true);
        }}
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        onBack={() => setSalonOpen(false)}
        onRenamed={setSalonName}
      />
    );
  }

  if (messagesOpen) {
    return (
      <MessagesScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        onBack={() => setMessagesOpen(false)}
      />
    );
  }

  if (happyOpen) {
    return (
      <HappyHoursScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        onBack={() => setHappyOpen(false)}
      />
    );
  }

  if (loyaltyOpen) {
    return (
      <LoyaltyScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        timeZone={props.timeZone}
        onBack={() => setLoyaltyOpen(false)}
      />
    );
  }

  if (servicesOpen) {
    return (
      <ServicesScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        onBack={() => setServicesOpen(false)}
      />
    );
  }

  if (guardOpen) {
    return (
      <GuardScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        onBack={() => setGuardOpen(false)}
      />
    );
  }

  if (vouchersOpen) {
    return (
      <VouchersScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        timeZone={props.timeZone}
        canSell={access.sellVouchers}
        onBack={() => setVouchersOpen(false)}
      />
    );
  }

  if (mine && mineId) {
    const own = { api, t, salon, onBack: () => setMine(null) };
    if (mine === 'link')
      return <MyLinkScreen {...own} staff={staffList.find((person) => person.id === mineId)!} />;
    if (mine === 'clients')
      return (
        <MyClientsScreen
          {...own}
          locale={props.locale}
          timeZone={props.timeZone}
          onBookAgain={bookAgain}
        />
      );
    return (
      <MyWaitlistScreen
        {...own}
        locale={props.locale}
        timeZone={props.timeZone}
        staffId={mineId}
        canBook={!!myPerms?.permissions.createOwnAppointments}
        onBooked={() => void load()}
      />
    );
  }

  if (linkOpen) {
    return <BookingLinkScreen api={api} t={t} salon={salon} onBack={() => setLinkOpen(false)} />;
  }

  function menuDetail(page: DetailPage) {
    return (
      <MenuDetail
        {...props}
        page={page}
        mayFindClients={access.clients}
        date={date < today ? today : date}
        today={today}
        reload={reloads}
        onBook={(entry) => {
          setDetail(null);
          setTab('calendar');
          if (date < today) setDate(today);
          setPreset(presetFromEntry(entry));
          setAdding(true);
        }}
        onBack={() => {
          if (detail) setDetail(null);
          else setTab('calendar');
        }}
      />
    );
  }
  if (detail) return withNavigation(null);

  if (reviewsOpen) {
    return (
      <ReviewsScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        timeZone={props.timeZone}
        onBack={() => setReviewsOpen(false)}
      />
    );
  }

  if (lookOpen) return <LookScreen t={t} locale={props.locale} onBack={() => setLookOpen(false)} />;

  if (brandOpen && access.brand) {
    return (
      <BrandColorScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={{ ...salon, locationName: salonName }}
        onBack={() => setBrandOpen(false)}
      />
    );
  }

  if (historyOpen) {
    return (
      <HistoryScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        timeZone={props.timeZone}
        onBack={() => setHistoryOpen(false)}
      />
    );
  }

  if (teamOpen) {
    return (
      <TeamScreen
        userId={userId}
        onLinked={setStaffList}
        onOpenHours={() => setTeamHoursOpen(true)}
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        timeZone={props.timeZone}
        onBack={() => setTeamOpen(false)}
      />
    );
  }

  if (openId && !summaryDetail) {
    const openVisit = calendar?.appointments.find((visit) => visit.id === openId);
    const mayChangeOpenVisit =
      salon.role !== 'staff' ||
      (!!openVisit && mayInColumn(myPerms, mineId, openVisit.staff?.id, 'changeOwnAppointments'));
    const lookOnly =
      salon.role === 'staff' &&
      !!openVisit &&
      openVisit.staff?.id !== mineId &&
      !myPerms?.permissions.manageAllAppointments;
    summaryDetail = (
      <VisitScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        id={openId}
        timeZone={props.timeZone}
        canChange={mayChangeOpenVisit}
        lookOnly={lookOnly}
        ownStaffId={mineId}
        onBack={() => setOpenId(null)}
        onChanged={() => void load()}
        onBookAgain={bookAgain}
      />
    );
    if (!summaryOpen) return summaryDetail;
  }
  /** Task 351: the day as text for the team chat or printing; a specialist's holds their own visits. */
  async function sharePlan() {
    if (!plan.visits) return;
    const title = dayTitle(date, props.locale);
    const message = dayPlanText(
      {
        salon: salonName,
        title,
        visits: plan.visits,
        working: plan.working,
        blocks: plan.dayBlocks,
      },
      {
        working: t.day.working,
        nobodyWorks: t.day.nobodyWorks,
        empty: t.day.empty,
        blocks: t.blocks.title,
        wholeSalon: t.blocks.wholeSalon,
        walkIn: t.day.walkIn,
        awaitingApproval: t.visit.awaitingApproval,
      },
    );
    const result = await shareText({ title: `${salonName} — ${title}`, message }, textShareTools());
    setInfo(result === 'copied' ? t.day.planCopied : result === 'failed' ? t.day.planFailed : '');
  }

  function businessMenu() {
    const destinations: Record<MenuDestination, () => void> = {
      team: () => setTeamOpen(true),
      schedule: () => setScheduleOpen(true),
      analysis: () => setAnalysisOpen(true),
      services: () => setServicesOpen(true),
      shop: () => setDetail('shop'),
      link: () => setLinkOpen(true),
      myClients: () => setMine('clients'),
      myWaitlist: () => setMine('waitlist'),
      myLink: () => setMine('link'),
      guard: () => setGuardOpen(true),
      happy: () => setHappyOpen(true),
      vouchers: () => setVouchersOpen(true),
      loyalty: () => setLoyaltyOpen(true),
      waitlist: () => setDetail('waitlist'),
      reviews: () => setReviewsOpen(true),
      reports: () => setReportsOpen(true),
      history: () => setHistoryOpen(true),
      messages: () => setMessagesOpen(true),
      settings: () => setSalonOpen('menu'),
      look: () => setLookOpen(true),
      brand: () => setBrandOpen(true),
      orders: () => setDetail('orders'),
      profile: () => setProfileOpen(true),
      changeSalon: props.onChangeSalon,
      bell: () => setBellOpen(true),
    };
    return (
      <BusinessMenu
        {...props}
        salonName={salonName}
        personName={staffList.find((person) => person.id === mineId)?.displayName || userName}
        access={access}
        hasProfile={!!mineId}
        waiting={waiting}
        unread={unread}
        open={(destination) => destinations[destination]()}
      />
    );
  }

  // Keep unassigned visits and visits returned without a matching staff column reachable.
  const gridStaff = new Set(
    (calendar?.from === date ? calendar.staff : [])
      .filter((person) => canBrowse || person.id === mineId)
      .map((person) => person.id),
  );

  const visitCards = visits && (
    <>
      {cards.visits.length === 0 ? <Text style={styles.muted}>{t.day.empty}</Text> : null}
      {cards.visits.map((v) => {
        if (v.staffId && gridStaff.has(v.staffId)) return null;
        const { current, hint, style } = calendarVisit(appointments.get(v.id)!, t);
        const ink = current && styles.light;
        const card = (
          <Pressable
            key={v.id}
            accessibilityRole="button"
            accessibilityLabel={dayVisitLabel(v, t.day.walkIn)}
            onPress={() => setOpenId(v.id)}
            style={({ pressed }) => pressed && { opacity: 0.7 }}
          >
            <View style={[styles.visit, style]}>
              <Text style={[styles.time, ink]}>
                {clockText(v.start)}–{clockText(v.end)}
              </Text>
              <Text style={[styles.customer, ink]}>{v.customer ?? t.day.walkIn}</Text>
              <Text style={[styles.muted, ink]}>{v.service}</Text>
              {!!hint && <Text style={[styles.muted, ink]}>{hint}</Text>}
            </View>
          </Pressable>
        );
        return v === cards.firstUnassigned ? (
          <View key={v.id} style={{ gap: 8 }}>
            <Text accessibilityRole="header" style={styles.menuText}>
              {t.day.unassigned}
            </Text>
            {card}
          </View>
        ) : (
          card
        );
      })}
    </>
  );
  // Combine the salon's shifts, retaining breaks when nobody is scheduled.
  const intervals = (summaryCalendar?.from === date ? summaryCalendar.staff : [])
    .flatMap((person) => person.days.find((d) => d.date === date)?.intervals ?? [])
    .sort((a, b) => a.start.localeCompare(b.start));
  const open: { start: string; end: string }[] = [];
  for (const interval of intervals) {
    const last = open[open.length - 1];
    if (last && interval.start <= last.end) {
      if (interval.end > last.end) last.end = interval.end;
    } else open.push({ ...interval });
  }
  const hours = clockText(open.map((i) => i.start + '–' + i.end).join(', '));
  // Until the new day arrives, keep the height of the last one, so the page does not jump. The
  // error of the last day is cleared together with the start of the new read.
  const pending = calendar?.from !== date && (!error || activeDate.current !== date);
  const calendarPage = withNavigation(
    <FormScrollView
      ref={calendarViewport}
      testID="day-scroll"
      style={noAnchor}
      onLayout={({ nativeEvent }) => {
        headers.height.current = nativeEvent.layout.height;
      }}
      onScroll={headers.onScroll}
      onContentSizeChange={headers.measure}
      {...refreshProps}
      scrollEnabled={!locked}
      contentContainerStyle={styles.screen}
    >
      {seriesOpen && slot?.edit?.seriesId && (
        <ClientFiltersSheet
          title={t.blocks.weekly}
          closeLabel={t.visit.close}
          onClose={() => {
            if (!removing) {
              setSeriesOpen(false);
              setSlot(null);
            }
          }}
        >
          <Text style={{ color: colors.text }}>
            {clockText(clock(slot.selection.start))}–{clockText(clock(slot.selection.end))} ·{' '}
            {staffList.find((p) => p.id === slot.edit?.staffId)?.displayName ?? t.blocks.wholeSalon}
          </Text>
          {!!slot.edit.reason && <Text style={{ color: colors.text }}>{slot.edit.reason}</Text>}
          {confirmSeries ? (
            <>
              <Text style={{ color: colors.text }}>{t.blocks.removeSeriesAsk}</Text>
              {seriesError && <ErrorText>{seriesError}</ErrorText>}
              <Button
                label={t.blocks.removeSeriesYes}
                busy={removing}
                onPress={async () => {
                  const id = slot.edit?.seriesId;
                  if (!id) return;
                  setSeriesError('');
                  await perform(
                    { seriesId: id },
                    checkDay,
                    () => api.removeTimeBlockSeries(salon.orgId, salon.locationId, id),
                    async () => {
                      setSeriesOpen(false);
                      setSlot(null);
                      setInfo(t.blocks.seriesRemoved);
                      await load();
                    },
                    setRemoving,
                  ).catch((e) => setSeriesError(errorText(e, t) || t.error.network));
                }}
              />
              <Button
                kind="secondary"
                label={t.blocks.no}
                disabled={removing}
                onPress={() => setConfirmSeries(false)}
              />
            </>
          ) : (
            <>
              <Button
                label={t.touch.edit}
                onPress={() => {
                  setSeriesOpen(false);
                  setBlockOpen(true);
                }}
              />
              <Button
                kind="secondary"
                label={t.blocks.removeSeries}
                onPress={() => setConfirmSeries(true)}
              />
            </>
          )}
        </ClientFiltersSheet>
      )}
      <CalendarHeader
        unread={unread}
        onBell={() => setBellOpen(true)}
        onWeek={() => setWeekOpen(true)}
        date={date}
        today={today}
        locale={props.locale}
        t={t}
        hours={hours}
        onDate={setDate}
        canFilter={canBrowse && !ownDay}
        ownStaffId={salon.role !== 'staff' ? mineId : null}
        scope={scope}
        staff={filterStaff}
        staffId={staffId}
        onStaff={(id) => {
          if (id) calendarFilters.set(salon, id);
          else calendarFilters.delete(salon);
          setStaffId(id);
        }}
        summary={summary}
        onSummary={() => setSummaryOpen(true)}
        weekPinned={weekPinned ?? knownPinnedWeek(userId) ?? false}
        onPinWeek={(pinned) => {
          setWeekPinned(pinned);
          if (userId) void savePinnedWeek(userId, pinned);
        }}
      />
      {settle && (
        <SettleStrip settle={settle} t={t} onSettle={() => setSettlementDate(settle.date)} />
      )}
      <View
        testID="calendar-day"
        style={{ gap: 8, minHeight: pending ? dayHeight.current : undefined }}
        onLayout={({ nativeEvent }) => {
          if (calendar?.from === date && nativeEvent.layout.height > 0)
            dayHeight.current = nativeEvent.layout.height;
        }}
      >
        {calendar?.from === date &&
          (calendar.staff.length > 0 ||
            calendar.blocks?.some((block) => !block.deleted && !block.staffId)) && (
            <View nativeID={gridId}>{renderGrid(calendar, date, load, lockGrid)}</View>
          )}
        {visitCards}
        {pending && <LoadingCards label={t.loading} />}
      </View>
      {error ? (
        <>
          <ErrorText>{error}</ErrorText>
          <Button kind="secondary" label={t.retry} busy={loading} onPress={load} />
        </>
      ) : null}
      {info ? <Text style={styles.info}>{info}</Text> : null}

      {salon.role !== 'staff' && date === today ? (
        <TillReminder
          api={api}
          t={t}
          locale={props.locale}
          salon={salon}
          today={today}
          reloads={reloads}
          onOpen={(day) => {
            setDate(day);
            setSummaryOpen(true);
          }}
        />
      ) : null}

      {maySeeSalon(salon.role) && userId && setupHidden === false ? (
        <SetupCard
          api={api}
          t={t}
          salon={salon}
          onHide={() => {
            setSetupHidden(true);
            void hideSetup(userId, salon.locationId);
          }}
          onOpen={(step) => {
            setInfo('');
            if (step === 'services') setServicesOpen(true);
            else if (step === 'team' || step === 'hours') setTeamHoursOpen(true);
            else setSalonOpen('menu');
          }}
        />
      ) : null}
    </FormScrollView>,
  );

  // Keep both scroll axes and the selected column mounted while viewing the summary.
  return (
    <>
      <View
        style={summaryOpen ? hiddenLayer : styles.shell}
        aria-hidden={summaryOpen}
        pointerEvents={summaryOpen ? 'none' : 'auto'}
      >
        {calendarPage}
      </View>
      {blockEditor}
      {summaryDetail}
      {summaryOpen && (!summaryDetail || reportWaits) && (
        <DayReport
          api={api}
          salon={salon}
          date={date}
          locale={props.locale}
          t={t}
          refresh={reloads}
          enabled={canReport && date <= today}
          hidden={reportWaits}
          refreshProps={refreshProps}
          onBack={() => setSummaryOpen(false)}
          onVat={() => setVatOpen(true)}
          onVisit={setOpenId}
        >
          {error ? <ErrorText>{error}</ErrorText> : null}
          {!visits && loading && !error && <LoadingCards label={t.loading} />}

          {shownPlan && (
            <DayPlanRow
              plan={shownPlan}
              today={today}
              locale={props.locale}
              owner={salon.role === 'owner'}
              onOpen={() => setPlanStep('plan')}
              onGoals={() => setPlanStep('goals')}
            />
          )}
          {summaryCalendar?.from === date && date <= today && (
            <SettlementEntry
              key={date}
              api={api}
              salon={salon}
              t={t}
              locale={props.locale}
              date={date}
              reload={reloads}
              canReport={canReport && salon.role !== 'staff'}
              closed={!!dayReport?.close?.close}
              open={() => setSettlementDate(date)}
            />
          )}
          {summaryCalendar?.from === date && (date >= today || !canReport) && (
            <DayOverview
              key={'overview-' + date}
              api={api}
              t={t}
              salon={salon}
              locale={props.locale}
              timeZone={props.timeZone}
              calendar={summaryCalendar}
              date={date}
              today={today}
              reload={reloads}
              canWait={!!rights}
              canReport={canReport}
              mineId={mineId}
              ownDay={ownDay}
              onBook={(entry) => {
                setSummaryOpen(false);
                setPreset(presetFromEntry(entry));
                setAdding(true);
              }}
            />
          )}
          {salon.role !== 'staff' && date === today ? (
            <ClientsNowCard api={api} t={t} locale={props.locale} salon={salon} reloads={reloads} />
          ) : null}
          {visits && canReport && salon.role === 'staff' && till?.own && till.unpaid > 0 && (
            <Text style={styles.tillUnpaid}>
              {fill(t.day.tillUnpaid, { n: String(till.unpaid) })}
            </Text>
          )}
          {visits && canReport && salon.role !== 'staff' && till && !till.own && (
            <View style={styles.till} testID="till" accessibilityRole="summary">
              {till.unpaid > 0 ? (
                <Text style={styles.tillUnpaid}>
                  {fill(t.day.tillUnpaid, { n: String(till.unpaid) })}
                </Text>
              ) : null}
              <TillCloseSection
                api={api}
                t={t}
                locale={props.locale}
                salon={salon}
                date={date}
                timeZone={props.timeZone}
                reloads={reloads}
                onSaved={(close) =>
                  setDayReport((prev) =>
                    prev?.report.from === close.date ? { ...prev, close } : prev,
                  )
                }
              />
            </View>
          )}
        </DayReport>
      )}
    </>
  );
}

/** Task 351: the share sheet on phones; in the web preview the browser's menu or the clipboard. */
function textShareTools(): TextShareTools {
  if (Platform.OS !== 'web') {
    return { native: (c) => Share.share({ message: c.message, title: c.title }) };
  }
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  return {
    webShare: nav?.share ? (data) => nav.share(data) : undefined,
    copy: nav?.clipboard ? (text) => nav.clipboard.writeText(text) : undefined,
  };
}

// The grid and the summary are replaced on every new day. A browser must not hold the scroll
// position to them.
const noAnchor = Platform.OS === 'web' && ({ overflowAnchor: 'none' } as ViewStyle);

const styles = themedStyles(() => ({
  shell: { flex: 1 },
  screen: {
    ...(Platform.OS === 'web' && { userSelect: 'none' as const, WebkitTouchCallout: 'none' }),
    padding: 12,
    paddingBottom: 64,
    gap: 8,
    backgroundColor: colors.background,
  },
  menuText: { color: colors.ink, fontSize: 14, flexShrink: 1 },
  actions: {
    position: 'absolute',
    right: 12,
    bottom: 60,
    maxWidth: '92%',
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 8,
    elevation: 5,
    borderColor: colors.line,
    borderWidth: 1,
  },
  till: {
    gap: 2,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.card,
  },
  tillUnpaid: { fontSize: 14, fontWeight: '600', color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  light: { color: colors.onAccent },
  visit: { padding: 12, borderRadius: 14, overflow: 'hidden' },
  time: { fontSize: 16, fontWeight: '700', color: colors.ink },
  customer: { fontSize: 17, fontWeight: '600', color: colors.ink },
  info: { color: colors.success, fontSize: 15 },
}));
