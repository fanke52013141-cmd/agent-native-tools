import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  ListTodo,
  NotebookPen,
  Pencil,
  Plus,
  Target,
  Undo2,
} from 'lucide-react';
import {
  EditableNote,
  EditableTaskCard,
  EditableTodo,
  NoteEditDrawer,
  TaskCardEditDrawer,
  TodoEditDrawer,
} from '../components/EditDrawers';
import { DatePillInput } from '../components/Pickers';
import { ApiClient, buildClientTime, ChatContextHint } from '../lib/api';

interface Props {
  api: ApiClient;
  refreshKey: number;
  isActive?: boolean;
  onDataMutated: () => void;
  onDeleted: (entity: 'bill' | 'todo' | 'note' | 'task', id: number, label: string) => void;
  onPrefillAssistant: (starterText: string, context?: ChatContextHint) => void;
  onToast: (msg: string) => void;
  registerBackHandler: (fn: () => boolean) => () => void;
}

function gradeBadgeClass(label?: string | null): string {
  if (label === '优秀') return 'bg-[#ecfdf5] text-[#059669]';
  if (label === '完成') return 'bg-[#eff6ff] text-[#2563eb]';
  return 'bg-[#fef2f2] text-[#dc2626]';
}

function gradeBarColor(label?: string | null): string {
  if (label === '优秀') return '#10b981';
  if (label === '完成') return '#3b82f6';
  return '#ef4444';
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
type ScheduleSectionTab = 'todo' | 'task' | 'note';
type NoteFilter = 'all' | 'reminder' | 'note';
type TaskStatusTab = 'active' | 'archived';

const WEEKDAYS_SHORT = ['一', '二', '三', '四', '五', '六', '日'];
const WEEKDAYS_LABEL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function cycleText(cycleType: string, target: number): string {
  const unit = cycleType === 'daily' ? '每日习惯' : cycleType === 'weekly' ? '每周目标' : '每月目标';
  return `${unit} · 目标 ${target} 次`;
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
  refreshKey,
  isActive = true,
  onDataMutated,
  onDeleted,
  onPrefillAssistant,
  onToast,
  registerBackHandler,
}: Props) {
  const today = buildClientTime().date;
  const [viewMode, setViewMode] = useState<ScheduleViewMode>('day');
  const [sectionTab, setSectionTab] = useState<ScheduleSectionTab>('todo');
  const [selectedDate, setSelectedDate] = useState(today);
  const [focusedDate, setFocusedDate] = useState<string | null>(null);
  const [noteFilter, setNoteFilter] = useState<NoteFilter>('all');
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

  const load = async (dateVal = selectedDate, mode = viewMode) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const res = await api.getScheduleView(dateVal, mode);
      if (seq === reqSeqRef.current) {
        setData(res);
      }
    } catch (err) {
      if (seq === reqSeqRef.current) {
        onToast(err instanceof Error ? err.message : '加载失败');
      }
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const hasLoadedOnceRef = useRef(false);

  useEffect(() => {
    if (isActive) {
      setViewMode('day');
      setFocusedDate(null);
      setSelectedDate(buildClientTime().date);
    }
  }, [isActive]);

  useEffect(() => {
    if (!isActive && !hasLoadedOnceRef.current) return;
    if (isActive) {
      hasLoadedOnceRef.current = true;
      load(selectedDate, viewMode);
    }
  }, [isActive, selectedDate, viewMode, refreshKey]);

  useEffect(() => {
    if (detailTaskId !== null) {
      api
        .getTaskCardDetail(detailTaskId)
        .then((d) => setTaskDetail(d))
        .catch(() => setDetailTaskId(null));
    }
  }, [refreshKey]);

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
    setTogglingIds((prev) => new Set(prev).add(id));
    try {
      const res = await api.toggleTodo(id);
      onToast(res.status === 'completed' ? '已完成' : '已取消完成');
      onDataMutated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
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
    setPostponingId(todoId || -1);
    try {
      const res = await api.postponeOverdueTodos(todoId);
      onToast(todoId ? '已顺延至今日' : `已将 ${res.postponedCount} 项顺延至今日`);
      onDataMutated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '顺延失败');
    } finally {
      setPostponingId(null);
    }
  };

  const actionTargetDate = viewMode === 'day' ? selectedDate : focusedDate || today;
  const isPastDate = actionTargetDate < today;

  const handleQuickCheckin = async (cardId: number, cardName: string) => {
    const targetDate = actionTargetDate < today ? actionTargetDate : undefined;
    const actionId = `ck_${cardId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setCheckingIds((prev) => new Set(prev).add(cardId));
    try {
      const res = await api.checkinTaskCard(cardId, targetDate, '', actionId);
      const label = targetDate
        ? `${cardName} 已补打卡（${res.done}/${res.target}）`
        : res.achieved
          ? `${cardName} 已达标（${res.done}/${res.target}）`
          : `${cardName} +1（${res.done}/${res.target}）`;
      onToast(label);
      onDataMutated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '打卡失败');
    } finally {
      setCheckingIds((prev) => {
        const next = new Set(prev);
        next.delete(cardId);
        return next;
      });
    }
  };

  const openTaskDetail = async (id: number) => {
    setDetailTaskId(id);
    setTaskDetail(null);
    setManualCheckinDate(buildClientTime().date);
    setManualCheckinNote('');
    try {
      const d = await api.getTaskCardDetail(id);
      setTaskDetail(d);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载失败');
      setDetailTaskId(null);
    }
  };

  const handleManualCheckin = async () => {
    if (detailTaskId === null || submittingCheckin) return;
    setSubmittingCheckin(true);
    try {
      const res = await api.checkinTaskCard(detailTaskId, manualCheckinDate || buildClientTime().date, manualCheckinNote.trim());
      setManualCheckinNote('');
      onToast(`已补卡（当期 ${res.done}/${res.target}）`);
      const d = await api.getTaskCardDetail(detailTaskId);
      setTaskDetail(d);
      onDataMutated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '打卡失败');
    } finally {
      setSubmittingCheckin(false);
    }
  };

  const handleUndoCheckin = async (checkinId: number) => {
    if (detailTaskId === null || deletingCheckinId !== null) return;
    setDeletingCheckinId(checkinId);
    try {
      await api.deleteTaskCheckin(detailTaskId, checkinId);
      onToast('已撤销该次打卡');
      const d = await api.getTaskCardDetail(detailTaskId);
      setTaskDetail(d);
      onDataMutated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '撤销失败');
    } finally {
      setDeletingCheckinId(null);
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
  const taskCards = data?.taskCards || [];
  const activeTaskCards = useMemo(() => taskCards.filter((c) => c.status === 'active'), [taskCards]);
  const archivedTaskCards = useMemo(() => taskCards.filter((c) => c.status === 'archived'), [taskCards]);
  const visibleTaskCards = taskStatusTab === 'active' ? activeTaskCards : archivedTaskCards;

  // 全局即将到期提醒（切换上下月也不丢失紧急提醒）
  const upcomingReminders = useMemo(() => {
    if (data?.upcomingReminders) return data.upcomingReminders;
    return allRangeNotes.filter((n) => n.note_type === 'reminder' && n.reminder_status === 'pending');
  }, [data, allRangeNotes]);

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
      if (t.status === 'completed') m.doneTodo = true;
      else if (t.todo_date < today) m.overdueTodo = true;
      else m.pendingTodo = true;
    }
    for (const n of allRangeNotes) {
      const m = ensure(n.target_date);
      if (n.note_type === 'reminder' && n.reminder_status === 'pending') m.reminder = true;
      else m.note = true;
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
    const scoped =
      viewMode === 'day' || !focusedDate
        ? allRangeNotes
        : allRangeNotes.filter((n) => n.target_date === focusedDate);
    return noteFilter === 'reminder'
      ? scoped.filter((n) => n.note_type === 'reminder')
      : scoped.filter((n) => n.note_type === 'note');
  }, [allRangeNotes, viewMode, focusedDate, noteFilter]);

  const quickBackLabel = viewMode === 'day' ? '今天' : viewMode === 'week' ? '本周' : '本月';

  const renderDots = (ymd: string) => {
    const m = dayMarkers.get(ymd);
    if (!m) return null;
    const dots: string[] = [];
    if (m.overdueTodo) dots.push('#ef4444');
    else if (m.pendingTodo) dots.push('#0f172a');
    else if (m.doneTodo) dots.push('#10b981');
    if (m.reminder) dots.push('#f59e0b');
    if (m.note && dots.length < 3) dots.push('#94a3b8');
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
      <div key={t.id} className="px-4 py-2.5 min-h-[48px] flex items-center gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => handleToggleTodo(t.id)}
          className={`w-8 h-8 -ml-1.5 flex items-center justify-center shrink-0 transition active:scale-90 disabled:opacity-40 ${
            isOver ? 'text-[#ef4444]' : 'text-[#94a3b8]'
          }`}
          aria-label="标记完成"
        >
          <Circle className="w-5 h-5" />
        </button>
        <button type="button" onClick={() => setEditingTodo(t)} className="flex-1 min-w-0 text-left py-1">
          <div className="text-[15px] text-[#0f172a] truncate">{t.title}</div>
          {showDateTag && isOver && (
            <div className="text-[11px] text-[#ef4444] tabular-nums">{t.todo_date.slice(5)} 逾期</div>
          )}
        </button>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full bg-[#f8fafc]">
      {/* 顶栏：统一三页紧凑精致高度、字号与等宽日/周/月切换胶囊 */}
      <header className="shrink-0 bg-[#f8fafc]/90 backdrop-blur border-b border-[#f1f5f9] safe-pt z-10">
        <div className="w-full max-w-5xl mx-auto px-4 lg:px-8 py-2.5 lg:py-3 space-y-2.5 lg:space-y-0 lg:flex lg:items-center lg:justify-between lg:gap-4">
          <div className="flex items-center justify-between gap-2 w-full lg:gap-5">
            <h1 className="text-[19px] font-bold text-[#0f172a] tracking-tight leading-none shrink-0">日程</h1>

            {/* 桌面端日/周/月切换胶囊与标题同行 */}
            <div className="hidden lg:grid grid-cols-3 gap-1 bg-[#f1f5f9] p-1 rounded-full w-[196px]">
              {(
                [
                  ['day', '日'],
                  ['week', '周'],
                  ['month', '月'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => switchMode(id)}
                  className={`py-1 text-xs font-semibold rounded-full transition ${
                    viewMode === id ? 'bg-white text-[#0f172a] shadow-xs' : 'text-[#475569] hover:text-[#0f172a]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 ml-auto shrink-0">
              {(!includesToday || focusedDate !== null) && (
                <button
                  type="button"
                  onClick={jumpToCurrent}
                  className="px-2.5 py-1.5 rounded-full bg-[#ffd84d] text-black text-xs font-semibold active:scale-95 transition whitespace-nowrap"
                >
                  {quickBackLabel}
                </button>
              )}
              <div className="flex items-center bg-white border border-[#f1f5f9] rounded-full px-1 py-0.5 shadow-sm">
                <button
                  type="button"
                  onClick={() => stepPeriod(-1)}
                  className="w-7 h-7 rounded-full hover:bg-[#f8fafc] flex items-center justify-center text-[#475569] transition-colors shrink-0"
                  aria-label="上一周期"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                {viewMode === 'day' ? (
                  <DatePillInput
                    value={selectedDate}
                    onChange={setSelectedDate}
                    compact
                    className="w-[116px] justify-center py-1 px-1 text-xs"
                  />
                ) : (
                  <span className="w-[116px] inline-flex items-center justify-center gap-1.5 py-1 px-1 text-xs font-semibold text-[#0f172a] tabular-nums whitespace-nowrap">
                    <Calendar className="w-3.5 h-3.5 text-[#f59e0b] shrink-0" />
                    <span>{viewMode === 'week' ? formatWeekLabel(selectedDate) : formatMonthLabel(selectedDate)}</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => stepPeriod(1)}
                  className="w-7 h-7 rounded-full hover:bg-[#f8fafc] flex items-center justify-center text-[#475569] transition-colors shrink-0"
                  aria-label="下一周期"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* 移动端日/周/月胶囊切换行 */}
          <div className="grid lg:hidden grid-cols-3 gap-1 bg-[#f1f5f9] p-1 rounded-full">
            {(
              [
                ['day', '日'],
                ['week', '周'],
                ['month', '月'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => switchMode(id)}
                className={`py-1.5 text-xs font-semibold rounded-full transition ${
                  viewMode === id ? 'bg-white text-[#0f172a] shadow-xs' : 'text-[#475569]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* 内容区：统一左右边距 max-w-5xl */}
      <div className={`flex-1 overflow-y-auto py-3 lg:py-6 pb-8 transition-opacity ${loading && data ? 'opacity-65' : 'opacity-100'}`}>
        <div className="w-full max-w-5xl mx-auto px-4 lg:px-8 space-y-4 lg:space-y-5">
          {/* 周视图 7 日条 */}
          {viewMode === 'week' && (
            <section className="bg-white border border-[#f1f5f9] rounded-xl p-3 sm:p-4 space-y-2.5">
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
                      className="flex flex-col items-center py-2 rounded-xl hover:bg-[#f8fafc] transition"
                    >
                      <span className="text-[11px] text-[#94a3b8] mb-1.5">{WEEKDAYS_SHORT[idx]}</span>
                      <span
                        className={`w-8 h-8 rounded-full flex items-center justify-center text-sm tabular-nums transition ${
                          isFocused
                            ? 'bg-[#0f172a] text-white font-semibold'
                            : isToday
                              ? 'bg-[#ffd84d] text-black font-bold'
                              : 'text-[#0f172a] font-medium'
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
                <div className="pt-2 border-t border-[#f1f5f9] flex items-center justify-between text-xs px-1">
                  <span className="text-[#475569]">已筛选：{formatDayHeading(focusedDate, today)}</span>
                  <button
                    type="button"
                    onClick={() => setFocusedDate(null)}
                    className="font-semibold text-[#0f172a] hover:underline"
                  >
                    看整周
                  </button>
                </div>
              )}
            </section>
          )}

          {/* 月视图完整月历网格 */}
          {viewMode === 'month' && (
            <section className="bg-white border border-[#f1f5f9] rounded-xl p-3 sm:p-5 space-y-2">
              <div className="grid grid-cols-7 gap-1 text-center pb-1">
                {WEEKDAYS_SHORT.map((wd) => (
                  <div key={wd} className="text-[11px] font-medium text-[#94a3b8] py-1">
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
                      className={`min-h-[44px] sm:min-h-[52px] flex flex-col items-center justify-center rounded-xl transition ${
                        isFocused ? 'bg-[#f8fafc]' : 'hover:bg-[#f8fafc]/80'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-xs sm:text-sm tabular-nums transition ${
                          isFocused
                            ? 'bg-[#0f172a] text-white font-semibold'
                            : isToday
                              ? 'bg-[#ffd84d] text-black font-bold'
                              : cell.inMonth
                                ? 'text-[#0f172a] font-medium'
                                : 'text-[#cbd5e1]'
                        }`}
                      >
                        {cell.day}
                      </span>
                      {renderDots(cell.date)}
                    </button>
                  );
                })}
              </div>
              <div className="pt-2.5 border-t border-[#f1f5f9] flex items-center justify-between gap-2 text-[11px] text-[#64748b] px-1 flex-wrap">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0f172a]" />
                    待办
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#f59e0b]" />
                    提醒
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
                    已清
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#94a3b8]" />
                    记事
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
            <div className="space-y-4">
              {/* 1. 即将到期的提醒（始终置顶，仅在有待触发项时显示） */}
              {upcomingReminders.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex items-center gap-2 px-0.5">
                    <span className="w-6 h-6 rounded-lg bg-[#fff7ed] text-[#ea580c] flex items-center justify-center shrink-0">
                      <Bell className="w-3.5 h-3.5 stroke-[2.2]" />
                    </span>
                    <h2 className="text-sm font-bold text-[#0f172a]">即将到期</h2>
                    <span className="text-xs font-semibold text-[#f59e0b] tabular-nums">{upcomingReminders.length}</span>
                  </div>
                  <div className="bg-white border border-[#f1f5f9] rounded-xl divide-y divide-[#f1f5f9] overflow-hidden">
                    {upcomingReminders.slice(0, 4).map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => setEditingNote(n)}
                        className="w-full text-left px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#f8fafc] active:scale-[0.99] transition min-h-[44px]"
                      >
                        <span className="text-sm font-medium text-[#0f172a] truncate">{n.content}</span>
                        <span className="text-xs font-semibold text-[#475569] tabular-nums shrink-0">
                          {(n.remind_at || n.target_date).replace(/^20\d{2}-/, '')}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* #18 待办 / 任务 / 记事 三项胶囊 Tab 切换，避免页面过长杂乱 */}
              <div className="grid grid-cols-3 gap-1 bg-[#f1f5f9] p-1 rounded-full">
                {(
                  [
                    ['todo', '待办', pendingTodos.length + overdueTodos.filter((od) => viewMode === 'day' || !pendingTodos.some((p) => p.id === od.id)).length],
                    ['task', '任务', activeTaskCards.length],
                    ['note', '记事', allRangeNotes.filter((n) => viewMode === 'day' || !focusedDate || n.target_date === focusedDate).length],
                  ] as const
                ).map(([id, label, count]) => {
                  const active = sectionTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSectionTab(id)}
                      className={`py-1.5 text-xs font-semibold rounded-full transition inline-flex items-center justify-center gap-1 ${
                        active ? 'bg-white text-[#0f172a] shadow-xs' : 'text-[#475569] hover:text-[#0f172a]'
                      }`}
                    >
                      <span>{label}</span>
                      {count > 0 && (
                        <span
                          className={`text-[10px] tabular-nums px-1.5 py-0.2 rounded-full ${
                            active ? 'bg-[#fff8d6] text-[#92400e]' : 'text-[#94a3b8]'
                          }`}
                        >
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* 2. 待办 Tab 内容 */}
              {sectionTab === 'todo' && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between px-0.5">
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-[#ecfdf5] text-[#059669] flex items-center justify-center shrink-0">
                        <ListTodo className="w-3.5 h-3.5 stroke-[2.2]" />
                      </span>
                      <h2 className="text-sm font-bold text-[#0f172a]">
                        待办清单
                        {viewMode !== 'day' && !focusedDate && visibleTodos.length > 0 && (
                          <span className="ml-1.5 text-xs font-medium text-[#94a3b8] tabular-nums">
                            {pendingTodos.length}/{visibleTodos.length}
                          </span>
                        )}
                      </h2>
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
                          const label = actionTargetDate === today ? '今天待办：' : `${actionTargetDate} 待办：`;
                          onPrefillAssistant(label, {
                            selectedDate: actionTargetDate,
                            source: 'schedule',
                            prefillType: 'todo',
                          });
                        }}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-[#475569] hover:bg-[#f1f5f9] hover:text-[#0f172a] transition-colors"
                        aria-label="新增待办"
                        title="新增待办"
                      >
                        <Plus className="w-[18px] h-[18px]" />
                      </button>
                    </div>
                  </div>

                  <div className="bg-white border border-[#f1f5f9] rounded-xl divide-y divide-[#f1f5f9] overflow-hidden">
                    {overdueTodos.length === 0 && visibleTodos.length === 0 ? (
                      <div className="py-7 text-center text-xs text-[#94a3b8]">
                        {viewMode === 'day' || focusedDate ? '当日暂无待办' : viewMode === 'week' ? '本周暂无待办' : '本月暂无待办'}
                      </div>
                    ) : (
                      <>
                        {/* 逾期未完成项（仅在不重复出现在范围内时展示） */}
                        {overdueTodos
                          .filter((od) => viewMode === 'day' || !pendingTodos.some((p) => p.id === od.id))
                          .map((t) => {
                            const busy = togglingIds.has(t.id);
                            return (
                              <div key={`od-${t.id}`} className="px-4 py-2.5 min-h-[48px] flex items-center justify-between gap-3">
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleTodo(t.id)}
                                    className="w-8 h-8 -ml-1.5 flex items-center justify-center text-[#ef4444] shrink-0 disabled:opacity-40"
                                    aria-label="标记完成"
                                  >
                                    <Circle className="w-5 h-5" />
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
                                  <CalendarClock className="w-3.5 h-3.5" />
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
                                      <CheckCircle2 className="w-5 h-5" />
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
                    )}
                  </div>
                </section>
              )}

              {/* 3. 任务 Tab 内容 */}
              {sectionTab === 'task' && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-[#fef3c7] text-[#d97706] flex items-center justify-center shrink-0">
                        <Target className="w-3.5 h-3.5 stroke-[2.2]" />
                      </span>
                      <h2 className="text-sm font-bold text-[#0f172a]">任务</h2>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="flex gap-0.5 bg-[#f1f5f9] p-0.5 rounded-full">
                        <button
                          type="button"
                          onClick={() => setTaskStatusTab('active')}
                          className={`px-2.5 py-0.5 text-[11px] font-medium rounded-full transition ${
                            taskStatusTab === 'active' ? 'bg-white text-[#0f172a] shadow-xs' : 'text-[#475569]'
                          }`}
                        >
                          进行中{activeTaskCards.length > 0 ? ` ${activeTaskCards.length}` : ''}
                        </button>
                        <button
                          type="button"
                          onClick={() => setTaskStatusTab('archived')}
                          className={`px-2.5 py-0.5 text-[11px] font-medium rounded-full transition ${
                            taskStatusTab === 'archived' ? 'bg-white text-[#0f172a] shadow-xs' : 'text-[#475569]'
                          }`}
                        >
                          已归档{archivedTaskCards.length > 0 ? ` ${archivedTaskCards.length}` : ''}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onPrefillAssistant('建个每周 3 次的任务卡：')}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-[#475569] hover:bg-[#f1f5f9] hover:text-[#0f172a] transition-colors"
                        aria-label="新建任务"
                        title="新建任务"
                      >
                        <Plus className="w-[18px] h-[18px]" />
                      </button>
                    </div>
                  </div>

                  {visibleTaskCards.length === 0 ? (
                    <div className="bg-white border border-[#f1f5f9] rounded-xl py-8 text-center text-xs text-[#94a3b8]">
                      {taskStatusTab === 'active' ? '暂无进行中的任务卡' : '暂无已归档的任务卡'}
                    </div>
                  ) : (
                    <div className="bg-white border border-[#f1f5f9] rounded-xl divide-y divide-[#f1f5f9] overflow-hidden">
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
                        const checking = checkingIds.has(c.id);
                        const achieved = c.currentCycleAchieved;
                        return (
                          <article
                            key={c.id}
                            onClick={() => openTaskDetail(c.id)}
                            className="p-4 space-y-2.5 cursor-pointer hover:bg-[#f8fafc]/60 active:scale-[0.995] transition"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 min-w-0">
                                  <h3 className="text-sm font-semibold text-[#0f172a] truncate">{c.name}</h3>
                                  {isArchived && (
                                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${gradeBadgeClass(gradeLabel)}`}>
                                      {gradeLabel}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-[#475569] truncate tabular-nums mt-0.5">
                                  {isArchived
                                    ? `${spanText ? `周期 ${spanText} · ` : ''}${cycleText(c.cycleType, c.targetCount)} · 完成率 ${finalRateVal.toFixed(0)}%`
                                    : achieved
                                      ? `${c.currentCycleDone}/${c.targetCount} · 已达标${spanText ? ` · 周期 ${spanText}` : ''}`
                                      : `${cycleText(c.cycleType, c.targetCount)} · ${c.currentCycleDone}/${c.targetCount}${spanText ? ` · ${spanText}` : ''}`}
                                </p>
                              </div>

                              {isArchived ? (
                                <span className="text-sm font-bold text-[#0f172a] tabular-nums shrink-0">
                                  {finalRateVal.toFixed(0)}%
                                </span>
                              ) : achieved && !isPastDate ? (
                                <span className="h-8 px-3 rounded-full bg-[#ecfdf5] text-[#059669] text-xs font-semibold inline-flex items-center gap-1 shrink-0">
                                  <Check className="w-3.5 h-3.5 stroke-[2.4]" />
                                  已达标
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={checking}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleQuickCheckin(c.id, c.name);
                                  }}
                                  aria-label={isPastDate ? '补打卡' : '完成一次打卡'}
                                  className="h-8 px-3 rounded-full bg-[#ffd84d] hover:bg-[#facc15] text-black text-xs font-semibold inline-flex items-center gap-1 shrink-0 shadow-xs transition active:scale-95 disabled:opacity-40"
                                >
                                  <Check className="w-3.5 h-3.5 stroke-[2.6]" />
                                  <span>{isPastDate ? '补打卡' : '打卡'}</span>
                                </button>
                              )}
                            </div>

                            {/* #13 统一全部任务卡底部进度条样式 */}
                            <div className="w-full h-1.5 bg-[#f1f5f9] rounded-full overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all"
                                style={{
                                  width: `${ratio}%`,
                                  backgroundColor: isArchived ? gradeBarColor(gradeLabel) : achieved ? '#10b981' : '#ffd84d',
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

              {/* 4. 记事 Tab 内容 */}
              {sectionTab === 'note' && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-[#eff6ff] text-[#2563eb] flex items-center justify-center shrink-0">
                        <NotebookPen className="w-3.5 h-3.5 stroke-[2.2]" />
                      </span>
                      <h2 className="text-sm font-bold text-[#0f172a]">记事</h2>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="flex gap-0.5 bg-[#f1f5f9] p-0.5 rounded-full">
                        {(
                          [
                            ['all', '记事'],
                            ['reminder', '全部提醒'],
                          ] as const
                        ).map(([k, label]) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setNoteFilter(k)}
                            className={`px-2.5 py-0.5 text-[11px] font-medium rounded-full transition ${
                              noteFilter === k ? 'bg-white text-[#0f172a] shadow-xs' : 'text-[#475569]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onPrefillAssistant(
                            actionTargetDate === today ? '记一下：' : `${actionTargetDate} 记一下：`,
                          )
                        }
                        className="w-7 h-7 rounded-full flex items-center justify-center text-[#475569] hover:bg-[#f1f5f9] hover:text-[#0f172a] transition-colors"
                        aria-label="新增记事"
                        title="新增记事"
                      >
                        <Plus className="w-[18px] h-[18px]" />
                      </button>
                    </div>
                  </div>

                  {filteredNotes.length === 0 ? (
                    <div className="bg-white border border-[#f1f5f9] rounded-xl py-7 text-center text-xs text-[#94a3b8]">
                      {viewMode === 'day' || focusedDate ? '暂无记事' : viewMode === 'week' ? '本周暂无记事' : '本月暂无记事'}
                    </div>
                  ) : (
                    <div className="bg-white border border-[#f1f5f9] rounded-xl divide-y divide-[#f1f5f9] overflow-hidden">
                      {filteredNotes.map((n) => {
                        const isRem = n.note_type === 'reminder';
                        return (
                          <article
                            key={n.id}
                            onClick={() => setEditingNote(n)}
                            className="p-5 flex items-start gap-3 cursor-pointer hover:bg-[#f8fafc]/60 active:scale-[0.995] transition"
                          >
                            <div className="flex-1 min-w-0 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs text-[#475569] tabular-nums inline-flex items-center gap-1.5">
                                  {isRem && <Bell className="w-3.5 h-3.5 text-[#f59e0b]" />}
                                  {(n.remind_at || n.target_date).replace(/^20\d{2}-/, '')}
                                  {isRem && n.reminder_status === 'done' ? ' · 已提醒' : ''}
                                </span>
                              </div>
                              <p className="text-sm text-[#0f172a] leading-relaxed text-pretty">{n.content}</p>
                              {n.tags && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  {n.tags
                                    .split(',')
                                    .filter(Boolean)
                                    .slice(0, 3)
                                    .map((t) => (
                                      <span key={t} className="text-[11px] text-[#475569] bg-[#f1f5f9] rounded-full px-2 py-0.5">
                                        #{t}
                                      </span>
                                    ))}
                                </div>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 轻编辑抽屉 */}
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
        onSaved={() => onDataMutated()}
        onDeleted={(entity, id, label) => {
          setDetailTaskId(null);
          onDeleted(entity, id, label);
        }}
        onToast={onToast}
      />

      {/* #22 任务卡详情：移动端全屏线性推入子页，桌面端居中卡片 */}
      {detailTaskId !== null && (
        <div
          onClick={() => setDetailTaskId(null)}
          className="fixed inset-0 z-50 bg-[#f8fafc] lg:bg-[#0f172a]/35 lg:backdrop-blur-[1px] flex lg:items-center lg:justify-center lg:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="subpage-slide-in w-full h-full lg:h-auto lg:max-w-lg lg:max-h-[84vh] bg-[#f8fafc] lg:bg-white lg:rounded-2xl flex flex-col lg:border lg:border-[#e2e8f0] lg:shadow-xl overflow-hidden"
          >
            <header className="shrink-0 bg-white border-b border-[#f1f5f9] px-3 py-2.5 safe-pt flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setDetailTaskId(null)}
                className="w-9 h-9 rounded-full hover:bg-[#f1f5f9] flex items-center justify-center text-[#0f172a] shrink-0"
                aria-label="返回"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <div className="flex-1 text-center text-[16px] font-bold text-[#0f172a] truncate">
                {taskDetail?.card.name || '任务详情'}
              </div>
              {taskDetail ? (
                <button
                  type="button"
                  onClick={() => setEditingTaskCard(taskDetail.card)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#ffd84d] text-black text-xs font-semibold shrink-0"
                >
                  <Pencil className="w-3 h-3" />
                  编辑
                </button>
              ) : (
                <div className="w-9 shrink-0" />
              )}
            </header>

            <div className="flex-1 overflow-y-auto px-4 lg:px-6 py-4 safe-pb">

            {taskDetail && (
              <>
                {(taskDetail.card.description || taskDetail.card.start_date || taskDetail.card.end_date) && (
                  <p className="text-xs text-[#475569] mb-3 space-x-2">
                    {(taskDetail.card.start_date || taskDetail.card.end_date) && (
                      <span className="tabular-nums">
                        任务周期：{formatTaskSpan(taskDetail.card.start_date, taskDetail.card.end_date)}
                      </span>
                    )}
                    {taskDetail.card.description && <span>{taskDetail.card.description}</span>}
                  </p>
                )}
                <div className="grid grid-cols-3 gap-2.5 mb-4">
                  <div className="rounded-xl bg-[#f8fafc] border border-[#f1f5f9] p-3 text-center">
                    <div className="text-xs text-[#475569]">当期</div>
                    <div className="text-base font-bold text-[#0f172a] mt-0.5 tabular-nums">
                      {taskDetail.stat?.currentCycleDone || 0}/{taskDetail.card.target_count}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#f8fafc] border border-[#f1f5f9] p-3 text-center">
                    <div className="text-xs text-[#475569]">完成率</div>
                    <div className="text-base font-bold text-[#f59e0b] mt-0.5 tabular-nums">
                      {(taskDetail.stat?.completionRate || 0).toFixed(1)}%
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#f8fafc] border border-[#f1f5f9] p-3 text-center">
                    <div className="text-xs text-[#475569]">累计</div>
                    <div className="text-base font-bold text-[#10b981] mt-0.5 tabular-nums">
                      {taskDetail.stat?.totalCheckins || 0}
                    </div>
                  </div>
                </div>

                {taskDetail.card.status === 'active' && (
                  <div className="rounded-xl bg-[#f8fafc] border border-[#f1f5f9] p-3.5 mb-4 space-y-2.5">
                    <div className="text-xs font-semibold text-[#475569]">手动打卡 / 补卡</div>
                    <div className="flex items-center gap-2">
                      <DatePillInput
                        value={manualCheckinDate}
                        onChange={setManualCheckinDate}
                        compact
                        className="px-3 py-2 rounded-full border border-[#e2e8f0] bg-white text-xs shrink-0"
                      />
                      <input
                        type="text"
                        value={manualCheckinNote}
                        onChange={(e) => setManualCheckinNote(e.target.value)}
                        placeholder="备注（可选）"
                        className="flex-1 min-w-0 px-3 py-1.5 rounded-full border border-[#e2e8f0] bg-white text-sm text-[#0f172a] focus:outline-none focus:border-[#0f172a]"
                      />
                      <button
                        type="button"
                        disabled={submittingCheckin}
                        onClick={handleManualCheckin}
                        className="px-3.5 py-2 rounded-full bg-[#ffd84d] text-black text-xs font-semibold shrink-0 active:scale-95 transition disabled:opacity-50"
                      >
                        {submittingCheckin ? '提交中' : manualCheckinDate < today ? '补这一天' : '打卡'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="text-xs font-semibold text-[#475569] mb-2">打卡记录（{taskDetail.checkins.length}）</div>
                {taskDetail.checkins.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[#94a3b8]">暂无打卡记录</div>
                ) : (
                  <div className="space-y-2">
                    {taskDetail.checkins.map((ck) => (
                      <div
                        key={ck.id}
                        className="flex items-center justify-between gap-2 text-xs bg-[#f8fafc] border border-[#f1f5f9] rounded-xl px-3.5 py-2.5"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-semibold text-[#0f172a] tabular-nums shrink-0">{ck.checkin_date}</span>
                          <span className="text-[#475569] truncate">{ck.note || '已打卡'}</span>
                        </div>
                        <button
                          type="button"
                          disabled={deletingCheckinId === ck.id}
                          onClick={() => handleUndoCheckin(ck.id)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#dc2626] bg-[#fef2f2] px-2.5 py-0.5 rounded-full shrink-0 disabled:opacity-40"
                        >
                          <Undo2 className="w-3 h-3" />
                          撤销
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
