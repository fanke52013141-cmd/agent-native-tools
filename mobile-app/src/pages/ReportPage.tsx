import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CategoryBadge } from '../components/CategoryIcon';
import { getCategoryColor, WeeklyBarChart } from '../components/Charts';
import {
  ClayArrowLeft,
  ClayCheck,
  ClayChevronDown,
  ClayChevronLeft,
  ClayChevronRight,
  ClayCircle,
  ClayX,
} from '../components/ClayGlyph';
import { ClayBottomNav, NavDestination } from '../components/ClayNavBar';
import { EmptyState } from '../components/EmptyState';
import { ProgressiveBlurEdge } from '../components/ProgressiveBlurEdge';
import {
  BillEditDrawer,
  EditableBill,
  EditableNote,
  EditableTaskCard,
  EditableTodo,
  NoteEditDrawer,
  TaskCardEditDrawer,
  TodoEditDrawer,
} from '../components/EditDrawers';
import { ClayIcon, DatePillInput } from '../components/Pickers';
import { ApiClient, buildClientTime, TimeQuery } from '../lib/api';
import { readCache, writeCache } from '../lib/cache';
import { downloadDirectReportExcel } from '../lib/download';

interface Props {
  api: ApiClient;
  username?: string;
  refreshKey: number;
  isActive?: boolean;
  hasReminderDot?: boolean;
  hasUpdateDot?: boolean;
  onNavigate?: (dest: NavDestination) => void;
  onUnauthorized: () => void;
  onDataMutated: () => void;
  onDeleted: (entity: 'bill' | 'todo' | 'note' | 'task', id: number, label: string) => void;
  onToast: (msg: string) => void;
  registerBackHandler: (fn: () => boolean) => () => void;
}

type BoardTab = 'bill' | 'task' | 'todo' | 'note';
type TimeMode = 'month' | 'year' | 'custom';
type BillViewMode = 'ranking' | 'timeline';

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** 严格对齐 Stitch 优化版看板页：极简单行顶栏（日期胶囊 + 导出图标 + AI 图标）+ 鹅黄英雄主卡 + 极简环形图与分类排行 */
export function ReportPage({
  api,
  username = '',
  refreshKey,
  isActive = true,
  hasReminderDot = false,
  hasUpdateDot = false,
  onNavigate,
  onUnauthorized,
  onDataMutated,
  onDeleted,
  onToast,
  registerBackHandler,
}: Props) {
  const today = buildClientTime().date;
  const [tab, setTab] = useState<BoardTab>('bill');
  const [timeMode, setTimeMode] = useState<TimeMode>('month');
  const [timeMenuOpen, setTimeMenuOpen] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState(today.slice(0, 7));
  const [selectedYear, setSelectedYear] = useState(Number(today.slice(0, 4)));
  const [customStart, setCustomStart] = useState(`${today.slice(0, 7)}-01`);
  const [customEnd, setCustomEnd] = useState(today);

  const [flowType, setFlowType] = useState<'expense' | 'income'>('expense');
  const [billViewMode, setBillViewMode] = useState<BillViewMode>('ranking');
  const [showPendingList, setShowPendingList] = useState(false);
  const [noteSearch, setNoteSearch] = useState('');
  const [drillMajor, setDrillMajor] = useState<string | null>(null);
  const [drillMinor, setDrillMinor] = useState<string | null>(null);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);

  const [billStats, setBillStats] = useState<Awaited<ReturnType<ApiClient['getBillStats']>> | null>(null);
  const [billSnap, setBillSnap] = useState<Awaited<ReturnType<ApiClient['queryAnalytics']>> | null>(null);
  const [taskStats, setTaskStats] = useState<Awaited<ReturnType<ApiClient['getTaskStats']>> | null>(null);
  const [todoStats, setTodoStats] = useState<Awaited<ReturnType<ApiClient['getTodoStats']>> | null>(null);
  const [noteStats, setNoteStats] = useState<Awaited<ReturnType<ApiClient['getNoteStats']>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [togglingTodoIds, setTogglingTodoIds] = useState<Set<number>>(new Set());

  const [editingBill, setEditingBill] = useState<EditableBill | null>(null);
  const [editingTodo, setEditingTodo] = useState<EditableTodo | null>(null);
  const [editingNote, setEditingNote] = useState<EditableNote | null>(null);
  const [editingTaskCard, setEditingTaskCard] = useState<EditableTaskCard | null>(null);

  const reqSeqRef = useRef(0);
  const prevFilterKeyRef = useRef('');

  const overlayRef = useRef({
    timeMenuOpen,
    exportMenuOpen,
    editingBill,
    editingTodo,
    editingNote,
    editingTaskCard,
    drillMajor,
  });
  overlayRef.current = {
    timeMenuOpen,
    exportMenuOpen,
    editingBill,
    editingTodo,
    editingNote,
    editingTaskCard,
    drillMajor,
  };

  useEffect(() => {
    return registerBackHandler(() => {
      const s = overlayRef.current;
      if (s.timeMenuOpen) {
        setTimeMenuOpen(false);
        return true;
      }
      if (s.exportMenuOpen) {
        setExportMenuOpen(false);
        return true;
      }
      if (s.editingBill) {
        setEditingBill(null);
        return true;
      }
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
      if (s.drillMajor) {
        setDrillMajor(null);
        setDrillMinor(null);
        return true;
      }
      return false;
    });
  }, [registerBackHandler]);

  const timeQuery: TimeQuery = useMemo(() => {
    if (timeMode === 'month') return { period: selectedMonth };
    if (timeMode === 'year') return { period: String(selectedYear) };
    return { period: 'custom', start: customStart, end: customEnd };
  }, [timeMode, selectedMonth, selectedYear, customStart, customEnd]);

  const timeDisplayLabel = useMemo(() => {
    if (timeMode === 'month') {
      const [y, m] = selectedMonth.split('-');
      return `${y}年${Number(m)}月`;
    }
    if (timeMode === 'year') return `${selectedYear}年`;
    return `${customStart.slice(5)}~${customEnd.slice(5)}`;
  }, [timeMode, selectedMonth, selectedYear, customStart, customEnd]);

  const tabFetchMetaRef = useRef<Record<string, { refreshKey: number; ts: number }>>({});

  const loadActiveTab = async (targetTab: BoardTab = tab) => {
    const scopeKey = `${targetTab}|${timeQuery.period}|${timeQuery.start || ''}|${timeQuery.end || ''}|${targetTab === 'bill' ? flowType : ''}`;
    const cacheKey = `report:${scopeKey}`;

    // 先从本地缓存 0ms 瞬时展示
    let hasCached = false;
    if (targetTab === 'bill') {
      const c = readCache<{
        stats: Awaited<ReturnType<ApiClient['getBillStats']>>;
        snap: Awaited<ReturnType<ApiClient['queryAnalytics']>> | null;
      }>(username, cacheKey);
      if (c?.stats) {
        setBillStats(c.stats);
        setBillSnap(c.snap);
        hasCached = true;
      }
    } else if (targetTab === 'task') {
      const c = readCache<Awaited<ReturnType<ApiClient['getTaskStats']>>>(username, cacheKey);
      if (c) {
        setTaskStats(c);
        hasCached = true;
      }
    } else if (targetTab === 'todo') {
      const c = readCache<Awaited<ReturnType<ApiClient['getTodoStats']>>>(username, cacheKey);
      if (c) {
        setTodoStats(c);
        hasCached = true;
      }
    } else if (targetTab === 'note') {
      const c = readCache<Awaited<ReturnType<ApiClient['getNoteStats']>>>(username, cacheKey);
      if (c) {
        setNoteStats(c);
        hasCached = true;
      }
    }

    // 30 秒内且无数据变更时直接复用，告别重复请求卡顿
    const meta = tabFetchMetaRef.current[scopeKey];
    if (hasCached && meta && meta.refreshKey === refreshKey && Date.now() - meta.ts < 30_000) {
      setLoading(false);
      return;
    }

    const seq = ++reqSeqRef.current;
    if (!hasCached) setLoading(true);
    try {
      if (targetTab === 'bill') {
        const [b, snap] = await Promise.all([
          api.getBillStats(timeQuery, flowType),
          api
            .queryAnalytics({
              domain: 'bill',
              period: timeMode === 'custom' ? 'custom' : timeMode === 'year' ? String(selectedYear) : selectedMonth,
              startDate: timeMode === 'custom' ? customStart : undefined,
              endDate: timeMode === 'custom' ? customEnd : undefined,
              flowType,
            })
            .catch(() => null),
        ]);
        if (seq === reqSeqRef.current) {
          setBillStats(b);
          setBillSnap(snap);
          writeCache(username, cacheKey, { stats: b, snap });
          tabFetchMetaRef.current[scopeKey] = { refreshKey, ts: Date.now() };
        }
      } else if (targetTab === 'task') {
        const t = await api.getTaskStats(timeQuery);
        if (seq === reqSeqRef.current) {
          setTaskStats(t);
          writeCache(username, cacheKey, t);
          tabFetchMetaRef.current[scopeKey] = { refreshKey, ts: Date.now() };
        }
      } else if (targetTab === 'todo') {
        const td = await api.getTodoStats(timeQuery);
        if (seq === reqSeqRef.current) {
          setTodoStats(td);
          writeCache(username, cacheKey, td);
          tabFetchMetaRef.current[scopeKey] = { refreshKey, ts: Date.now() };
        }
      } else if (targetTab === 'note') {
        const n = await api.getNoteStats(timeQuery);
        if (seq === reqSeqRef.current) {
          setNoteStats(n);
          writeCache(username, cacheKey, n);
          tabFetchMetaRef.current[scopeKey] = { refreshKey, ts: Date.now() };
        }
      }
    } catch (err) {
      if (seq === reqSeqRef.current && !hasCached) {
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
    if (!isActive && !hasLoadedOnceRef.current) return;
    const filterKey = `${timeQuery.period}|${timeQuery.start || ''}|${timeQuery.end || ''}|${flowType}`;
    if (prevFilterKeyRef.current !== filterKey) {
      prevFilterKeyRef.current = filterKey;
      setDrillMajor(null);
      setDrillMinor(null);
      setExpandedDate(null);
    }
    if (isActive) {
      hasLoadedOnceRef.current = true;
      loadActiveTab(tab);
    }
  }, [isActive, tab, timeQuery.period, timeQuery.start, timeQuery.end, flowType, refreshKey]);

  const handleExportChoice = async (mode: 'current' | 'all' | 'backup') => {
    setExportMenuOpen(false);
    if (exporting) return;
    setExporting(true);
    try {
      const domain = mode === 'current' ? tab : 'all';
      const tq: TimeQuery = mode === 'backup' ? { period: 'all_time' } : timeQuery;
      const fallback = mode === 'backup' ? '全量备份' : `${domain}_${tq.period}`;
      const msg = await downloadDirectReportExcel(api, domain, tq, fallback, onUnauthorized);
      if (msg) onToast(msg);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  const handleToggleTodoInline = async (id: number) => {
    if (togglingTodoIds.has(id)) return;
    setTogglingTodoIds((prev) => new Set(prev).add(id));
    try {
      await api.toggleTodo(id);
      onDataMutated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    } finally {
      setTogglingTodoIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const activeMajorObj = drillMajor ? billStats?.majors.find((m) => m.majorCategory === drillMajor) || null : null;
  const activeMajorIdx = drillMajor && billStats ? Math.max(0, billStats.majors.findIndex((m) => m.majorCategory === drillMajor)) : 0;
  const filteredDrillItems =
    drillMajor && billStats
      ? billStats.items.filter((i) => i.major_category === drillMajor && (!drillMinor || i.minor_category === drillMinor))
      : [];

  const tabNameMap: Record<BoardTab, string> = { bill: '账单', task: '习惯', todo: '待办', note: '笔记' };

  const compactTimeLabel =
    timeMode === 'month'
      ? selectedMonth.replace('-', '.')
      : timeMode === 'year'
        ? `${selectedYear}年`
        : `${customStart.slice(5)} ~ ${customEnd.slice(5)}`;

  const drillWeeklyBars = useMemo(() => {
    const sums = [0, 0, 0, 0];
    for (const item of filteredDrillItems) {
      if (!item.amount || !item.bill_date) continue;
      const day = Number(item.bill_date.slice(8, 10)) || 1;
      const wk = Math.min(3, Math.floor((day - 1) / 7));
      sums[wk] += item.amount;
    }
    return sums.map((v, i) => ({ label: `第${i + 1}周`, value: Math.round(v) }));
  }, [filteredDrillItems]);

  const todoWeeklyBars = useMemo(() => {
    const sums = [0, 0, 0, 0];
    for (const dayRow of todoStats?.dailyBreakdown || []) {
      const day = Number(dayRow.date.slice(8, 10)) || 1;
      const wk = Math.min(3, Math.floor((day - 1) / 7));
      sums[wk] += dayRow.completed;
    }
    return sums.map((v, i) => ({ label: `第${i + 1}周`, value: v }));
  }, [todoStats]);

  const noteMeta = useMemo(() => {
    const tagMap = new Map<string, number>();
    let charCount = 0;
    for (const day of noteStats?.dailyBreakdown || []) {
      for (const item of day.items) {
        charCount += (item.content || '').replace(/\s+/g, '').length;
        if (item.tags) {
          for (const raw of item.tags.split(',')) {
            const t = raw.trim();
            if (t) tagMap.set(t, (tagMap.get(t) || 0) + 1);
          }
        }
      }
    }
    const hotTags = Array.from(tagMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
    return { hotTags, uniqueTagCount: tagMap.size, charCount };
  }, [noteStats]);

  const exportSheetNode = exportMenuOpen ? (
    <div
      onClick={() => setExportMenuOpen(false)}
      className="fixed inset-0 z-[100] bg-[#1E293B]/35 backdrop-blur-[2px] flex items-end lg:items-center justify-center lg:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full lg:max-w-lg bg-white rounded-t-3xl lg:rounded-3xl border border-[#E8ECF2] shadow-2xl p-5 space-y-4 safe-pb"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ClayIcon name="dashboard" size={28} />
            <span className="text-[16px] font-bold text-[#1E293B]">导出数据报表</span>
          </div>
          <button
            type="button"
            onClick={() => setExportMenuOpen(false)}
            className="w-8 h-8 rounded-full bg-[#F1F4F9] hover:bg-[#E2E8F0] flex items-center justify-center text-[#5B677B]"
            aria-label="关闭"
          >
            <ClayX className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => handleExportChoice('current')}
            className="text-left p-3.5 rounded-2xl bg-[#F8F9FB] hover:bg-[#FEF7DC]/55 border border-[#E8ECF2] flex sm:flex-col items-center sm:items-start gap-3 sm:gap-2 transition"
          >
            <ClayIcon name="ledger" size={32} />
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#1E293B]">导出当前「{tabNameMap[tab]}」</div>
              <div className="text-[11px] text-[#5B677B] mt-0.5">分类汇总 + 原始明细</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleExportChoice('all')}
            className="text-left p-3.5 rounded-2xl bg-[#F8F9FB] hover:bg-[#FEF7DC]/55 border border-[#E8ECF2] flex sm:flex-col items-center sm:items-start gap-3 sm:gap-2 transition"
          >
            <ClayIcon name="dashboard" size={32} />
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#1E293B]">全部板块综合表</div>
              <div className="text-[11px] text-[#5B677B] mt-0.5">账单/习惯/待办/笔记分表</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleExportChoice('backup')}
            className="text-left p-3.5 rounded-2xl bg-[#F8F9FB] hover:bg-[#FEF7DC]/55 border border-[#E8ECF2] flex sm:flex-col items-center sm:items-start gap-3 sm:gap-2 transition"
          >
            <ClayIcon name="insight" size={32} />
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#1E293B]">全量历史备份</div>
              <div className="text-[11px] text-[#5B677B] mt-0.5">所有历史数据一次打包</div>
            </div>
          </button>
        </div>
      </div>
    </div>
  ) : null;

  const isBillDrill = Boolean(drillMajor && tab === 'bill');

  return (
    <div className="relative h-full overflow-hidden bg-[#F8F9FB]">
      {/* 顶部渐进式高斯模糊：悬浮在滚动卡片上方、标题与时间胶囊下方 */}
      <ProgressiveBlurEdge
        edge="top"
        className={isBillDrill ? '[--pbe-h:84px] lg:[--pbe-h:84px]' : '[--pbe-h:132px] lg:[--pbe-h:84px]'}
      />

      {/* 顶栏：透明悬浮，极简规范 */}
      <header className="absolute top-0 inset-x-0 z-20 pointer-events-none bg-transparent safe-pt">
        <div className="w-full max-w-5xl mx-auto px-4 lg:px-8 py-2.5 lg:py-3.5 space-y-2.5 lg:space-y-0 lg:flex lg:items-center lg:justify-between lg:gap-4">
          <div className="flex items-center justify-between gap-2 relative w-full lg:gap-5">
            <div className="flex items-center gap-2 shrink-0">
              {drillMajor && tab === 'bill' && (
                <button
                  type="button"
                  onClick={() => {
                    setDrillMajor(null);
                    setDrillMinor(null);
                  }}
                  aria-label="返回看板"
                  className="pointer-events-auto w-9 h-9 rounded-full bg-white border border-[#E8ECF2] inline-flex items-center justify-center text-[#1E293B] hover:bg-[#F1F4F9] shadow-xs transition-colors"
                >
                  <ClayArrowLeft className="w-4 h-4" />
                </button>
              )}
              <h1 className="text-[20px] font-bold text-[#1E293B] tracking-tight leading-none shrink-0">
                {drillMajor && tab === 'bill' ? (
                  <>
                    {drillMajor}
                    {drillMinor ? ` · ${drillMinor}` : ''}
                  </>
                ) : (
                  '看板'
                )}
              </h1>
            </div>

            {/* 桌面端四板块胶囊条 */}
            {!(drillMajor && tab === 'bill') && (
              <div className="pointer-events-auto hidden lg:grid grid-cols-4 gap-1 bg-[#F1F4F9] p-1 rounded-full w-[272px]">
                {[
                  { id: 'bill', label: '账单' },
                  { id: 'task', label: '习惯' },
                  { id: 'todo', label: '待办' },
                  { id: 'note', label: '笔记' },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id as BoardTab);
                      setDrillMajor(null);
                      setDrillMinor(null);
                    }}
                    className={`py-1 text-xs font-semibold rounded-full transition ${
                      tab === item.id ? 'bg-white text-[#1E293B] shadow-xs' : 'text-[#5B677B] hover:text-[#1E293B]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2 ml-auto shrink-0">
              {/* 时间胶囊 */}
              <div className="pointer-events-auto flex items-center gap-0.5 bg-white border border-[#E8ECF2] rounded-full px-1.5 py-1 shadow-xs">
                {timeMode !== 'custom' && (
                  <button
                    type="button"
                    onClick={() =>
                      timeMode === 'month' ? setSelectedMonth((m) => shiftMonth(m, -1)) : setSelectedYear((y) => y - 1)
                    }
                    className="w-6 h-6 rounded-full hover:bg-[#F1F4F9] flex items-center justify-center text-[#5B677B]"
                    aria-label="上一周期"
                  >
                    <ClayChevronLeft className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setTimeMenuOpen((v) => !v)}
                  className="text-xs font-bold text-[#1E293B] tabular-nums px-2 py-0.5 inline-flex items-center"
                >
                  <span>{compactTimeLabel}</span>
                </button>
                {timeMode !== 'custom' && (
                  <button
                    type="button"
                    onClick={() =>
                      timeMode === 'month' ? setSelectedMonth((m) => shiftMonth(m, 1)) : setSelectedYear((y) => y + 1)
                    }
                    className="w-6 h-6 rounded-full hover:bg-[#F1F4F9] flex items-center justify-center text-[#5B677B]"
                    aria-label="下一周期"
                  >
                    <ClayChevronRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* 时间维度弹窗：移动端底部弹出 Bottom Sheet，桌面端居中卡片（均挂载至 body） */}
              {timeMenuOpen &&
                typeof document !== 'undefined' &&
                createPortal(
                  <div
                    onClick={() => setTimeMenuOpen(false)}
                    className="fixed inset-0 z-[85] bg-[#1E293B]/35 backdrop-blur-[2px] flex items-end lg:items-center justify-center lg:p-6"
                  >
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="w-full lg:max-w-[340px] rounded-t-3xl lg:rounded-3xl bg-white border border-[#E8ECF2] shadow-2xl px-5 pt-3 pb-5 safe-pb lg:p-5 space-y-3"
                    >
                      <div className="w-10 h-1 rounded-full bg-[#E2E8F0] mx-auto lg:hidden" />
                      <div className="flex items-center justify-between px-1">
                        <span className="text-[15px] font-bold text-[#1E293B]">选择统计时间</span>
                        <button
                          type="button"
                          onClick={() => setTimeMenuOpen(false)}
                          aria-label="关闭"
                          className="w-7 h-7 rounded-full hover:bg-[#F1F4F9] flex items-center justify-center text-[#94A3B8]"
                        >
                          <ClayX className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        {(
                          [
                            ['month', '按月统计'],
                            ['year', '按年统计'],
                            ['custom', '自定义范围'],
                          ] as const
                        ).map(([k, label]) => {
                          const active = timeMode === k;
                          return (
                            <button
                              key={k}
                              type="button"
                              onClick={() => {
                                setTimeMode(k);
                                if (k !== 'custom') setTimeMenuOpen(false);
                              }}
                              className={`w-full px-4 py-3 rounded-2xl text-sm font-semibold flex items-center justify-between transition ${
                                active ? 'bg-[#FEF7DC] text-[#713F12]' : 'bg-[#F8F9FB] text-[#1E293B] hover:bg-[#F1F4F9]'
                              }`}
                            >
                              <span>{label}</span>
                              {active && <ClayCheck className="w-4 h-4 text-[#A56A07]" />}
                            </button>
                          );
                        })}
                      </div>
                      {timeMode === 'custom' && (
                        <div className="space-y-3 pt-2 border-t border-[#F1F4F9]">
                          <div className="grid grid-cols-2 gap-2.5">
                            <DatePillInput
                              value={customStart}
                              onChange={(v) => {
                                setCustomStart(v);
                                if (v > customEnd) setCustomEnd(v);
                              }}
                              compact
                              showIcon={false}
                              className="w-full py-2.5 px-3 rounded-full bg-[#F1F4F9] text-sm"
                            />
                            <DatePillInput
                              value={customEnd}
                              onChange={(v) => {
                                setCustomEnd(v);
                                if (v < customStart) setCustomStart(v);
                              }}
                              compact
                              showIcon={false}
                              className="w-full py-2.5 px-3 rounded-full bg-[#F1F4F9] text-sm"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => setTimeMenuOpen(false)}
                            className="w-full py-3 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] text-sm font-bold active:scale-[0.98] transition"
                          >
                            确定
                          </button>
                        </div>
                      )}
                    </div>
                  </div>,
                  document.body,
                )}
            </div>
          </div>

          {/* 移动端四板块胶囊条 */}
          {!(drillMajor && tab === 'bill') && (
            <div className="pointer-events-auto grid grid-cols-4 gap-1 bg-[#F1F4F9] p-1 rounded-full lg:hidden">
              {[
                { id: 'bill', label: '账单' },
                { id: 'task', label: '习惯' },
                { id: 'todo', label: '待办' },
                { id: 'note', label: '笔记' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTab(item.id as BoardTab);
                    setDrillMajor(null);
                    setDrillMinor(null);
                  }}
                  className={`py-1.5 text-[13px] font-semibold rounded-full transition ${
                    tab === item.id ? 'bg-white text-[#1E293B] shadow-xs' : 'text-[#5B677B]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {/* 主看板内容区：全屏高度穿透到顶栏与底部 4 角色导航后方 */}
      <div
        className={`h-full overflow-y-auto ${
          isBillDrill ? 'pt-[72px] pb-8' : 'pt-[118px] pb-[98px]'
        } lg:pt-[78px] lg:pb-8 transition-opacity ${loading && billStats ? 'opacity-65' : 'opacity-100'}`}
      >
        <div
          className={`w-full mx-auto px-4 lg:px-8 space-y-4 lg:space-y-6 ${
            tab === 'todo' || tab === 'note' ? 'max-w-4xl' : 'max-w-5xl'
          }`}
        >
        {loading && !billStats ? (
          <div className="py-16 text-center text-xs text-[#94A3B8]">加载中…</div>
        ) : tab === 'bill' && billStats ? (
          drillMajor && activeMajorObj ? (
            /* ========== 账单大类下钻（Stitch v2 17：黄底汇总卡 + 周度趋势柱状图 + 分类明细） ========== */
            <div className="space-y-4 lg:space-y-6">
              <div className="space-y-4 lg:grid lg:grid-cols-12 lg:gap-6 lg:space-y-0 lg:items-stretch">
                <section className="lg:col-span-5 bg-[#F5C431] rounded-3xl p-6 flex flex-col justify-between gap-5 shadow-xs">
                  <div className="flex items-center justify-between text-xs font-semibold text-[#1E293B]">
                    <span>
                      {compactTimeLabel} · {activeMajorObj.majorCategory}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-white/75 text-[#713F12] tabular-nums font-bold">
                      占总支出 {activeMajorObj.ratio.toFixed(0)}%
                    </span>
                  </div>
                  <p className="text-[36px] font-bold text-[#1E293B] tabular-nums tracking-tight leading-none">
                    ¥{activeMajorObj.amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                  <div className="pt-3 border-t border-black/10 text-xs font-medium text-[#1E293B]/80 tabular-nums">
                    共 {activeMajorObj.count} 笔 · {activeMajorObj.minors.length} 个子类
                  </div>
                </section>

                <article className="lg:col-span-7 bg-white border border-[#E8ECF2] rounded-2xl p-5 shadow-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <h2 className="text-[15px] font-bold text-[#1E293B]">周度趋势</h2>
                    <span className="text-xs text-[#5B677B] tabular-nums">{compactTimeLabel}</span>
                  </div>
                  <WeeklyBarChart bars={drillWeeklyBars} formatValue={(v) => `¥${v}`} />
                </article>
              </div>

              {/* 小类筛选胶囊 + 明细 */}
              <article className="bg-white border border-[#E8ECF2] rounded-2xl p-5 shadow-xs space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[15px] font-bold text-[#1E293B]">分类明细</h2>
                    <span className="text-xs text-[#5B677B] tabular-nums">{filteredDrillItems.length} 笔</span>
                  </div>
                  {drillMinor && (
                    <button
                      type="button"
                      onClick={() => setDrillMinor(null)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs text-[#5B677B] bg-[#F1F4F9] font-semibold"
                    >
                      <ClayIcon name="ui_undo" size={14} />
                      全部小类
                    </button>
                  )}
                </div>

                {activeMajorObj.minors.length > 1 && (
                  <div className="flex items-center gap-1.5 flex-wrap pb-1">
                    {activeMajorObj.minors.map((sub) => {
                      const selected = drillMinor === sub.minorCategory;
                      return (
                        <button
                          key={sub.minorCategory}
                          type="button"
                          onClick={() => setDrillMinor(selected ? null : sub.minorCategory)}
                          className={`px-3 py-1 rounded-full text-xs font-semibold transition ${
                            selected ? 'bg-[#F5C431] text-[#1E293B]' : 'bg-[#F1F4F9] text-[#5B677B] hover:text-[#1E293B]'
                          }`}
                        >
                          {sub.minorCategory} ¥{sub.amount.toFixed(0)}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="divide-y divide-[#f1f5f9]">
                  {filteredDrillItems.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setEditingBill(b)}
                      className="w-full text-left py-3 px-2 -mx-2 rounded-lg hover:bg-[#f8fafc] flex items-center justify-between gap-3 active:opacity-70 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <CategoryBadge
                          majorCategory={b.major_category}
                          minorCategory={b.minor_category}
                          flowType={b.flow_type}
                          size={34}
                          rounded="full"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#0f172a] truncate">{b.note || b.minor_category}</div>
                          <div className="text-xs text-[#475569] mt-0.5 tabular-nums">
                            {b.bill_date} · {b.minor_category}
                          </div>
                          {b.tags && b.tags.split(',').filter(Boolean).length > 0 && (
                            <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                              {b.tags
                                .split(',')
                                .filter(Boolean)
                                .slice(0, 4)
                                .map((t) => (
                                  <span key={t} className="text-[11px] text-[#475569] bg-[#f1f5f9] rounded-full px-2 py-0.5 leading-tight">
                                    #{t}
                                  </span>
                                ))}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-sm font-semibold text-[#0f172a] tabular-nums">
                          {b.amount === null ? '待补' : `¥${b.amount.toFixed(2)}`}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </article>
            </div>
          ) : (
            /* ========== Stitch v2 03 / 12 账单总览 ========== */
            <div className="space-y-4 lg:space-y-6">
              <div className="space-y-4 lg:grid lg:grid-cols-12 lg:gap-6 lg:space-y-0 lg:items-stretch">
                {/* 鹅黄英雄主卡 + 内联支出/收入胶囊切换 */}
                <section className="lg:col-span-5 bg-[#F5C431] rounded-3xl p-6 flex flex-col justify-between gap-6 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[#1E293B]">
                      <ClayIcon name="ledger" size={24} />
                      <span className="text-xs font-semibold">
                        {compactTimeLabel} · 总{flowType === 'expense' ? '支出' : '收入'}
                      </span>
                    </div>
                    <div className="flex gap-0.5 bg-white/55 p-0.5 rounded-full">
                      <button
                        type="button"
                        onClick={() => setFlowType('expense')}
                        className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                          flowType === 'expense' ? 'bg-white text-[#1E293B] shadow-xs' : 'text-[#1E293B]/65'
                        }`}
                      >
                        支出
                      </button>
                      <button
                        type="button"
                        onClick={() => setFlowType('income')}
                        className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                          flowType === 'income' ? 'bg-white text-[#1E293B] shadow-xs' : 'text-[#1E293B]/65'
                        }`}
                      >
                        收入
                      </button>
                    </div>
                  </div>

                  <p className="text-[36px] font-bold text-[#1E293B] tabular-nums tracking-tight leading-none">
                    ¥{billStats.totalAmount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>

                  <div className="flex items-center justify-between gap-4 pt-3.5 border-t border-black/10 text-xs font-medium text-[#1E293B]/85 tabular-nums">
                    <span>日均 ¥{billStats.dailyAverage.toFixed(2)}</span>
                    <span>
                      {billSnap?.status === 'ready' && billSnap.comparisons?.previous?.deltaFen !== undefined
                        ? `较上期 ${billSnap.comparisons.previous.deltaFen >= 0 ? '+' : ''}¥${(billSnap.comparisons.previous.deltaFen / 100).toFixed(0)}${
                            billSnap.comparisons.previous.changeBp !== null && billSnap.comparisons.previous.changeBp !== undefined
                              ? ` (${billSnap.comparisons.previous.changeBp >= 0 ? '+' : ''}${(billSnap.comparisons.previous.changeBp / 100).toFixed(0)}%)`
                              : ''
                          }`
                        : `${flowType === 'expense' ? '收入' : '支出'} ¥${billStats.otherFlowTotal.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </span>
                  </div>
                </section>

                {/* 分类排行卡片（右上角集成下载图标 + 排行/流水胶囊切换） */}
                <article
                  className={`${
                    billViewMode === 'ranking' ? 'block' : 'hidden lg:block'
                  } lg:col-span-7 bg-white border border-[#E8ECF2] rounded-2xl p-5 shadow-xs space-y-4`}
                >
                  <header className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ClayIcon name="dashboard" size={22} />
                      <h2 className="text-[15px] font-bold text-[#1E293B]">分类排行</h2>
                      <button
                        type="button"
                        disabled={exporting}
                        onClick={() => {
                          setTimeMenuOpen(false);
                          setExportMenuOpen(true);
                        }}
                        aria-label="导出报表"
                        className="w-8 h-8 rounded-full hover:bg-[#F1F4F9] flex items-center justify-center active:scale-95 transition"
                      >
                        <ClayIcon name="ui_download" size={22} />
                      </button>
                    </div>
                    <div className="lg:hidden flex gap-0.5 bg-[#F1F4F9] p-0.5 rounded-full">
                      <button
                        type="button"
                        onClick={() => setBillViewMode('ranking')}
                        className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                          billViewMode === 'ranking' ? 'bg-white text-[#1E293B] shadow-xs' : 'text-[#5B677B]'
                        }`}
                      >
                        排行
                      </button>
                      <button
                        type="button"
                        onClick={() => setBillViewMode('timeline')}
                        className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                          billViewMode === 'timeline' ? 'bg-white text-[#1E293B] shadow-xs' : 'text-[#5B677B]'
                        }`}
                      >
                        流水
                      </button>
                    </div>
                  </header>

                  {billStats.majors.length === 0 ? (
                    <EmptyState compact title="这期间还没有账单" subtitle="记一笔后这里会自动生成分类排行" />
                  ) : (
                    <div className="space-y-4">
                      {billStats.majors.map((m, idx) => {
                        const color = getCategoryColor(idx, flowType);
                        return (
                          <button
                            key={m.majorCategory}
                            type="button"
                            onClick={() => setDrillMajor(m.majorCategory)}
                            className="w-full text-left space-y-2 active:opacity-75 hover:opacity-85 transition"
                          >
                            <div className="flex items-center justify-between text-sm">
                              <div className="flex items-center gap-2.5">
                                <CategoryBadge majorCategory={m.majorCategory} flowType={flowType} size={32} rounded="full" />
                                <span className="font-semibold text-[#1E293B]">{m.majorCategory}</span>
                                <span className="text-xs text-[#94A3B8]">{m.count}笔</span>
                              </div>
                              <span className="font-bold text-[#1E293B] tabular-nums">
                                ¥{m.amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-[#F1F4F9] rounded-full overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all"
                                style={{ width: `${Math.max(4, Math.min(100, m.ratio))}%`, backgroundColor: color }}
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </article>
              </div>

              {/* 轻量待补金额提醒 */}
              {billStats.pendingAmountCount > 0 && (
                <div className="bg-white border border-[#E8ECF2] rounded-2xl p-4 shadow-xs space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#1E293B]">
                      <ClayIcon name="ui_alert" size={18} />
                      <span>有 {billStats.pendingAmountCount} 笔账单待补金额</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (billStats.pendingItems.length === 1) {
                          setEditingBill(billStats.pendingItems[0]);
                        } else {
                          setShowPendingList((v) => !v);
                        }
                      }}
                      className="px-3.5 py-1.5 rounded-full bg-[#F5C431] text-[#1E293B] text-xs font-bold active:scale-95 transition"
                    >
                      {billStats.pendingItems.length === 1 ? '去补填' : showPendingList ? '收起' : '去补填'}
                    </button>
                  </div>
                  {showPendingList && (
                    <div className="divide-y divide-[#F1F4F9] pt-1">
                      {billStats.pendingItems.map((pb) => (
                        <button
                          key={pb.id}
                          type="button"
                          onClick={() => setEditingBill(pb)}
                          className="w-full text-left py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-medium text-[#1E293B] truncate">{pb.note || pb.minor_category}</span>
                          <span className="text-[#A56A07] font-bold shrink-0">补填 →</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 全部流水卡片 */}
              <article
                className={`${
                  billViewMode === 'timeline' ? 'block' : 'hidden lg:block'
                } bg-white border border-[#E8ECF2] rounded-2xl p-5 shadow-xs space-y-4`}
              >
                <header className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[15px] font-bold text-[#1E293B]">全部流水</h2>
                    <span className="text-xs text-[#5B677B] tabular-nums">{billStats.items.length} 笔</span>
                  </div>
                  <div className="lg:hidden flex gap-0.5 bg-[#F1F4F9] p-0.5 rounded-full">
                    <button
                      type="button"
                      onClick={() => setBillViewMode('ranking')}
                      className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                        billViewMode === 'ranking' ? 'bg-white text-[#1E293B] shadow-xs' : 'text-[#5B677B]'
                      }`}
                    >
                      排行
                    </button>
                    <button
                      type="button"
                      onClick={() => setBillViewMode('timeline')}
                      className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                        billViewMode === 'timeline' ? 'bg-white text-[#1E293B] shadow-xs' : 'text-[#5B677B]'
                      }`}
                    >
                      流水
                    </button>
                  </div>
                </header>

                {billStats.items.length === 0 ? (
                  <EmptyState compact title="这里还没有流水" subtitle="换个时间段或先记一笔试试" />
                ) : (
                  <div className="divide-y divide-[#F1F4F9]">
                    {billStats.items.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setEditingBill(b)}
                        className="w-full text-left py-3 px-2 -mx-2 rounded-xl hover:bg-[#F8F9FB] flex items-center justify-between gap-3 active:opacity-70 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <CategoryBadge
                            majorCategory={b.major_category}
                            minorCategory={b.minor_category}
                            flowType={b.flow_type}
                            size={36}
                            rounded="full"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[#1E293B] truncate">{b.note || b.minor_category}</div>
                            <div className="text-xs text-[#5B677B] mt-0.5 tabular-nums">
                              {b.bill_date} · {b.minor_category}
                            </div>
                            {b.tags && b.tags.split(',').filter(Boolean).length > 0 && (
                              <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                                {b.tags
                                  .split(',')
                                  .filter(Boolean)
                                  .slice(0, 4)
                                  .map((t) => (
                                    <span key={t} className="text-[11px] text-[#5B677B] bg-[#F1F4F9] rounded-full px-2 py-0.5 leading-tight">
                                      #{t}
                                    </span>
                                  ))}
                              </div>
                            )}
                          </div>
                        </div>
                        <span
                          className={`text-sm font-bold tabular-nums shrink-0 ${
                            b.amount === null
                              ? 'text-[#A56A07]'
                              : b.flow_type === 'income'
                                ? 'text-[#0C875E]'
                                : 'text-[#1E293B]'
                          }`}
                        >
                          {b.amount === null ? '待补' : `${b.flow_type === 'income' ? '+' : '-'}¥${b.amount.toFixed(2)}`}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </article>
            </div>
          )
        ) : tab === 'task' && taskStats ? (
          /* ========== 习惯统计看板（Stitch v2 18） ========== */
          <div className="space-y-4 lg:grid lg:grid-cols-12 lg:gap-6 lg:space-y-0 lg:items-start">
            <section className="lg:col-span-5 bg-[#F5C431] rounded-3xl p-6 shadow-xs flex flex-col justify-between gap-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1E293B]">本月习惯完成率</span>
                <span className="px-2.5 py-0.5 rounded-full bg-white/75 text-[#713F12] text-[11px] font-bold tabular-nums">
                  {taskStats.activeCount} 个进行中
                </span>
              </div>
              <p className="text-[38px] font-bold text-[#1E293B] tabular-nums tracking-tight leading-none">
                {taskStats.overallCompletionRate.toFixed(1)}%
              </p>
              <div className="pt-3 border-t border-black/10 flex items-center justify-between text-xs font-medium text-[#1E293B]/85 tabular-nums">
                <span>总打卡 {taskStats.totalPeriodCheckins} 次</span>
                <span>共 {taskStats.cards.length} 个习惯</span>
              </div>
            </section>

            <article className="lg:col-span-7 bg-white border border-[#E8ECF2] rounded-2xl p-5 shadow-xs space-y-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ClayIcon name="habit" size={22} />
                  <h2 className="text-[15px] font-bold text-[#1E293B]">习惯完成榜</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setExportMenuOpen(true)}
                  aria-label="导出习惯报表"
                  className="w-8 h-8 rounded-full hover:bg-[#F1F4F9] flex items-center justify-center active:scale-95 transition"
                >
                  <ClayIcon name="ui_download" size={22} />
                </button>
              </div>
              {taskStats.cards.length === 0 ? (
                <EmptyState compact title="暂无习惯数据" subtitle="去「日程」建立习惯后会自动统计" />
              ) : (
                <div className="space-y-4">
                  {taskStats.cards.map((c) => {
                    const isArchived = c.status === 'archived';
                    const rateVal = isArchived ? (c.finalRate ?? c.completionRate) : c.completionRate;
                    const gradeLabel =
                      isArchived ? c.resultLabel || (rateVal >= 100 ? '优秀' : rateVal > 90 ? '完成' : '失败') : null;
                    const gradeStyle =
                      gradeLabel === '优秀'
                        ? 'bg-[#ECFDF5] text-[#047857]'
                        : gradeLabel === '完成'
                          ? 'bg-[#EEF2FF] text-[#3730A3]'
                          : 'bg-[#FEF2F2] text-[#B91C1C]';
                    const color = isArchived
                      ? gradeLabel === '优秀'
                        ? '#0C875E'
                        : gradeLabel === '完成'
                          ? '#6366F1'
                          : '#D83D3D'
                      : rateVal >= 100
                        ? '#0C875E'
                        : '#F5C431';
                    const freqText =
                      c.cycleType === 'daily'
                        ? `每日${c.targetCount}次`
                        : c.cycleType === 'weekly'
                          ? `每周${c.targetCount}次`
                          : `每月${c.targetCount}次`;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setEditingTaskCard({
                            id: c.id,
                            name: c.name,
                            description: c.description,
                            cycle_type: c.cycleType,
                            target_count: c.targetCount,
                            status: c.status,
                            start_date: c.startDate ?? null,
                            end_date: c.endDate ?? null,
                            final_rate: c.finalRate ?? null,
                            result_label: c.resultLabel ?? null,
                            tags: c.tags || '',
                          })
                        }
                        className="w-full text-left space-y-2 active:opacity-75 transition"
                      >
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-bold text-[#1E293B] truncate">{c.name}</span>
                            <span className="px-2 py-0.5 rounded-full bg-[#F1F4F9] text-[#5B677B] text-[10px] font-semibold shrink-0">
                              {freqText}
                            </span>
                            {gradeLabel && (
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${gradeStyle}`}>
                                {gradeLabel}
                              </span>
                            )}
                          </div>
                          <span className={`text-xs font-bold tabular-nums shrink-0 ${rateVal >= 100 ? 'text-[#0C875E]' : 'text-[#1E293B]'}`}>
                            {rateVal.toFixed(rateVal % 1 === 0 ? 0 : 1)}%
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-[#F1F4F9] rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${Math.max(4, Math.min(100, rateVal))}%`, backgroundColor: color }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </article>
          </div>
        ) : tab === 'todo' && todoStats ? (
          /* ========== 待办统计看板（Stitch v2 19） ========== */
          <div className="space-y-4 lg:space-y-6">
            <section className="bg-[#F5C431] rounded-3xl p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1E293B]">本月待办完成率</span>
                <span className="px-2.5 py-0.5 rounded-full bg-white/75 text-[#713F12] text-[11px] font-bold tabular-nums">
                  共 {todoStats.totalCount} 项
                </span>
              </div>
              <p className="text-[38px] font-bold text-[#1E293B] tabular-nums tracking-tight leading-none">
                {todoStats.completionRate.toFixed(1)}%
              </p>
              <div className="pt-3 border-t border-black/10 flex items-center gap-5 text-xs font-medium text-[#1E293B]/85 tabular-nums">
                <span>已完成 {todoStats.completedCount} 项</span>
                <span>进行中 {todoStats.pendingCount} 项</span>
              </div>
            </section>

            <article className="bg-white border border-[#E8ECF2] rounded-2xl p-5 shadow-xs space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-bold text-[#1E293B]">周度完成数</h2>
                <span className="text-xs text-[#5B677B] tabular-nums">{compactTimeLabel}</span>
              </div>
              <WeeklyBarChart bars={todoWeeklyBars} />
            </article>

            <article className="bg-white border border-[#E8ECF2] rounded-2xl p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-bold text-[#1E293B]">每日完成明细</h2>
                <button
                  type="button"
                  onClick={() => setExportMenuOpen(true)}
                  aria-label="导出待办报表"
                  className="w-8 h-8 rounded-full hover:bg-[#F1F4F9] flex items-center justify-center active:scale-95 transition"
                >
                  <ClayIcon name="ui_download" size={22} />
                </button>
              </div>
              {todoStats.dailyBreakdown.length === 0 ? (
                <EmptyState compact title="暂无待办数据" subtitle="这段时间很轻松，没有积压待办" />
              ) : (
                <div className="divide-y divide-[#F1F4F9]">
                  {todoStats.dailyBreakdown.map((d) => {
                    const open = expandedDate === d.date;
                    return (
                      <div key={d.date} className="py-1">
                        <button
                          type="button"
                          onClick={() => setExpandedDate(open ? null : d.date)}
                          className="w-full py-2.5 flex items-center justify-between text-sm hover:opacity-80 transition"
                        >
                          <div className="flex items-center gap-2 font-semibold text-[#1E293B] tabular-nums">
                            {open ? (
                              <ClayChevronDown className="w-[18px] h-[18px] text-[#5B677B]" />
                            ) : (
                              <ClayChevronRight className="w-[18px] h-[18px] text-[#5B677B]" />
                            )}
                            <span>{d.date}</span>
                          </div>
                          <div className="flex items-center gap-2.5 tabular-nums">
                            <span className="text-xs text-[#5B677B]">
                              {d.completed}/{d.total}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                d.allDone ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F1F4F9] text-[#1E293B]'
                              }`}
                            >
                              {d.allDone ? '全清' : `${d.completionRate.toFixed(0)}%`}
                            </span>
                          </div>
                        </button>
                        {open && (
                          <div className="pl-7 pb-3 pt-1.5 space-y-2.5">
                            {d.items.map((item) => {
                              const busy = togglingTodoIds.has(item.id);
                              return (
                                <div key={item.id} className="flex items-center gap-2.5 text-sm">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleTodoInline(item.id)}
                                    className="shrink-0 disabled:opacity-40"
                                    aria-label="切换完成"
                                  >
                                    {item.status === 'completed' ? (
                                      <ClayIcon name="ui_check" size={20} />
                                    ) : (
                                      <ClayCircle className="w-[18px] h-[18px] text-[#CBD5E1]" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingTodo(item)}
                                    className="flex-1 min-w-0 text-left flex items-center justify-between gap-2"
                                  >
                                    <span className={`truncate ${item.status === 'completed' ? 'line-through text-[#94A3B8]' : 'text-[#1E293B]'}`}>
                                      {item.title}
                                    </span>
                                    {item.remind_at && (
                                      <span className="text-[11px] text-[#A56A07] tabular-nums inline-flex items-center gap-1 shrink-0">
                                        <ClayIcon name="ui_bell" size={14} />
                                        {item.remind_at.slice(11)}
                                      </span>
                                    )}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </article>
          </div>
        ) : tab === 'note' && noteStats ? (
          /* ========== 笔记统计看板（Stitch v2 20） ========== */
          <div className="space-y-4 lg:space-y-6">
            <section className="bg-[#F5C431] rounded-3xl p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1E293B]">本月灵感笔记</span>
                <span className="px-2.5 py-0.5 rounded-full bg-white/75 text-[#713F12] text-[11px] font-bold tabular-nums">
                  {noteMeta.uniqueTagCount} 个标签
                </span>
              </div>
              <p className="text-[38px] font-bold text-[#1E293B] tabular-nums tracking-tight leading-none">
                {noteStats.pureNoteCount} <span className="text-lg font-bold">篇</span>
              </p>
              <div className="pt-3 border-t border-black/10 flex items-center gap-5 text-xs font-medium text-[#1E293B]/85 tabular-nums">
                <span>累计 {noteMeta.charCount.toLocaleString('zh-CN')} 字</span>
                <span>记录 {noteStats.dailyBreakdown.length} 天</span>
              </div>
            </section>

            {/* 笔记搜索栏（替换原「热门标签」） */}
            <div className="bg-white border border-[#E8ECF2] focus-within:border-[#F5C431] rounded-full px-3.5 py-2 shadow-xs flex items-center gap-2 transition-colors">
              <ClayIcon name="ui_search" size={18} />
              <input
                type="search"
                value={noteSearch}
                onChange={(e) => setNoteSearch(e.target.value)}
                placeholder="搜索笔记内容、标签或日期…"
                className="flex-1 min-w-0 bg-transparent text-sm text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none"
              />
              {noteSearch && (
                <button
                  type="button"
                  onClick={() => setNoteSearch('')}
                  aria-label="清空搜索"
                  className="w-6 h-6 rounded-full hover:bg-[#F1F4F9] flex items-center justify-center text-[#94A3B8] shrink-0"
                >
                  <ClayX className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <article className="space-y-3">
              <div className="flex items-center justify-between px-0.5">
                <h2 className="text-[15px] font-bold text-[#1E293B]">
                  {noteSearch.trim() ? '搜索结果' : '最近笔记'}
                </h2>
                <button
                  type="button"
                  onClick={() => setExportMenuOpen(true)}
                  aria-label="导出笔记报表"
                  className="w-8 h-8 rounded-full hover:bg-[#F1F4F9] flex items-center justify-center active:scale-95 transition"
                >
                  <ClayIcon name="ui_download" size={22} />
                </button>
              </div>
              {(() => {
                const kw = noteSearch.trim().toLowerCase();
                const list = noteStats.dailyBreakdown.flatMap((day) =>
                  day.items
                    .filter((item) => {
                      if (!kw) return true;
                      return (
                        (item.content || '').toLowerCase().includes(kw) ||
                        (item.tags || '').toLowerCase().includes(kw) ||
                        day.date.toLowerCase().includes(kw)
                      );
                    })
                    .map((item) => ({ day, item })),
                );
                if (noteStats.dailyBreakdown.length === 0) {
                  return (
                    <div className="bg-white border border-[#E8ECF2] rounded-2xl">
                      <EmptyState compact title="暂无笔记" subtitle="随时记下的灵感会汇聚在这里" />
                    </div>
                  );
                }
                if (list.length === 0) {
                  return (
                    <div className="bg-white border border-[#E8ECF2] rounded-2xl">
                      <EmptyState compact title="没找到相关笔记" subtitle="换个关键词试试吧" />
                    </div>
                  );
                }
                return (
                  <div className="space-y-3">
                    {list.map(({ day, item }) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setEditingNote(item)}
                        className="w-full text-left bg-white border border-[#E8ECF2] rounded-2xl p-4 shadow-xs space-y-2.5 hover:border-[#F5C431]/70 transition"
                      >
                        <div className="text-sm text-[#1E293B] leading-relaxed break-words">{item.content}</div>
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {item.tags &&
                              item.tags
                                .split(',')
                                .filter(Boolean)
                                .slice(0, 4)
                                .map((t) => (
                                  <span key={t} className="px-2.5 py-0.5 rounded-full bg-[#F1F4F9] text-[11px] font-medium text-[#5B677B]">
                                    #{t}
                                  </span>
                                ))}
                          </div>
                          <span className="text-[11px] text-[#94A3B8] tabular-nums">{day.date.slice(5)}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                );
              })()}
            </article>
          </div>
        ) : null}
        </div>
      </div>

      {onNavigate && !isBillDrill && (
        <>
          <ProgressiveBlurEdge edge="bottom" className="lg:hidden [--pbe-h:96px]" />
          <ClayBottomNav
            active="report"
            onSelect={onNavigate}
            hasReminderDot={hasReminderDot}
            hasUpdateDot={hasUpdateDot}
          />
        </>
      )}

      {exportSheetNode && typeof document !== 'undefined' ? createPortal(exportSheetNode, document.body) : null}

      {/* 四大板块轻编辑抽屉 */}
      <BillEditDrawer
        bill={editingBill}
        api={api}
        onClose={() => setEditingBill(null)}
        onSaved={() => onDataMutated()}
        onDeleted={onDeleted}
        onToast={onToast}
      />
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
        onDeleted={onDeleted}
        onToast={onToast}
      />
    </div>
  );
}
