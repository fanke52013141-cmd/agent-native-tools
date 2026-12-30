import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  FileText,
  Flame,
  Pencil,
  Plus,
  StickyNote,
  Undo2,
  X,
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
  onDataMutated: () => void;
  onDeleted: (entity: 'bill' | 'todo' | 'note' | 'task', id: number, label: string) => void;
  onPrefillAssistant: (starterText: string, context?: ChatContextHint) => void;
  onToast: (msg: string) => void;
  registerBackHandler: (fn: () => boolean) => () => void;
}

type NoteFilter = 'all' | 'reminder' | 'note';

function cycleText(cycleType: string, target: number): string {
  const unit = cycleType === 'daily' ? '每日习惯' : cycleType === 'weekly' ? '每周目标' : '每月目标';
  return `${unit} · 目标 ${target} 次`;
}

function shiftDate(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

/** 严格对齐 Stitch 优化版日程页：去掉顶部子 Tab 与冗余角标，统一单页顺滑排布「待办 / 习惯打卡 / 记事与提醒」 */
export function SchedulePage({
  api,
  refreshKey,
  onDataMutated,
  onDeleted,
  onPrefillAssistant,
  onToast,
  registerBackHandler,
}: Props) {
  const today = buildClientTime().date;
  const [selectedDate, setSelectedDate] = useState(today);
  const [noteFilter, setNoteFilter] = useState<NoteFilter>('all');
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

  const load = async (dateVal = selectedDate) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const res = await api.getScheduleView(dateVal);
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

  useEffect(() => {
    load(selectedDate);
  }, [selectedDate, refreshKey]);

  useEffect(() => {
    if (detailTaskId !== null) {
      api
        .getTaskCardDetail(detailTaskId)
        .then((d) => setTaskDetail(d))
        .catch(() => setDetailTaskId(null));
    }
  }, [refreshKey]);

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

  const handleQuickCheckin = async (cardId: number, cardName: string) => {
    // T06/U05: 每次真实点击生成独立 actionId，重发同一次不重复，快速连续点击不丢失！
    // 若查看的是历史日期（如昨天），显式补打卡到 selectedDate！
    const targetDate = selectedDate < today ? selectedDate : undefined;
    const actionId = `ck_${cardId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setCheckingIds((prev) => new Set(prev).add(cardId));
    try {
      const res = await api.checkinTaskCard(cardId, targetDate, '', actionId);
      const label = targetDate ? `${cardName} 已补打卡（${res.done}/${res.target}）` : res.achieved ? `${cardName} 已达标（${res.done}/${res.target}）` : `${cardName} +1（${res.done}/${res.target}）`;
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

  const showOverdue = Boolean(data && data.overdueTodos.length > 0 && selectedDate === data.today);
  const overdueTodos = showOverdue && data ? data.overdueTodos : [];
  const todayTodos = data?.todos || [];
  const pendingTodayTodos = todayTodos.filter((t) => t.status !== 'completed');
  const completedTodayTodos = todayTodos.filter((t) => t.status === 'completed');
  const taskCards = data?.taskCards || [];
  const allNotes = data?.notes || [];
  const upcomingReminders = allNotes.filter((n) => n.note_type === 'reminder' && n.reminder_status === 'pending');
  const pureNotes = allNotes.filter((n) => n.note_type === 'note');
  const filteredNotes =
    noteFilter === 'all'
      ? pureNotes
      : noteFilter === 'reminder'
        ? allNotes.filter((n) => n.note_type === 'reminder')
        : pureNotes;
  const isPastDate = selectedDate < today;

  return (
    <div className="flex flex-col h-full bg-[#f8fafc]">
      {/* Stitch 优化版极简顶栏：无子 Tab、无数字角标，右侧悬浮圆形日期切换胶囊 */}
      <header className="shrink-0 bg-[#f8fafc] border-b border-transparent lg:border-[#f1f5f9] safe-pt">
        <div className="w-full max-w-6xl mx-auto px-6 lg:px-8 py-4 flex items-center justify-between gap-4">
          <h1 className="text-[24px] font-bold text-[#0f172a] tracking-tight leading-none">日程</h1>

          <div className="flex items-center gap-2">
            {selectedDate !== today && (
              <button
                type="button"
                onClick={() => setSelectedDate(today)}
                className="px-2.5 py-1.5 rounded-full bg-[#ffd84d] text-black text-xs font-semibold active:scale-95 transition"
              >
                今天
              </button>
            )}
            <div className="flex items-center gap-1 bg-white border border-[#f1f5f9] rounded-full px-2 py-1 shadow-sm">
              <button
                type="button"
                onClick={() => setSelectedDate((d) => shiftDate(d, -1))}
                className="w-7 h-7 rounded-full hover:bg-[#f8fafc] flex items-center justify-center text-[#475569] transition-colors"
                aria-label="前一天"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <DatePillInput value={selectedDate} onChange={setSelectedDate} compact className="px-1 text-sm" />
              <button
                type="button"
                onClick={() => setSelectedDate((d) => shiftDate(d, 1))}
                className="w-7 h-7 rounded-full hover:bg-[#f8fafc] flex items-center justify-center text-[#475569] transition-colors"
                aria-label="后一天"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* 移动端单列按紧迫度排布；桌面端（>=1024px）双栏工作台（左：即将到期+待办；右：周期任务+记事） */}
      <div className={`flex-1 overflow-y-auto py-2 lg:py-6 pb-8 transition-opacity ${loading && data ? 'opacity-65' : 'opacity-100'}`}>
        <div className="w-full max-w-6xl mx-auto px-6 lg:px-8 space-y-6">
          {isPastDate && (
            <div className="rounded-xl bg-[#fff8dc] border border-[#f5e19a] px-3.5 py-2 text-xs text-[#645f3f] flex items-center justify-between">
              <span>正在查看 {selectedDate}，打卡将补记到这一天</span>
              <button type="button" onClick={() => setSelectedDate(today)} className="font-semibold text-[#0f172a] underline">
                回今天
              </button>
            </div>
          )}
          {loading && !data ? (
            <div className="py-16 text-center text-xs text-[#94a3b8]">加载中…</div>
          ) : (
            <div className="space-y-6 lg:grid lg:grid-cols-12 lg:gap-6 lg:space-y-0 lg:items-start">
              <div className="space-y-6 lg:col-span-6">
            {/* 1. 即将到期的提醒（仅在存在待办提醒时出现，抢占首屏优先级！） */}
            {upcomingReminders.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Bell className="w-4.5 h-4.5 text-[#f59e0b]" />
                    <h2 className="text-base font-bold text-[#0f172a]">即将到期</h2>
                    <span className="text-xs font-medium text-[#f59e0b] tabular-nums">{upcomingReminders.length}</span>
                  </div>
                </div>
                <div className="space-y-2.5">
                  {upcomingReminders.slice(0, 4).map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => setEditingNote(n)}
                      className="w-full text-left bg-white border border-[#fef3c7] rounded-xl px-4 py-3 shadow-xs flex items-center justify-between gap-3 active:scale-[0.99] transition min-h-[48px]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Bell className="w-4 h-4 text-[#f59e0b] shrink-0" />
                        <span className="text-sm font-medium text-[#0f172a] truncate">{n.content}</span>
                      </div>
                      <span className="text-xs font-semibold text-[#f59e0b] tabular-nums shrink-0">
                        {(n.remind_at || n.target_date).replace(/^20\d{2}-/, '')}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* 2. 已逾期与当日待办（已完成默认折叠） */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4.5 h-4.5 text-[#f59e0b]" />
                  <h2 className="text-base font-bold text-[#0f172a]">待办</h2>
                </div>
                <div className="flex items-center gap-2">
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
                      const label = selectedDate === today ? '今天待办：' : `${selectedDate} 待办：`;
                      onPrefillAssistant(label, {
                        selectedDate,
                        source: 'schedule',
                        prefillType: 'todo',
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-[#f1f5f9] hover:bg-[#f1f5f9] text-xs font-medium text-[#475569] shadow-xs transition-colors"
                    aria-label="新增待办"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    添加
                  </button>
                </div>
              </div>

              <div className="bg-white border border-[#f1f5f9] rounded-xl shadow-sm divide-y divide-[#f1f5f9]">
                {overdueTodos.length === 0 && todayTodos.length === 0 ? (
                  <div className="py-7 text-center text-xs text-[#94a3b8]">当日暂无待办</div>
                ) : (
                  <>
                    {/* 逾期未完成项 */}
                    {overdueTodos.map((t) => {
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
                            <button
                              type="button"
                              onClick={() => setEditingTodo(t)}
                              className="text-left min-w-0 flex-1"
                            >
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

                    {/* 当日未完成待办（整行点击编辑，去掉重复铅笔图标） */}
                    {pendingTodayTodos.map((t) => {
                      const busy = togglingIds.has(t.id);
                      return (
                        <div key={t.id} className="px-4 py-2.5 min-h-[48px] flex items-center gap-3">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleToggleTodo(t.id)}
                            className="w-8 h-8 -ml-1.5 flex items-center justify-center shrink-0 text-[#94a3b8] transition active:scale-90 disabled:opacity-40"
                            aria-label="标记完成"
                          >
                            <Circle className="w-5 h-5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTodo(t)}
                            className="flex-1 text-left text-[15px] text-[#0f172a] truncate py-1"
                          >
                            {t.title}
                          </button>
                        </div>
                      );
                    })}

                    {/* 已完成待办：默认折叠，点击展开 */}
                    {completedTodayTodos.length > 0 && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setShowCompletedTodos((v) => !v)}
                          className="w-full px-4 py-2.5 text-left text-xs font-medium text-[#64748b] flex items-center justify-between hover:bg-[#f8fafc] transition"
                        >
                          <span>已完成（{completedTodayTodos.length}）</span>
                          <span>{showCompletedTodos ? '收起' : '展开'}</span>
                        </button>
                        {showCompletedTodos && (
                          <div className="divide-y divide-[#f1f5f9] border-t border-[#f1f5f9]">
                            {completedTodayTodos.map((t) => (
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
                                  className="flex-1 text-left text-sm text-[#94a3b8] line-through truncate"
                                >
                                  {t.title}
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

              </div>
              <div className="space-y-6 lg:col-span-6">
            {/* 3. 周期任务分区（0% 真正为空、≤10 次分段进度条、+1/补打卡按钮、达标防误触） */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Flame className="w-4.5 h-4.5 text-[#f59e0b]" />
                  <h2 className="text-base font-bold text-[#0f172a]">周期任务</h2>
                </div>
                <button
                  type="button"
                  onClick={() => onPrefillAssistant('建个每周 3 次的任务卡：')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-[#f1f5f9] hover:bg-[#f1f5f9] text-xs font-medium text-[#475569] shadow-xs transition-colors"
                  aria-label="新建任务"
                >
                  <Plus className="w-3.5 h-3.5" />
                  新建
                </button>
              </div>

              {taskCards.length === 0 ? (
                <div className="bg-white border border-[#f1f5f9] rounded-xl py-8 text-center text-xs text-[#94a3b8] shadow-sm">
                  暂无任务卡
                </div>
              ) : (
                <div className="space-y-3">
                  {taskCards.map((c) => {
                    const ratio = c.currentCycleDone <= 0 ? 0 : Math.min(100, Math.round((c.currentCycleDone / Math.max(1, c.targetCount)) * 100));
                    const checking = checkingIds.has(c.id);
                    const achieved = c.currentCycleAchieved;
                    const useSegmented = c.targetCount <= 10;
                    return (
                      <article
                        key={c.id}
                        onClick={() => openTaskDetail(c.id)}
                        className={`bg-white border border-[#f1f5f9] rounded-xl p-4 shadow-sm space-y-3 cursor-pointer active:scale-[0.99] transition ${
                          c.status === 'archived' ? 'opacity-60' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className={`w-10 h-10 rounded-full bg-[#f8fafc] flex items-center justify-center shrink-0 ${
                                achieved ? 'text-[#10b981]' : 'text-[#f59e0b]'
                              }`}
                            >
                              <Flame className="w-5 h-5" />
                            </span>
                            <div className="min-w-0">
                              <h3 className="text-[15px] font-semibold text-[#0f172a] truncate">{c.name}</h3>
                              <p className="text-xs text-[#64748b] truncate tabular-nums">
                                {c.status === 'archived'
                                  ? '已归档'
                                  : achieved
                                    ? c.currentCycleDone > c.targetCount
                                      ? `${c.currentCycleDone}/${c.targetCount} · 已达标`
                                      : `${c.currentCycleDone}/${c.targetCount} · 已达标`
                                    : `${cycleText(c.cycleType, c.targetCount)} · ${c.currentCycleDone}/${c.targetCount}`}
                              </p>
                            </div>
                          </div>

                          {c.status === 'active' &&
                            (achieved && !isPastDate ? (
                              <span className="px-3 py-1.5 rounded-full bg-[#ecfdf5] text-[#059669] text-xs font-semibold inline-flex items-center gap-1 shrink-0">
                                <Check className="w-3.5 h-3.5" />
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
                                aria-label={isPastDate ? '补打卡' : '打卡 +1'}
                                className="min-w-[48px] h-9 px-3 rounded-full bg-[#ffd84d] hover:bg-[#d9b841] text-black text-xs font-bold shrink-0 transition active:scale-90 disabled:opacity-40 tabular-nums"
                              >
                                {isPastDate ? '补打卡' : '+1'}
                              </button>
                            ))}
                        </div>

                        {useSegmented ? (
                          <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${c.targetCount}, minmax(0, 1fr))` }}>
                            {Array.from({ length: c.targetCount }).map((_, idx) => (
                              <div
                                key={idx}
                                className={`h-1.5 rounded-full transition-colors ${
                                  idx < c.currentCycleDone ? (achieved ? 'bg-[#10b981]' : 'bg-[#ffd84d]') : 'bg-[#f1f5f9]'
                                }`}
                              />
                            ))}
                          </div>
                        ) : (
                          <div className="w-full h-1.5 bg-[#f1f5f9] rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${achieved ? 'bg-[#10b981]' : 'bg-[#ffd84d]'}`}
                              style={{ width: `${ratio}%` }}
                            />
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 4. 普通记事分区 */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <StickyNote className="w-4.5 h-4.5 text-[#475569]" />
                  <h2 className="text-base font-bold text-[#0f172a]">记事</h2>
                </div>
                <div className="flex items-center gap-2">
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
                    onClick={() => onPrefillAssistant('记一下：')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-[#f1f5f9] hover:bg-[#f1f5f9] text-xs font-medium text-[#475569] shadow-xs transition-colors"
                    aria-label="新增记事"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    记事
                  </button>
                </div>
              </div>

              {filteredNotes.length === 0 ? (
                <div className="bg-white border border-[#f1f5f9] rounded-xl py-7 text-center text-xs text-[#94a3b8] shadow-sm">
                  暂无记事
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredNotes.map((n) => {
                    const isRem = n.note_type === 'reminder';
                    return (
                      <article
                        key={n.id}
                        onClick={() => setEditingNote(n)}
                        className="bg-white border border-[#f1f5f9] rounded-xl p-4 shadow-sm flex items-start gap-3 cursor-pointer active:scale-[0.99] transition"
                      >
                        <span
                          className={`w-9 h-9 rounded-full bg-[#f8fafc] flex items-center justify-center shrink-0 ${
                            isRem
                              ? n.reminder_status === 'done'
                                ? 'text-[#10b981]'
                                : 'text-[#f59e0b]'
                              : 'text-[#475569]'
                          }`}
                        >
                          {isRem ? <Bell className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                        </span>
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs text-[#64748b] tabular-nums">
                              {(n.remind_at || n.target_date).replace(/^20\d{2}-/, '')}
                              {isRem && n.reminder_status === 'done' ? ' · 已提醒' : ''}
                            </span>
                          </div>
                          <p className="text-[15px] text-[#0f172a] leading-relaxed text-pretty">{n.content}</p>
                          {n.tags && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {n.tags
                                .split(',')
                                .filter(Boolean)
                                .slice(0, 3)
                                .map((t) => (
                                  <span key={t} className="text-[10px] text-[#64748b] bg-[#f8fafc] border border-[#f1f5f9] rounded-full px-2 py-0.5">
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
              </div>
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

      {/* 任务卡详情、手动补卡与撤销打卡抽屉 */}
      {detailTaskId !== null && (
        <div
          onClick={() => setDetailTaskId(null)}
          className="fixed inset-0 z-50 bg-[#0f172a]/35 backdrop-blur-[1px] flex items-end lg:items-center justify-center lg:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md lg:max-w-lg bg-white rounded-t-3xl lg:rounded-2xl px-6 pt-4 lg:pt-5 pb-6 max-h-[82vh] overflow-y-auto safe-pb border-t lg:border border-[#e2e8f0] shadow-xl"
          >
            <div className="lg:hidden w-10 h-1 rounded-full bg-[#e2e8f0] mx-auto -mt-1 mb-3" />
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="text-lg font-bold text-[#0f172a] truncate">{taskDetail?.card.name || '加载中…'}</div>
              <div className="flex items-center gap-2 shrink-0">
                {taskDetail && (
                  <button
                    type="button"
                    onClick={() => setEditingTaskCard(taskDetail.card)}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#ffd84d] text-black text-xs font-semibold"
                  >
                    <Pencil className="w-3 h-3" />
                    编辑
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailTaskId(null)}
                  className="w-8 h-8 rounded-full bg-[#f8fafc] flex items-center justify-center text-[#475569]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {taskDetail && (
              <>
                {taskDetail.card.description && <p className="text-xs text-[#475569] mb-4">{taskDetail.card.description}</p>}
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
      )}
    </div>
  );
}
