import { clientLogger } from '../lib/logger';
import { useHeaderOffset } from '../components/useHeaderOffset';
import { RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ClayChevronLeft,
  ClayChevronRight,
  ClayCircle,
  ClayPlus,
} from '../components/ClayGlyph';
import { ClayBottomNav, NavDestination } from '../components/ClayNavBar';
import { EmptyState } from '../components/EmptyState';
import { ProgressiveBlurEdge } from '../components/ProgressiveBlurEdge';
import {
  EditableNote,
  EditableTaskCard,
  EditableTodo,
  NoteEditDrawer,
  TaskCardEditDrawer,
  TodoEditDrawer,
} from '../components/EditDrawers';
import { ClayIcon, DatePillInput } from '../components/Pickers';
import { ApiClient, buildClientTime, ChatContextHint } from '../lib/api';
import { readCache, writeCache } from '../lib/cache';

interface Props {
  api: ApiClient;
  username?: string;
  refreshKey: number;
  isActive?: boolean;
  hasReminderDot?: boolean;
  hasUpdateDot?: boolean;
  onNavigate?: (dest: NavDestination) => void;
  onDataMutated: () => void;
  onDeleted: (entity: 'bill' | 'todo' | 'note' | 'task', id: number, label: string) => void;
  onPrefillAssistant: (starterText: string, context?: ChatContextHint) => void;
  onToast: (msg: string) => void;
  registerBackHandler: (fn: () => boolean) => () => void;
}

function gradeBadgeClass(label?: string | null): string {
  if (label === '优秀') return 'bg-[#ECFDF5] text-[#047857]';
  if (label === '完成') return 'bg-[#EEF2FF] text-[#3730A3]';
  return 'bg-[#FEF2F2] text-[#B91C1C]';
}

function gradeBarColor(label?: string | null): string {
  if (label === '优秀') return '#0C875E';
  if (label === '完成') return '#6366F1';
  return '#D83D3D';
}

function formatTaskSpan(startDate?: string | null, endDate?: string | null): string {
  if (!startDate && !endDate) return '';
  const s = startDate ? startDate.slice(5) : '';
  const e = endDate ? endDate.slice(5) : '';
  if (s && e) return `${s} ~ ${e}`;
  if (e) return `至 ${e}`;
  return `${s} 起`;
}

type ScheduleViewMode = 'day' | 'week' | 'month';
const DEFAULT_SCHEDULE_VIEW: ScheduleViewMode = 'week';
type ScheduleSectionTab = 'todo' | 'task' | 'note';
type TaskStatusTab = 'active' | 'archived';

const WEEKDAYS_SHORT = ['一', '二', '三', '四', '五', '六', '日'];
const WEEKDAYS_LABEL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function cycleShortBadge(cycleType: string, target: number): { text: string; cls: string } {
  if (cycleType === 'daily') {
    return { text: `每日 ${target} 次`, cls: 'bg-[#F1F4F9] text-[#5B677B]' };
  }
  if (cycleType === 'weekly') {
    return { text: `每周 ${target} 次`, cls: 'bg-[#EEF2FF] text-[#3730A3]' };
  }
  return { text: `每月 ${target} 次`, cls: 'bg-[#FEF7DC] text-[#713F12]' };
}

function fmtYMD(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function parseYMD(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function shiftDate(ymd: string, deltaDays: number): string {
  const dt = parseYMD(ymd);
  dt.setDate(dt.getDate() + deltaDays);
  return fmtYMD(dt);
}

function shiftMonthClamped(ymd: string, deltaMonths: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const total = y * 12 + (m - 1) + deltaMonths;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const maxDay = new Date(ny, nm, 0).getDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, maxDay)).padStart(2, '0')}`;
}

function getWeekDays(ymd: string): string[] {
  const dt = parseYMD(ymd);
  const day = dt.getDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diffToMon);
  return Array.from({ length: 7 }).map((_, i) => {
    const cur = new Date(dt);
    cur.setDate(dt.getDate() + i);
    return fmtYMD(cur);
  });
}

function getMonthCalendarCells(ymd: string): Array<{ date: string; day: number; inMonth: boolean }> {
  const [y, m] = ymd.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const firstWeekday = first.getDay(); // 0=Sun..6=Sat
  const offset = firstWeekday === 0 ? 6 : firstWeekday - 1; // Mon=0..Sun=6
  const daysInMonth = new Date(y, m, 0).getDate();
  const totalCells = Math.ceil((offset + daysInMonth) / 7) * 7;

  const start = new Date(y, m - 1, 1 - offset);
  return Array.from({ length: totalCells }).map((_, i) => {
    const cur = new Date(start);
    cur.setDate(start.getDate() + i);
    return {
      date: fmtYMD(cur),
      day: cur.getDate(),
      inMonth: cur.getMonth() === m - 1 && cur.getFullYear() === y,
    };
  });
}

function formatDayHeading(ymd: string, today: string): string {
  const [, m, d] = ymd.split('-').map(Number);
  const wd = WEEKDAYS_LABEL[parseYMD(ymd).getDay()];
  if (ymd === today) return `${m}月${d}日 ${wd} · 今天`;
  if (ymd === shiftDate(today, 1)) return `${m}月${d}日 ${wd} · 明天`;
  if (ymd === shiftDate(today, -1)) return `${m}月${d}日 ${wd} · 昨天`;
  return `${m}月${d}日 ${wd}`;
}

function formatMonthLabel(ymd: string): string {
  const [y, m] = ymd.split('-').map(Number);
  return `${y}年${m}月`;
}

function formatWeekLabel(ymd: string): string {
  const days = getWeekDays(ymd);
  const s = days[0].slice(5).replace('-', '/');
  const e = days[6].slice(5).replace('-', '/');
  return `${s} – ${e}`;
}

/** 日程工作台：支持按「月 / 周 / 日」查看，保留即将到期优先、+1/补打卡防误触与扁平 divide-y 卡片风格 */
export function SchedulePage({
  api,
  username = '',
  refreshKey,
  isActive = true,
  hasReminderDot = false,
  hasUpdateDot = false,
  onNavigate,
  onDataMutated,
  onDeleted,
  onPrefillAssistant,
  onToast,
  registerBackHandler,
}: Props) {
  const today = buildClientTime().date;
  const headerRef = useHeaderOffset();
  const [viewMode, setViewMode] = useState<ScheduleViewMode>(DEFAULT_SCHEDULE_VIEW);
  const [sectionTab, setSectionTab] = useState<ScheduleSectionTab>('todo');
  const [selectedDate, setSelectedDate] = useState(today);
  const [focusedDate, setFocusedDate] = useState<string | null>(null);
  const [taskStatusTab, setTaskStatusTab] = useState<TaskStatusTab>('active');
  const [showCompletedTodos, setShowCompletedTodos] = useState(false);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<Awaited<ReturnType<ApiClient['getScheduleView']>> | null>(null);

  const [togglingIds, setTogglingIds] = useState<Set<number>>(new Set());
  const [checkingIds, setCheckingIds] = useState<Set<number>>(new Set());
  const [postponingId, setPostponingId] = useState<number | null>(null);

  const [editingTodo, setEditingTodo] = useState<EditableTodo | null>(null);
  const [editingNote, setEditingNote] = useState<EditableNote | null>(null);
  const [editingTaskCard, setEditingTaskCard] = useState<EditableTaskCard | null>(null);
  const [detailTaskId, setDetailTaskId] = useState<number | null>(null);
  const [taskDetail, setTaskDetail] = useState<Awaited<ReturnType<ApiClient['getTaskCardDetail']>> | null>(null);
  const [manualCheckinDate, setManualCheckinDate] = useState(today);
  const [manualCheckinNote, setManualCheckinNote] = useState('');
  const [submittingCheckin, setSubmittingCheckin] = useState(false);
  const [deletingCheckinId, setDeletingCheckinId] = useState<number | null>(null);

  const reqSeqRef = useRef(0);

  const overlayRef = useRef({ editingTodo, editingNote, editingTaskCard, detailTaskId });
  overlayRef.current = { editingTodo, editingNote, editingTaskCard, detailTaskId };

  useEffect(() => {
    return registerBackHandler(() => {
      const s = overlayRef.current;
      if (s.editingTodo) {
        setEditingTodo(null);
        return true;
      }
      if (s.editingNote) {
        setEditingNote(null);
        return true;
      }
      if (s.editingTaskCard) {
        setEditingTaskCard(null);
        return true;
      }
      if (s.detailTaskId !== null) {
        setDetailTaskId(null);
        return true;
      }
      return false;
    });
  }, [registerBackHandler]);

  const actionTargetDate = viewMode === 'day' ? selectedDate : focusedDate || today;
  const isPastDate = actionTargetDate < today;
  const future = actionTargetDate > today;
  const locks = useRef(new Set<number>());
  const [undo, setUndo] = useState<{cardId:number; id:number; label:string} | null>(null);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), 5000);
    return () => clearTimeout(timer);
  }, [undo]);
  const load = async (dateVal: string, mode: ScheduleViewMode) => {
    const cacheKey = `schedule:${dateVal}|${mode}|${actionTargetDate}`;
    const cached = readCache<Awaited<ReturnType<ApiClient['getScheduleView']>>>(username, cacheKey);
    const seq = ++reqSeqRef.current;
    if (cached) {
      setLoading(false);
      setData(cached);
    }
    if (!cached) setLoading(true);
    try {
      const res = await api.getScheduleView(dateVal, mode, actionTargetDate);
      if (seq === reqSeqRef.current) {
        setData(res);
        if (sectionTab === 'task') clientLogger.info('checkin_view_loaded', '习惯进度已刷新', {dateVal,mode,actionTargetDate});
        writeCache(username, cacheKey, res);
      }
    } catch (err) {
      clientLogger.error('schedule_refresh_failed', err, {dateVal, mode, actionTargetDate});
      if (seq === reqSeqRef.current) {
        onToast('日程刷新失败，请重新打开核对进度');
      }
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    // Reset while hidden so returning never requests the previous mode first.
    if (!isActive) {
      setViewMode(DEFAULT_SCHEDULE_VIEW);
      setFocusedDate(null);
    }
    setSelectedDate(buildClientTime().date);
  }, [isActive]);

  useEffect(() => {
    if (!isActive) { ++reqSeqRef.current; return; }
    void load(selectedDate, viewMode);
  }, [isActive, selectedDate, viewMode, actionTargetDate, refreshKey]);

  useEffect(() => {
    if (detailTaskId === null) return;
    let active = true;
    api.getTaskCardDetail(detailTaskId, manualCheckinDate).then(d => {
      if (active) setTaskDetail(d);
    }).catch(err => {
      if (!active) return;
      clientLogger.error('checkin_detail_refresh', err, {detailTaskId, manualCheckinDate});
      onToast('详情刷新失败，请重新打开核对进度');
      setDetailTaskId(null);
    });
    return () => { active = false; };
  }, [detailTaskId, manualCheckinDate, refreshKey]);

  const switchMode = (next: ScheduleViewMode) => {
    if (next === viewMode) return;
    setViewMode(next);
    setFocusedDate(null);
  };

  const stepPeriod = (delta: -1 | 1) => {
    setFocusedDate(null);
    if (viewMode === 'day') {
      setSelectedDate((d) => shiftDate(d, delta));
    } else if (viewMode === 'week') {
      setSelectedDate((d) => shiftDate(d, delta * 7));
    } else {
      setSelectedDate((d) => shiftMonthClamped(d, delta));
    }
  };

  const jumpToCurrent = () => {
    setSelectedDate(today);
    setFocusedDate(null);
  };

  const handleToggleDayCell = (cellDate: string, inMonth = true) => {
    if (!inMonth) {
      setSelectedDate(cellDate);
      setFocusedDate(cellDate);
      return;
    }
    setFocusedDate((prev) => (prev === cellDate ? null : cellDate));
  };

  const handleToggleTodo = async (id: number) => {
    if (togglingIds.has(id)) return;
    const prevData = data;
    const prevItem =
      prevData?.todos.find((t) => t.id === id) || prevData?.overdueTodos.find((t) => t.id === id);
    const optimisticStatus: 'pending' | 'completed' = prevItem?.status === 'completed' ? 'pending' : 'completed';

    // 乐观更新：点下去 <16ms 立即完成状态切换，后台静默同步
    if (prevData && prevItem) {
      const patch = (t: (typeof prevData.todos)[number]) =>
        t.id === id ? { ...t, status: optimisticStatus, completed_at: optimisticStatus === 'completed' ? buildClientTime().date : null } : t;
      const next = {
        ...prevData,
        todos: prevData.todos.map(patch),
        overdueTodos:
          optimisticStatus === 'completed'
            ? prevData.overdueTodos.filter((t) => t.id !== id)
            : prevData.overdueTodos,
      };
      setData(next);
      writeCache(username, `schedule:${selectedDate}|${viewMode}|${actionTargetDate}`, next);
      onToast(optimisticStatus === 'completed' ? '已完成' : '已取消完成');
    }

    setTogglingIds((prev) => new Set(prev).add(id));
    try {
      const res = await api.toggleTodo(id);
      if (!prevData) {
        onToast(res.status === 'completed' ? '已完成' : '已取消完成');
      }
      onDataMutated();
    } catch (err) {
      if (prevData) {
        setData(prevData);
        writeCache(username, `schedule:${selectedDate}|${viewMode}|${actionTargetDate}`, prevData);
      }
      onToast(err instanceof Error ? err.message : '操作失败，已恢复');
    } finally {
      setTogglingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const handlePostponeTodo = async (todoId?: number) => {
    if (postponingId !== null) return;
    const prevData = data;

    // 乐观更新：逾期待办立即移至今日列表
    if (prevData) {
      const moved = todoId
        ? prevData.overdueTodos.filter((t) => t.id === todoId)
        : prevData.overdueTodos;
      if (moved.length > 0) {
        const movedIds = new Set(moved.map((t) => t.id));
        const movedUpdated = moved.map((t) => ({ ...t, todo_date: today, completed_at: null }));
        const nextTodos =
          viewMode === 'day' && selectedDate === today
            ? [...movedUpdated.filter((t) => !prevData.todos.some((x) => x.id === t.id)), ...prevData.todos]
            : prevData.todos.map((t) => (movedIds.has(t.id) ? { ...t, todo_date: today } : t));
        const next = {
          ...prevData,
          overdueTodos: prevData.overdueTodos.filter((t) => !movedIds.has(t.id)),
          todos: nextTodos,
        };
        setData(next);
        writeCache(username, `schedule:${selectedDate}|${viewMode}|${actionTargetDate}`, next);
        onToast(todoId ? '已顺延至今日' : `已将 ${moved.length} 项顺延至今日`);
      }
    }

    setPostponingId(todoId || -1);
    try {
      const res = await api.postponeOverdueTodos(todoId);
      if (!prevData) {
        onToast(todoId ? '已顺延至今日' : `已将 ${res.postponedCount} 项顺延至今日`);
      }
      onDataMutated();
    } catch (err) {
      if (prevData) {
        setData(prevData);
        writeCache(username, `schedule:${selectedDate}|${viewMode}|${actionTargetDate}`, prevData);
      }
      onToast(err instanceof Error ? err.message : '顺延失败，已恢复');
    } finally {
      setPostponingId(null);
    }
  };



  const submitHit = async (cardId:number, name:string, date:string, done:number, note:string, extra=false) => {
    if (date > buildClientTime().date || locks.current.has(cardId)) return;
    locks.current.add(cardId);
    const action = `ck_${cardId}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    setCheckingIds(new Set(locks.current));
    try {
      const res = await api.checkinTaskCard(cardId, date, note, action, done, extra);
      ++reqSeqRef.current;
      setLoading(false);
      setData(cur => cur?.cycleDate === date ? {...cur, taskCards:cur.taskCards.map(card =>
        card.id !== cardId ? card : {...card,currentCycleDone:res.done,currentCycleAchieved:res.achieved,targetCount:res.target}
      )} : cur);
      setTaskDetail(cur => cur?.card.id === cardId && cur.cycleDate === date && cur.stat ?
        {...cur,stat:{...cur.stat,currentCycleDone:res.done,targetCount:res.target}} : cur);
      setManualCheckinNote('');
      setUndo({cardId,id:res.checkinId,label:`${name} · ${date.slice(5)} ${date < today ? '已补卡' : '已打卡'} ${res.done}/${res.target}`});
    } catch (err) {
      clientLogger.error('checkin_submit',err,{cardId,date,done,extra},action);
      onToast(err instanceof Error && !/超时|无法连接/.test(err.message) ? err.message : '提交未确认，正在核对进度，请勿重复点击');
    } finally {
      locks.current.delete(cardId);
      setCheckingIds(new Set(locks.current));
      onDataMutated();
    }
  };

  const openTaskDetail = (id: number) => {
    setDetailTaskId(id);
    setTaskDetail(null);
    setManualCheckinDate(actionTargetDate);
    setManualCheckinNote('');
  };

  const stat = taskDetail?.stat;
  const detailReady = taskDetail?.cycleDate === manualCheckinDate && !!stat;
  const full = !!stat && stat.currentCycleDone >= stat.targetCount;
  const handleManualCheckin = async () => {
    if (!taskDetail || !stat || !detailReady || submittingCheckin || manualCheckinDate > today) return;
    if (full && !window.confirm(`本周期已达标。确认在 ${manualCheckinDate} 额外记录一次？完成率最多为 100%。`)) return;
    setSubmittingCheckin(true);
    try {
      await submitHit(taskDetail.card.id,taskDetail.card.name,manualCheckinDate,stat.currentCycleDone,manualCheckinNote.trim(),full);
    } finally { setSubmittingCheckin(false); }
  };

  const handleUndoCheckin = async (checkinId:number, cardId = detailTaskId) => {
    if (cardId === null || deletingCheckinId !== null || locks.current.has(cardId)) return;
    locks.current.add(cardId);
    setDeletingCheckinId(checkinId);
    try {
      await api.deleteTaskCheckin(cardId, checkinId);
      setUndo(prev => prev?.id === checkinId ? null : prev);
      onToast('已撤销该次打卡');
    } catch (err) {
      clientLogger.error('checkin_undo',err,{cardId,checkinId});
      onToast('撤销未确认，请刷新核对');
    } finally {
      locks.current.delete(cardId);
      setDeletingCheckinId(null);
      onDataMutated();
    }
  };

  const weekDays = useMemo(() => getWeekDays(selectedDate), [selectedDate]);
  const monthCells = useMemo(() => getMonthCalendarCells(selectedDate), [selectedDate]);

  const includesToday =
    viewMode === 'day'
      ? selectedDate === today
      : viewMode === 'week'
        ? weekDays.includes(today)
        : selectedDate.slice(0, 7) === today.slice(0, 7);

  const allRangeTodos = data?.todos || [];
  const allRangeNotes = data?.notes || [];
  const overdueTodosRaw = data?.overdueTodos || [];
  const showOverdue = Boolean(
    overdueTodosRaw.length > 0 && includesToday && (!focusedDate || focusedDate === today),
  );
  const overdueTodos = showOverdue ? overdueTodosRaw : [];
  const taskCards = data?.cycleDate === actionTargetDate ? data.taskCards : [];
  const activeTaskCards = useMemo(() => taskCards.filter((c) => c.status === 'active'), [taskCards]);
  const archivedTaskCards = useMemo(() => taskCards.filter((c) => c.status === 'archived'), [taskCards]);
  const visibleTaskCards = taskStatusTab === 'active' ? activeTaskCards : archivedTaskCards;

  // 全局即将到期提醒（已迁移至待办 todos 表）
  const upcomingReminders = useMemo(() => {
    if (data?.upcomingReminders) return data.upcomingReminders;
    return allRangeTodos.filter((t) => t.remind_at && t.reminder_status === 'pending');
  }, [data, allRangeTodos]);

  // 周/月网格每日状态小圆点索引
  const dayMarkers = useMemo(() => {
    const map = new Map<string, { pendingTodo: boolean; overdueTodo: boolean; doneTodo: boolean; reminder: boolean; note: boolean }>();
    const ensure = (d: string) => {
      let cur = map.get(d);
      if (!cur) {
        cur = { pendingTodo: false, overdueTodo: false, doneTodo: false, reminder: false, note: false };
        map.set(d, cur);
      }
      return cur;
    };
    for (const t of allRangeTodos) {
      const m = ensure(t.todo_date);
      if (t.remind_at && t.reminder_status === 'pending') m.reminder = true;
      if (t.status === 'completed') m.doneTodo = true;
      else if (t.todo_date < today) m.overdueTodo = true;
      else m.pendingTodo = true;
    }
    for (const n of allRangeNotes) {
      const m = ensure(n.target_date);
      m.note = true;
    }
    return map;
  }, [allRangeTodos, allRangeNotes, today]);

  // 应用 focusedDate 过滤
  const visibleTodos = useMemo(() => {
    if (viewMode === 'day' || !focusedDate) return allRangeTodos;
    return allRangeTodos.filter((t) => t.todo_date === focusedDate);
  }, [allRangeTodos, viewMode, focusedDate]);

  const pendingTodos = visibleTodos.filter((t) => t.status !== 'completed');
  const completedTodos = visibleTodos.filter((t) => t.status === 'completed');

  const todosByDate = useMemo(() => {
    const map = new Map<string, typeof visibleTodos>();
    for (const t of pendingTodos) {
      const arr = map.get(t.todo_date) || [];
      arr.push(t);
      map.set(t.todo_date, arr);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [pendingTodos]);

  const filteredNotes = useMemo(() => {
    return viewMode === 'day' || !focusedDate
      ? allRangeNotes
      : allRangeNotes.filter((n) => n.target_date === focusedDate);
  }, [allRangeNotes, viewMode, focusedDate]);

  const quickBackLabel = viewMode === 'day' ? '今天' : viewMode === 'week' ? '本周' : '本月';

  const renderDots = (ymd: string) => {
    const m = dayMarkers.get(ymd);
    const checked = taskCards.some(card => card.recentDates?.includes(ymd));
    const dots: string[] = checked ? ['#0D9488'] : [];
    if (m?.overdueTodo) dots.push('#D83D3D');
    else if (m?.pendingTodo) dots.push('#F5C431');
    else if (m?.doneTodo) dots.push('#0C875E');
    if (m?.reminder) dots.push('#FB923C');
    if (m?.note && dots.length < 3) dots.push('#6366F1');
    if (dots.length === 0) return null;
    return (
      <div className="flex items-center justify-center gap-0.5 mt-1 h-1.5">
        {dots.slice(0, 3).map((color, i) => (
          <span key={i} className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: color }} />
        ))}
      </div>
    );
  };

  const renderTodoRow = (t: (typeof visibleTodos)[number], showDateTag = false) => {
    const busy = togglingIds.has(t.id);
    const isOver = t.todo_date < today && t.status !== 'completed';
    return (
      <div key={t.id} className="record-row flex items-center gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => handleToggleTodo(t.id)}
          className={`w-8 h-8 -ml-1.5 flex items-center justify-center shrink-0 transition active:scale-90 disabled:opacity-40 ${
            isOver ? 'text-[#ef4444]' : 'text-[#94a3b8]'
          }`}
          aria-label="标记完成"
        >
          <ClayCircle className="w-5 h-5" />
        </button>
        <button type="button" onClick={() => setEditingTodo(t)} className="flex-1 min-w-0 text-left py-1">
          <div className="record-title truncate">{t.title}</div>
          {(t.remind_at || (showDateTag && isOver)) && (
            <div className="flex items-center gap-2 mt-0.5 text-[11px] tabular-nums">
              {t.remind_at && (
                <span className={`inline-flex items-center gap-1 ${t.reminder_status === 'done' ? 'text-[#94A3B8]' : 'text-[#A56A07] font-semibold'}`}>
                  <ClayIcon name="ui_bell" size={14} />
                  {t.remind_at.slice(5)}
                  {t.reminder_status === 'done' ? ' · 已提醒' : ''}
                </span>
              )}
              {showDateTag && isOver && <span className="text-[#D83D3D] font-medium">{t.todo_date.slice(5)} 逾期</span>}
            </div>
          )}
        </button>
      </div>
    );
  };

  return (
    <div className="relative h-full overflow-hidden bg-[#F8F9FB]">
      {/* 顶部渐进式高斯模糊：悬浮在滚动卡片上方、标题与切换器下方 */}
      <ProgressiveBlurEdge edge="top" className="[--pbe-h:132px] lg:[--pbe-h:84px]" />

      {/* 顶栏：透明悬浮，左标题 + 右侧日/周/月胶囊，下方居中无图标日期切换胶囊 */}
      <header ref={headerRef} className="absolute top-0 inset-x-0 z-20 pointer-events-none bg-transparent safe-pt">
        <div className="w-full max-w-5xl mx-auto px-4 lg:px-8 pt-2.5 pb-3 lg:pt-3.5 space-y-3 lg:space-y-0 lg:flex lg:items-center lg:justify-between lg:gap-4">
          {/* 第 1 行：标题 + 日/周/月胶囊切换器 */}
          <div className="flex items-center justify-between gap-3 w-full lg:w-auto lg:absolute lg:justify-start lg:gap-5">
            <h1 className="text-[22px] lg:text-[20px] font-bold text-[#1E293B] tracking-tight leading-none shrink-0">日程</h1>

            {/* 日 / 周 / 月 极简柔灰胶囊切换器（与页面内其余分段器风格 100% 统一） */}
            <div className="pointer-events-auto inline-flex items-center gap-0.5 bg-[#F1F4F9] p-1 rounded-full ml-auto lg:ml-0 shrink-0">
              {(
                [
                  ['day', '日'],
                  ['week', '周'],
                  ['month', '月'],
                ] as const
              ).map(([id, label]) => {
                const active = viewMode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => switchMode(id)}
                    aria-label={`${label}视图`}
                    aria-pressed={active}
                    className={`w-9 h-7 rounded-full text-[13px] inline-flex items-center justify-center transition-all active:scale-95 ${
                      active ? 'bg-white text-[#1E293B] font-bold shadow-xs' : 'text-[#64748B] font-medium hover:text-[#1E293B]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 第 2 行（移动端居中 / 桌面端右对齐）：纯净无图标日期步进胶囊 */}
          <div className="relative w-fit mx-auto flex items-center justify-center self-center shrink-0">
            {(!includesToday || focusedDate !== null) && (
              <button
                type="button"
                aria-label={quickBackLabel} title={quickBackLabel} onClick={jumpToCurrent}
                className="pointer-events-auto absolute left-full ml-1 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center rounded-full bg-[#FFF4C6] text-[#70540B] active:scale-95"
              >
                <RotateCcw size={17} />
              </button>
            )}
            <div className="pointer-events-auto flex items-center bg-white border border-[#E8ECF2] rounded-full px-1 py-px shadow-xs">
              <button
                type="button"
                onClick={() => stepPeriod(-1)}
                className="w-10 h-10 rounded-full hover:bg-[#F1F4F9] flex items-center justify-center text-[#5B677B] transition-colors shrink-0"
                aria-label="上一周期"
              >
                <ClayChevronLeft className="w-4 h-4" />
              </button>
              {viewMode === 'day' ? (
                <DatePillInput
                  value={selectedDate}
                  onChange={setSelectedDate}
                  compact
                  showIcon={false}
                  className="w-[min(128px,36vw)] tabular-nums justify-center py-0.5 px-2 text-[14px]"
                />
              ) : (
                <span className="w-[min(128px,36vw)] tabular-nums inline-flex items-center justify-center py-0.5 px-2 text-[14px] font-semibold text-[#1E293B] tabular-nums whitespace-nowrap">
                  {viewMode === 'week' ? formatWeekLabel(selectedDate) : formatMonthLabel(selectedDate)}
                </span>
              )}
              <button
                type="button"
                onClick={() => stepPeriod(1)}
                className="w-10 h-10 rounded-full hover:bg-[#F1F4F9] flex items-center justify-center text-[#5B677B] transition-colors shrink-0"
                aria-label="下一周期"
              >
                <ClayChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* 内容区：全屏高度穿透到顶栏与底部 4 角色导航后方 */}
      <div className={`h-full flex flex-col overflow-y-auto pt-[var(--header-height,118px)] pb-[96px] lg:pb-8 transition-opacity ${loading && data ? 'opacity-65' : 'opacity-100'}`}>
        <div className="w-full max-w-5xl mx-auto px-4 lg:px-8 space-y-4 lg:space-y-5 flex-1 flex flex-col">
          {/* 周视图 7 日条 */}
          {viewMode === 'week' && (
            <section className="bg-white border border-[#E8ECF2] rounded-2xl p-3 sm:p-4 shadow-xs space-y-2.5">
              <div className="grid grid-cols-7 gap-1">
                {weekDays.map((ymd, idx) => {
                  const isToday = ymd === today;
                  const isFocused = focusedDate === ymd;
                  const dayNum = Number(ymd.slice(8, 10));
                  return (
                    <button
                      key={ymd}
                      type="button"
                      onClick={() => handleToggleDayCell(ymd, true)}
                      className="flex flex-col items-center py-2 rounded-2xl hover:bg-[#F8F9FB] transition"
                    >
                      <span className="text-[11px] text-[#94A3B8] mb-1.5">{WEEKDAYS_SHORT[idx]}</span>
                      <span
                        className={`w-9 h-9 rounded-full flex items-center justify-center text-sm tabular-nums transition ${
                          isFocused || (!focusedDate && isToday)
                            ? 'bg-[#F5C431] text-[#1E293B] font-bold shadow-xs'
                            : isToday
                              ? 'bg-[#FEF7DC] text-[#A56A07] font-bold'
                              : 'text-[#1E293B] font-medium'
                        }`}
                      >
                        {dayNum}
                      </span>
                      {renderDots(ymd)}
                    </button>
                  );
                })}
              </div>
              {focusedDate && (
                <div className="pt-2 border-t border-[#F1F4F9] flex items-center justify-between text-xs px-1">
                  <span className="text-[#5B677B]">已筛选：{formatDayHeading(focusedDate, today)}</span>
                  <button
                    type="button"
                    onClick={() => setFocusedDate(null)}
                    className="font-semibold text-[#1E293B] hover:underline"
                  >
                    看整周
                  </button>
                </div>
              )}
            </section>
          )}

          {/* 月视图完整月历网格 */}
          {viewMode === 'month' && (
            <section className="bg-white border border-[#E8ECF2] rounded-2xl p-3 sm:p-5 shadow-xs space-y-2">
              <div className="grid grid-cols-7 gap-1 text-center pb-1">
                {WEEKDAYS_SHORT.map((wd) => (
                  <div key={wd} className="text-[11px] font-medium text-[#94A3B8] py-1">
                    {wd}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {monthCells.map((cell) => {
                  const isToday = cell.date === today;
                  const isFocused = focusedDate === cell.date;
                  return (
                    <button
                      key={cell.date}
                      type="button"
                      onClick={() => handleToggleDayCell(cell.date, cell.inMonth)}
                      className={`min-h-[44px] sm:min-h-[52px] flex flex-col items-center justify-center rounded-2xl transition ${
                        isFocused ? 'bg-[#FEF7DC]/40' : 'hover:bg-[#F8F9FB]'
                      }`}
                    >
                      <span
                        className={`w-8 h-8 rounded-full flex items-center justify-center text-xs sm:text-sm tabular-nums transition ${
                          isFocused || (!focusedDate && isToday)
                            ? 'bg-[#F5C431] text-[#1E293B] font-bold shadow-xs'
                            : isToday
                              ? 'bg-[#FEF7DC] text-[#A56A07] font-bold'
                              : cell.inMonth
                                ? 'text-[#1E293B] font-medium'
                                : 'text-[#CBD5E1]'
                        }`}
                      >
                        {cell.day}
                      </span>
                      {renderDots(cell.date)}
                    </button>
                  );
                })}
              </div>
              <div className="pt-2.5 border-t border-[#F1F4F9] flex items-center justify-between gap-2 text-[11px] text-[#5B677B] px-1 flex-wrap">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#F5C431]" />
                    待办
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#FB923C]" />
                    提醒
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0C875E]" />
                    已清
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#6366F1]" />
                    笔记
                  </span>
                </div>
                {focusedDate ? (
                  <button
                    type="button"
                    onClick={() => setFocusedDate(null)}
                    className="font-semibold text-[#0f172a] hover:underline"
                  >
                    已筛选 {focusedDate.slice(5)} · 看整月
                  </button>
                ) : (
                  <span>点击日期可筛选当日</span>
                )}
              </div>
            </section>
          )}

          {isPastDate && (viewMode === 'day' || focusedDate) && (
            <div className="rounded-xl bg-[#fff8dc] border border-[#f5e19a] px-3.5 py-2 text-xs text-[#645f3f] flex items-center justify-between">
              <span>正在查看 {actionTargetDate}，打卡将补记到这一天</span>
              <button type="button" onClick={jumpToCurrent} className="font-semibold text-[#0f172a] underline">
                回今天
              </button>
            </div>
          )}

          {loading && !data ? (
            <div className="py-16 text-center text-xs text-[#94a3b8]">加载中…</div>
          ) : (
            <div className="space-y-3 flex-1 flex flex-col">
              {/* 1. 即将到期的提醒（对齐 Stitch v2 02 / 11） */}
              {upcomingReminders.length > 0 && (
                <section className="bg-white border border-[#E8ECF2] rounded-2xl shadow-xs overflow-hidden">
                  <div className="px-4 py-3 flex items-center justify-between border-b border-[#F1F4F9]">
                    <div className="flex items-center gap-2">
                      <ClayIcon name="todo" size={26} />
                      <h2 className="text-sm font-bold text-[#1E293B]">即将到期</h2>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full bg-[#FEF7DC] text-[#713F12] text-[11px] font-bold tabular-nums">
                      {upcomingReminders.length} 项
                    </span>
                  </div>
                  <div className="divide-y divide-[#F1F4F9]">
                    {upcomingReminders.slice(0, 4).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setEditingTodo(t)}
                        className="w-full text-left px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#F8F9FB] active:scale-[0.99] transition min-h-[44px]"
                      >
                        <span className="text-sm font-medium text-[#1E293B] truncate">{t.title}</span>
                        <span className="text-xs font-bold text-[#A56A07] tabular-nums shrink-0">
                          {(t.remind_at || t.todo_date).replace(/^20\d{2}-/, '')}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* 待办 / 习惯 / 笔记 三项胶囊 Tab 切换（极简无数字） */}
              <div className="grid grid-cols-3 gap-1 bg-[#F1F4F9] p-1 rounded-full">
                {(
                  [
                    ['todo', '待办'],
                    ['task', '习惯'],
                    ['note', '笔记'],
                  ] as const
                ).map(([id, label]) => {
                  const active = sectionTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSectionTab(id)}
                      className={`py-1.5 text-[13px] font-semibold rounded-full transition inline-flex items-center justify-center ${
                        active ? 'bg-white text-[#1E293B] shadow-xs' : 'text-[#5B677B] hover:text-[#1E293B]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {/* 2. 待办 Tab 内容 */}
              {sectionTab === 'todo' && (
                <section className={`space-y-3 ${overdueTodos.length === 0 && visibleTodos.length === 0 ? 'flex-1 flex flex-col' : ''}`}>
                  <div className="flex items-center justify-between px-0.5">
                    <div className="flex items-center gap-2">
                      <ClayIcon name="ui_checklist" size={26} />
                      <h2 className="text-sm font-bold text-[#1E293B]">待办清单</h2>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {overdueTodos.length > 1 && (
                        <button
                          type="button"
                          disabled={postponingId !== null}
                          onClick={() => handlePostponeTodo()}
                          className="text-xs font-medium text-[#f59e0b] hover:text-[#d97706] px-2 py-1"
                        >
                          逾期全顺延
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onPrefillAssistant('添加待办：', {
                            selectedDate: actionTargetDate,
                            source: 'schedule',
                            prefillType: 'todo',
                          });
                        }}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-[#475569] hover:bg-[#f1f5f9] hover:text-[#0f172a] transition-colors"
                        aria-label="新增待办"
                        title="新增待办"
                      >
                        <ClayPlus className="w-[18px] h-[18px]" />
                      </button>
                    </div>
                  </div>

                  {overdueTodos.length === 0 && visibleTodos.length === 0 ? (
                    <EmptyState
                      className="flex-1"
                      title={viewMode === 'day' || focusedDate ? '当日暂无待办' : viewMode === 'week' ? '本周暂无待办' : '本月暂无待办'}
                      subtitle="点右上角 + 或去「灵感」说一句"
                    />
                  ) : (
                  <div className="bg-white border border-[#E8ECF2] rounded-2xl divide-y divide-[#F1F4F9] overflow-hidden shadow-xs">
                      <>
                        {/* 逾期未完成项（仅在不重复出现在范围内时展示） */}
                        {overdueTodos
                          .filter((od) => viewMode === 'day' || !pendingTodos.some((p) => p.id === od.id))
                          .map((t) => {
                            const busy = togglingIds.has(t.id);
                            return (
                              <div key={`od-${t.id}`} className="record-row flex items-center justify-between gap-3">
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleTodo(t.id)}
                                    className="w-8 h-8 -ml-1.5 flex items-center justify-center text-[#ef4444] shrink-0 disabled:opacity-40"
                                    aria-label="标记完成"
                                  >
                                    <ClayCircle className="w-5 h-5" />
                                  </button>
                                  <button type="button" onClick={() => setEditingTodo(t)} className="text-left min-w-0 flex-1">
                                    <div className="text-[15px] font-medium text-[#0f172a] truncate">{t.title}</div>
                                    <div className="text-[11px] text-[#ef4444] tabular-nums">{t.todo_date.slice(5)} 逾期</div>
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  disabled={postponingId !== null}
                                  onClick={() => handlePostponeTodo(t.id)}
                                  className="px-2.5 py-1 rounded-full bg-[#fef2f2] text-[#dc2626] text-[11px] font-medium shrink-0 inline-flex items-center gap-1"
                                  aria-label="顺延至今日"
                                >
                                  <ClayIcon name="ui_calendar_clock" size={16} />
                                  顺延
                                </button>
                              </div>
                            );
                          })}

                        {/* 未完成待办 */}
                        {viewMode === 'day' || focusedDate
                          ? pendingTodos.map((t) => renderTodoRow(t, false))
                          : todosByDate.map(([ymd, items]) => (
                              <div key={ymd} className="divide-y divide-[#f1f5f9]">
                                <div className="px-4 py-2 bg-[#f8fafc] text-xs font-semibold text-[#475569] tabular-nums">
                                  {formatDayHeading(ymd, today)}
                                </div>
                                {items.map((t) => renderTodoRow(t, true))}
                              </div>
                            ))}

                        {/* 已完成待办：默认折叠 */}
                        {completedTodos.length > 0 && (
                          <div>
                            <button
                              type="button"
                              onClick={() => setShowCompletedTodos((v) => !v)}
                              className="w-full px-4 py-2.5 text-left text-xs font-medium text-[#64748b] flex items-center justify-between hover:bg-[#f8fafc] transition"
                            >
                              <span>已完成（{completedTodos.length}）</span>
                              <span>{showCompletedTodos ? '收起' : '展开'}</span>
                            </button>
                            {showCompletedTodos && (
                              <div className="divide-y divide-[#f1f5f9] border-t border-[#f1f5f9]">
                                {completedTodos.map((t) => (
                                  <div key={t.id} className="px-4 py-2 min-h-[44px] flex items-center gap-3">
                                    <button
                                      type="button"
                                      disabled={togglingIds.has(t.id)}
                                      onClick={() => handleToggleTodo(t.id)}
                                      className="w-8 h-8 -ml-1.5 flex items-center justify-center shrink-0 text-[#10b981]"
                                      aria-label="取消完成"
                                    >
                                      <ClayIcon name="ui_check" size={22} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingTodo(t)}
                                      className="flex-1 min-w-0 text-left flex items-center justify-between gap-2"
                                    >
                                      <span className="text-sm text-[#94a3b8] line-through truncate">{t.title}</span>
                                      {viewMode !== 'day' && !focusedDate && (
                                        <span className="text-[11px] text-[#94a3b8] tabular-nums shrink-0">{t.todo_date.slice(5)}</span>
                                      )}
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </>
                  </div>
                  )}
                </section>
              )}

              {/* 3. 习惯 Tab 内容（对齐 Stitch v2 02 / 11：桌面双列卡片 + 柔粉彩频次胶囊） */}
              {sectionTab === 'task' && (
                <section className={`space-y-3 ${visibleTaskCards.length === 0 ? 'flex-1 flex flex-col' : ''}`}>
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <div className="flex items-center gap-2">
                      <ClayIcon name="ui_clock" size={23} />
                      <h2 className="text-sm font-bold text-[#1E293B]">习惯</h2>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="flex gap-0.5 bg-[#F1F4F9] p-0.5 rounded-full">
                        <button
                          type="button"
                          onClick={() => setTaskStatusTab('active')}
                          className={`px-3 py-1 text-[11px] font-semibold rounded-full transition ${
                            taskStatusTab === 'active' ? 'bg-white text-[#1E293B] shadow-xs' : 'text-[#5B677B]'
                          }`}
                        >
                          进行中
                        </button>
                        <button
                          type="button"
                          onClick={() => setTaskStatusTab('archived')}
                          className={`px-3 py-1 text-[11px] font-semibold rounded-full transition ${
                            taskStatusTab === 'archived' ? 'bg-white text-[#1E293B] shadow-xs' : 'text-[#5B677B]'
                          }`}
                        >
                          已归档
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onPrefillAssistant('添加习惯：')}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-[#5B677B] hover:bg-[#F1F4F9] hover:text-[#1E293B] transition-colors"
                        aria-label="新建习惯"
                        title="新建习惯"
                      >
                        <ClayPlus className="w-[18px] h-[18px]" />
                      </button>
                    </div>
                  </div>

                  {data?.cycleDate !== actionTargetDate ? (
                    <p className="text-center py-6 text-sm text-slate-500">{loading ? '正在同步进度…' : '暂时无法加载，请重新选择日期'}</p>
                  ) : visibleTaskCards.length === 0 ? (
                    <EmptyState
                      className="flex-1"
                      title={taskStatusTab === 'active' ? '暂无进行中的习惯' : '暂无已归档的习惯'}
                      subtitle={taskStatusTab === 'active' ? '点右上角 + 新建一个小习惯吧' : '到期的习惯会自动归档在这里'}
                    />
                  ) : (
                    <div className="space-y-3 lg:grid lg:grid-cols-2 lg:gap-4 lg:space-y-0">
                      {visibleTaskCards.map((c) => {
                        const isArchived = c.status === 'archived';
                        const spanText = formatTaskSpan(c.startDate, c.endDate);
                        const finalRateVal = c.finalRate ?? c.completionRate;
                        const gradeLabel = c.resultLabel || (finalRateVal >= 100 ? '优秀' : finalRateVal > 90 ? '完成' : '失败');
                        const ratio =
                          isArchived
                            ? Math.max(0, Math.min(100, finalRateVal))
                            : c.currentCycleDone <= 0
                              ? 0
                              : Math.min(100, Math.round((c.currentCycleDone / Math.max(1, c.targetCount)) * 100));
                        const checking = checkingIds.has(c.id) || data?.cycleDate !== actionTargetDate;
                        const achieved = c.currentCycleAchieved;
                        const badge = cycleShortBadge(c.cycleType, c.targetCount);
                        return (
                          <article
                            key={c.id}
                            onClick={() => openTaskDetail(c.id)}
                            className="record-card space-y-3 cursor-pointer hover:border-[#F5C431]/70 active:scale-[0.99] transition"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <h3 className="record-title truncate">{c.name}</h3>
                                  <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums shrink-0 ${badge.cls}`}>
                                    {badge.text}
                                  </span>
                                  {isArchived && (
                                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${gradeBadgeClass(gradeLabel)}`}>
                                      {gradeLabel}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 text-xs tabular-nums flex-wrap">
                                  {isArchived ? (
                                    <span className="font-semibold text-[#5B677B]">最终完成率 {finalRateVal.toFixed(0)}%</span>
                                  ) : (
                                    <span className={achieved ? 'font-bold text-[#0C875E]' : 'font-semibold text-[#1E293B]'}>
                                      进度 {c.currentCycleDone}/{c.targetCount}
                                    </span>
                                  )}
                                  {spanText && (
                                    <span className="text-[#5B677B] text-[11px]">· 周期 {spanText}</span>
                                  )}
                                </div>
                              </div>

                              {isArchived ? (
                                <span className="text-sm font-bold text-[#1E293B] tabular-nums shrink-0 pt-0.5">
                                  {finalRateVal.toFixed(0)}%
                                </span>
                              ) : future ? (
                                <span className="text-xs text-slate-400">不可提前打卡</span>
                              ) : achieved && data?.cycleDate === actionTargetDate ? (
                                <span className="motion-safe:animate-[pulse_0.45s_ease-out_1] h-8 px-4 rounded-full bg-[#ECFDF5] text-[#0C875E] text-xs font-bold inline-flex items-center shrink-0">
                                  ✓ 已达标
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={checking}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void submitHit(c.id, c.name, actionTargetDate, c.currentCycleDone, '');
                                  }}
                                  aria-label={isPastDate ? '补打卡' : '完成一次打卡'}
                                  className="h-8 px-4 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] text-xs font-bold inline-flex items-center shrink-0 shadow-xs transition active:scale-95 disabled:opacity-40"
                                >
                                  <span>{checking ? '同步中…' : isPastDate ? '补打卡' : '打卡'}</span>
                                </button>
                              )}
                            </div>

                            <div className="w-full h-1.5 bg-[#F1F4F9] rounded-full overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all duration-300"
                                style={{
                                  width: `${ratio}%`,
                                  backgroundColor: isArchived ? gradeBarColor(gradeLabel) : achieved ? '#0C875E' : '#F5C431',
                                }}
                              />
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* 4. 笔记 Tab 内容（纯粹记录，无提醒功能） */}
              {sectionTab === 'note' && (
                <section className={`space-y-3 ${filteredNotes.length === 0 ? 'flex-1 flex flex-col' : ''}`}>
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <div className="flex items-center gap-2">
                      <ClayIcon name="ui_note" size={24} />
                      <h2 className="text-sm font-bold text-[#1E293B]">笔记</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onPrefillAssistant('添加笔记：', {
                          selectedDate: actionTargetDate,
                          source: 'schedule',
                          prefillType: 'note',
                        })
                      }
                      className="w-7 h-7 rounded-full flex items-center justify-center text-[#475569] hover:bg-[#f1f5f9] hover:text-[#0f172a] transition-colors"
                      aria-label="新增笔记"
                      title="新增笔记"
                    >
                      <ClayPlus className="w-[18px] h-[18px]" />
                    </button>
                  </div>

                  {filteredNotes.length === 0 ? (
                    <EmptyState
                      className="flex-1"
                      title={viewMode === 'day' || focusedDate ? '暂无笔记' : viewMode === 'week' ? '本周暂无笔记' : '本月暂无笔记'}
                      subtitle="把一闪而过的想法随时记下来"
                    />
                  ) : (
                    <div className="space-y-3">
                      {filteredNotes.map((n) => (
                        <article
                          key={n.id}
                          onClick={() => setEditingNote(n)}
                          className="record-card flex items-start gap-3 cursor-pointer hover:border-[#F5C431]/70 active:scale-[0.995] transition"
                        >
                          <div className="flex-1 min-w-0 space-y-2">
                            <p className="record-title leading-relaxed break-words">{n.content}</p>
                            <div className="flex flex-col items-start gap-1.5">
                              {n.tags && n.tags.split(',').filter(Boolean).length > 0 ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {n.tags
                                    .split(',')
                                    .filter(Boolean)
                                    .slice(0, 4)
                                    .map((t) => (
                                      <span key={t} className="record-tag">
                                        #{t}
                                      </span>
                                    ))}
                                </div>
                              ) : (
                                <span />
                              )}
                              <span className="record-meta">{n.target_date}</span>
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      </div>

      {onNavigate && (
        <>
          <ProgressiveBlurEdge edge="bottom" className="lg:hidden [--pbe-h:96px]" />
          <ClayBottomNav
            active="schedule"
            onSelect={onNavigate}
            hasReminderDot={hasReminderDot}
            hasUpdateDot={hasUpdateDot}
          />
        </>
      )}

      {/* 习惯详情页（Stitch v2 06：排在编辑抽屉之前，彻底修复点击编辑被遮挡的 Bug！） */}
      {detailTaskId !== null && (
        <div
          onClick={() => setDetailTaskId(null)}
          className="fixed inset-0 z-50 bg-[#F8F9FB] lg:bg-[#1E293B]/35 lg:backdrop-blur-[2px] flex lg:items-center lg:justify-center lg:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="subpage-slide-in w-full h-full lg:h-auto lg:max-w-lg lg:max-h-[84vh] bg-[#F8F9FB] lg:rounded-3xl flex flex-col lg:border lg:border-[#E8ECF2] lg:shadow-2xl overflow-hidden"
          >
            <header className="shrink-0 bg-[#F8F9FB] px-4 py-3 safe-pt flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setDetailTaskId(null)}
                className="w-9 h-9 rounded-full bg-white border border-[#E8ECF2] hover:bg-[#F1F4F9] flex items-center justify-center text-[#1E293B] shrink-0"
                aria-label="返回"
              >
                <ClayChevronLeft className="w-4 h-4" />
              </button>
              <div className="flex-1 text-center text-[17px] font-bold text-[#1E293B] truncate">
                {taskDetail?.card.name || '习惯详情'}
              </div>
              {taskDetail ? (
                <button
                  type="button"
                  onClick={() => setEditingTaskCard(taskDetail.card)}
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] text-xs font-bold shrink-0 shadow-xs"
                >
                  <ClayIcon name="ui_pencil" size={14} />
                  编辑
                </button>
              ) : (
                <div className="w-9 shrink-0" />
              )}
            </header>

            <div className="flex-1 overflow-y-auto px-4 lg:px-6 py-2 pb-8 safe-pb space-y-4">
              {taskDetail && (
                <>
                  <div className="flex items-center gap-2 flex-wrap">
                    <ClayIcon name="habit" size={24} />
                    <span className="px-2.5 py-0.5 rounded-full bg-[#EEF2FF] text-[#3730A3] text-[11px] font-bold tabular-nums">
                      {detailReady && stat ? cycleShortBadge(stat.cycleType, stat.targetCount).text : '同步中…'}
                    </span>
                    {(taskDetail.card.start_date || taskDetail.card.end_date) && (
                      <span className="text-xs text-[#5B677B] tabular-nums">
                        {formatTaskSpan(taskDetail.card.start_date, taskDetail.card.end_date)}
                      </span>
                    )}
                    {taskDetail.card.description && (
                      <span className="text-xs text-[#5B677B]">{taskDetail.card.description}</span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-2xl bg-white border border-[#E8ECF2] p-3.5 text-center shadow-xs">
                      <div className="text-xs text-[#5B677B]">当期</div>
                      <div className="text-lg font-bold text-[#1E293B] mt-1 tabular-nums">
                        {detailReady && stat ? `${stat.currentCycleDone}/${stat.targetCount}` : '…'}
                      </div>
                    </div>
                    <div className="rounded-2xl bg-white border border-[#E8ECF2] p-3.5 text-center shadow-xs">
                      <div className="text-xs text-[#5B677B]">完成率</div>
                      <div className="text-lg font-bold text-[#A56A07] mt-1 tabular-nums">
                        {(taskDetail.stat?.completionRate || 0).toFixed(1)}%
                      </div>
                    </div>
                    <div className="rounded-2xl bg-white border border-[#E8ECF2] p-3.5 text-center shadow-xs">
                      <div className="text-xs text-[#5B677B]">累计</div>
                      <div className="text-lg font-bold text-[#0C875E] mt-1 tabular-nums">
                        {taskDetail.stat?.totalCheckins || 0}
                      </div>
                    </div>
                  </div>

                  {taskDetail.card.status === 'active' && (
                    <div className="rounded-2xl bg-white border border-[#E8ECF2] p-4 shadow-xs space-y-3">
                      <div className="text-xs font-bold text-[#1E293B]">手动打卡</div>
                      <div className="flex items-center gap-2">
                        <DatePillInput
                          value={manualCheckinDate}
                          onChange={setManualCheckinDate}
                          compact
                          showIcon={false}
                          className="px-3 py-2 rounded-full bg-[#F1F4F9] text-xs shrink-0"
                        />
                        <input
                          type="text"
                          value={manualCheckinNote}
                          onChange={(e) => setManualCheckinNote(e.target.value)}
                          placeholder="备注"
                          className="flex-1 min-w-0 px-3.5 py-2 rounded-full bg-[#F1F4F9] text-sm text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#F5C431]"
                        />
                        <button
                          type="button"
                          disabled={submittingCheckin || !detailReady || manualCheckinDate > today}
                          onClick={handleManualCheckin}
                          className="px-4 py-2 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] text-xs font-bold shrink-0 active:scale-95 transition disabled:opacity-50"
                        >
                          {submittingCheckin ? '提交中' : manualCheckinDate > today ? '不可提前' : !detailReady ? '同步中' : full ? '额外打卡' : manualCheckinDate < today ? '补卡' : '打卡'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    <div className="text-xs font-bold text-[#1E293B] px-0.5">打卡记录</div>
                    {taskDetail.checkins.length === 0 ? (
                      <div className="rounded-2xl bg-white border border-[#E8ECF2]">
                        <EmptyState compact title="暂无打卡记录" subtitle="点上方「打卡」记下第一次坚持" />
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {taskDetail.checkins.map((ck) => (
                          <div
                            key={ck.id}
                            className="flex items-center justify-between gap-2 text-xs bg-white border border-[#E8ECF2] rounded-2xl px-4 py-3 shadow-xs"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="font-bold text-[#5B677B] tabular-nums shrink-0">{ck.checkin_date}</span>
                              <span className="truncate">{ck.note || '已完成'}</span>
                              {!!ck.suspected && <span className="shrink-0 rounded-md bg-amber-50 px-1.5 py-1 text-amber-800">疑似重复</span>}
                            </div>
                            <button
                              type="button"
                              disabled={deletingCheckinId === ck.id}
                              onClick={() => {
                                if (window.confirm(`确认撤销 ${ck.checkin_date} 这一次打卡？`)) void handleUndoCheckin(ck.id);
                              }}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#D83D3D] bg-[#FEF2F2] px-3 py-1 rounded-full shrink-0 disabled:opacity-40"
                            >
                              <ClayIcon name="ui_undo" size={14} />
                              撤销
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {undo && isActive && <div role="status" className="fixed bottom-[16%] left-1/2 -translate-x-1/2 z-[110] rounded-2xl px-4 py-2 bg-slate-800 text-white text-sm shadow-lg flex items-center gap-3 max-w-[94vw] w-max">
        <span className="truncate">{undo.label}</span>
        <button className="text-amber-300 shrink-0 py-1 font-semibold" type="button" disabled={deletingCheckinId !== null}
          onClick={() => handleUndoCheckin(undo.id,undo.cardId)}>撤销</button>
      </div>}
      {/* 轻编辑抽屉（放在详情层之后，确保层级永远在详情页之上） */}
      <TodoEditDrawer
        todo={editingTodo}
        api={api}
        onClose={() => setEditingTodo(null)}
        onSaved={() => onDataMutated()}
        onDeleted={onDeleted}
        onToast={onToast}
      />
      <NoteEditDrawer
        note={editingNote}
        api={api}
        onClose={() => setEditingNote(null)}
        onSaved={() => onDataMutated()}
        onDeleted={onDeleted}
        onToast={onToast}
      />
      <TaskCardEditDrawer
        card={editingTaskCard}
        api={api}
        onClose={() => setEditingTaskCard(null)}
        onSaved={onDataMutated}
        onDeleted={(entity, id, label) => {
          setDetailTaskId(null);
          onDeleted(entity, id, label);
        }}
        onToast={onToast}
      />
    </div>
  );
}
