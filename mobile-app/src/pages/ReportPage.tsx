import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpDown,
  Bell,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Download,
  FileSpreadsheet,
  FolderArchive,
  Layers,
  LayoutGrid,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Wallet,
} from 'lucide-react';
import { CategoryBadge } from '../components/CategoryIcon';
import { getCategoryColor, ProgressRing } from '../components/Charts';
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
import { DatePillInput } from '../components/Pickers';
import { ApiClient, buildClientTime, TimeQuery } from '../lib/api';
import { downloadDirectReportExcel } from '../lib/download';

interface Props {
  api: ApiClient;
  refreshKey: number;
  isActive?: boolean;
  onRequestAiAnalysis: (promptText: string) => void;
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
  refreshKey,
  isActive = true,
  onRequestAiAnalysis,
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

  const loadBoard = async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const [b, t, td, n, snap] = await Promise.all([
        api.getBillStats(timeQuery, flowType),
        api.getTaskStats(timeQuery),
        api.getTodoStats(timeQuery),
        api.getNoteStats(timeQuery),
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
        setTaskStats(t);
        setTodoStats(td);
        setNoteStats(n);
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
      loadBoard();
    }
  }, [isActive, timeQuery.period, timeQuery.start, timeQuery.end, flowType, refreshKey]);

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

  const hasCurrentData = useMemo(() => {
    if (tab === 'bill') return Boolean(billStats && (billStats.totalCount > 0 || billStats.pendingAmountCount > 0 || billStats.otherFlowTotal > 0));
    if (tab === 'task') return Boolean(taskStats && taskStats.cards.length > 0);
    if (tab === 'todo') return Boolean(todoStats && todoStats.totalCount > 0);
    return Boolean(noteStats && noteStats.totalCount > 0);
  }, [tab, billStats, taskStats, todoStats, noteStats]);

  const handleAiAnalyze = () => {
    if (!hasCurrentData) {
      onToast('当前时间段暂无数据可分析');
      return;
    }
    const rangePrompt =
      timeMode === 'custom'
        ? `${customStart} 到 ${customEnd}`
        : timeMode === 'year'
          ? `${selectedYear}年`
          : `${selectedMonth}`;

    if (tab === 'bill') {
      const flowLabel = flowType === 'income' ? '收入' : '支出';
      // U06: 小类筛选在跳转到助手分析时严格透传，不丢失小类条件！
      const scope = drillMajor
        ? drillMinor
          ? `「${drillMajor} · ${drillMinor}」小类的${flowLabel}`
          : `「${drillMajor}」大类的${flowLabel}`
        : `账单${flowLabel}`;
      onRequestAiAnalysis(`请基于 ${rangePrompt} 的${scope}数据，结合上期同期环比和去年同期同比给我一份简明深入的分析报告和改进建议`);
      return;
    }

    const domainName = tab === 'task' ? '任务卡执行' : tab === 'todo' ? '每日待办' : '记事与提醒';
    onRequestAiAnalysis(`请基于 ${rangePrompt} 的「${domainName}」数据，给我一份简明深入的分析报告和改进建议`);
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

  const tabNameMap: Record<BoardTab, string> = { bill: '账单', task: '任务', todo: '待办', note: '记事' };

  return (
    <div className="flex flex-col h-full relative bg-[#f8fafc]">
      {/* 顶栏：统一三页紧凑精致高度与字号 */}
      <header className="shrink-0 bg-[#f8fafc]/90 backdrop-blur border-b border-[#f1f5f9] safe-pt z-10">
        <div className="w-full max-w-5xl mx-auto px-4 lg:px-8 py-2.5 lg:py-3 space-y-2.5 lg:space-y-0 lg:flex lg:items-center lg:justify-between lg:gap-4">
          <div className="flex items-center justify-between gap-2 relative w-full lg:gap-5">
            <div className="flex items-center gap-3 shrink-0">
              {drillMajor && tab === 'bill' && (
                <button
                  type="button"
                  onClick={() => {
                    setDrillMajor(null);
                    setDrillMinor(null);
                  }}
                  aria-label="返回看板"
                  className="hidden lg:inline-flex w-8 h-8 rounded-full bg-white border border-[#f1f5f9] items-center justify-center text-[#475569] hover:text-[#0f172a] shadow-sm transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}
              <div className="flex items-baseline gap-2.5">
                <h1 className="text-[19px] font-bold text-[#0f172a] tracking-tight leading-none shrink-0">
                  {drillMajor && tab === 'bill' ? (
                    <>
                      <span className="lg:hidden">看板</span>
                      <span className="hidden lg:inline">
                        {drillMajor}
                        {drillMinor ? ` · ${drillMinor}` : ''}
                      </span>
                    </>
                  ) : (
                    '看板'
                  )}
                </h1>
                {!(drillMajor && tab === 'bill') && (
                  <span className="hidden lg:inline text-sm text-[#475569] font-medium">
                    {tab === 'bill' ? '账单总览' : tab === 'task' ? '任务' : tab === 'todo' ? '待办统计' : '记事与提醒'}
                  </span>
                )}
              </div>
            </div>

            {/* 桌面端四板块胶囊条 */}
            {!(drillMajor && tab === 'bill') && (
              <div className="hidden lg:grid grid-cols-4 gap-1 bg-[#f1f5f9] p-1 rounded-full w-[268px]">
                {[
                  { id: 'bill', label: '账单' },
                  { id: 'task', label: '任务' },
                  { id: 'todo', label: '待办' },
                  { id: 'note', label: '记事' },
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
                      tab === item.id ? 'bg-white text-[#0f172a] shadow-xs' : 'text-[#475569] hover:text-[#0f172a]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2 ml-auto shrink-0">
            {/* 时间胶囊：左右翻页，点中间切按月/按年/自定义 */}
            <div className="flex items-center gap-0.5 bg-white border border-[#f1f5f9] rounded-full px-1.5 py-1 shadow-sm">
              {timeMode !== 'custom' && (
                <button
                  type="button"
                  onClick={() =>
                    timeMode === 'month' ? setSelectedMonth((m) => shiftMonth(m, -1)) : setSelectedYear((y) => y - 1)
                  }
                  className="w-6 h-6 rounded-full hover:bg-[#f8fafc] flex items-center justify-center text-[#475569]"
                  aria-label="上一周期"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setTimeMenuOpen((v) => !v)}
                className="text-xs font-semibold text-[#0f172a] tabular-nums px-1.5 py-0.5 inline-flex items-center gap-0.5"
              >
                <span>{timeDisplayLabel}</span>
                <ChevronDown className="w-3 h-3 text-[#94a3b8]" />
              </button>
              {timeMode !== 'custom' && (
                <button
                  type="button"
                  onClick={() =>
                    timeMode === 'month' ? setSelectedMonth((m) => shiftMonth(m, 1)) : setSelectedYear((y) => y + 1)
                  }
                  className="w-6 h-6 rounded-full hover:bg-[#f8fafc] flex items-center justify-center text-[#475569]"
                  aria-label="下一周期"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* 导出报表圆形图标 */}
            <button
              type="button"
              disabled={exporting}
              onClick={() => {
                setTimeMenuOpen(false);
                setExportMenuOpen((v) => !v);
              }}
              aria-label="导出报表"
              className="w-9 h-9 rounded-full bg-white border border-[#f1f5f9] hover:bg-[#f1f5f9] flex items-center justify-center text-[#475569] shadow-xs transition-colors disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
            </button>

            {/* AI 智能分析鹅黄圆形图标 */}
            <button
              type="button"
              onClick={handleAiAnalyze}
              aria-label="AI 智能分析"
              className="w-9 h-9 rounded-full bg-[#ffd84d] hover:bg-[#d9b841] text-black flex items-center justify-center shadow-xs active:scale-95 transition"
            >
              <Sparkles className="w-4 h-4" />
            </button>

            {/* 时间维度弹出层 */}
            {timeMenuOpen && (
              <>
                <div onClick={() => setTimeMenuOpen(false)} className="fixed inset-0 z-30" />
                <div className="absolute right-0 top-11 z-40 w-60 rounded-xl bg-white border border-[#e2e8f0] shadow-xl p-3 space-y-2.5">
                  <div className="grid grid-cols-3 gap-1 bg-[#f1f5f9] p-1 rounded-full">
                    {(
                      [
                        ['month', '按月'],
                        ['year', '按年'],
                        ['custom', '自定义'],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => {
                          setTimeMode(k);
                          if (k !== 'custom') setTimeMenuOpen(false);
                        }}
                        className={`py-1 text-xs font-semibold rounded-full transition ${
                          timeMode === k ? 'bg-[#ffd84d] text-black' : 'text-[#475569]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {timeMode === 'custom' && (
                    <div className="space-y-2 pt-1">
                      <div className="grid grid-cols-2 gap-2">
                        <DatePillInput
                          value={customStart}
                          onChange={(v) => {
                            setCustomStart(v);
                            if (v > customEnd) setCustomEnd(v);
                          }}
                          compact
                          className="px-2.5 py-1.5 rounded-full bg-[#f8fafc] border border-[#e2e8f0] text-xs"
                        />
                        <DatePillInput
                          value={customEnd}
                          onChange={(v) => {
                            setCustomEnd(v);
                            if (v < customStart) setCustomStart(v);
                          }}
                          compact
                          className="px-2.5 py-1.5 rounded-full bg-[#f8fafc] border border-[#e2e8f0] text-xs"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setTimeMenuOpen(false)}
                        className="w-full py-1.5 rounded-full bg-[#0f172a] text-white text-xs font-semibold"
                      >
                        确认范围
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* 导出选项弹出层 */}
            {exportMenuOpen && (
              <>
                <div onClick={() => setExportMenuOpen(false)} className="fixed inset-0 z-30" />
                <div className="absolute right-0 top-11 z-40 w-52 rounded-xl bg-white border border-[#e2e8f0] shadow-xl p-1.5 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => handleExportChoice('current')}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#f8fafc] flex items-center gap-2 text-xs text-[#0f172a] font-semibold"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-[#10b981] shrink-0" />
                    <div>
                      <div>导出当前「{tabNameMap[tab]}」</div>
                      <div className="text-[10px] text-[#475569] font-normal">分类汇总 + 原始明细</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportChoice('all')}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#f8fafc] flex items-center gap-2 text-xs text-[#0f172a] font-semibold"
                  >
                    <Layers className="w-3.5 h-3.5 text-[#f59e0b] shrink-0" />
                    <div>
                      <div>导出全部板块综合表</div>
                      <div className="text-[10px] text-[#475569] font-normal">账单/任务/待办/记事分表</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportChoice('backup')}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#f8fafc] flex items-center gap-2 text-xs text-[#0f172a] font-semibold border-t border-[#f1f5f9] mt-0.5 pt-2"
                  >
                    <FolderArchive className="w-3.5 h-3.5 text-[#475569] shrink-0" />
                    <div>
                      <div>导出全量历史备份</div>
                      <div className="text-[10px] text-[#475569] font-normal">所有历史数据一次打包</div>
                    </div>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 移动端轻盈四板块胶囊条 */}
        <div className="grid grid-cols-4 gap-1 bg-[#f1f5f9] p-1 rounded-full lg:hidden">
          {[
            { id: 'bill', label: '账单' },
            { id: 'task', label: '任务' },
            { id: 'todo', label: '待办' },
            { id: 'note', label: '记事' },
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
                tab === item.id ? 'bg-white text-[#0f172a] shadow-xs' : 'text-[#475569]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        </div>
      </header>

      {/* 主看板内容区（按 Stitch 优化版控制各视图舒适阅读宽度） */}
      <div className={`flex-1 overflow-y-auto py-3 lg:py-6 pb-8 transition-opacity ${loading && billStats ? 'opacity-65' : 'opacity-100'}`}>
        <div
          className={`w-full mx-auto px-4 lg:px-8 space-y-4 lg:space-y-6 ${
            tab === 'todo' || tab === 'note' ? 'max-w-4xl' : 'max-w-5xl'
          }`}
        >
        {loading && !billStats ? (
          <div className="py-16 text-center text-xs text-[#94a3b8]">加载中…</div>
        ) : tab === 'bill' && billStats ? (
          drillMajor && activeMajorObj ? (
            /* ========== 账单大类下钻（Stitch 优化版：5:7 主卡+小类排行 + 通栏明细） ========== */
            <div className="space-y-5 lg:space-y-6">
              <button
                type="button"
                onClick={() => {
                  setDrillMajor(null);
                  setDrillMinor(null);
                }}
                className="lg:hidden inline-flex items-center gap-1.5 text-sm font-bold text-[#0f172a]"
              >
                <ArrowLeft className="w-4 h-4 text-[#475569]" />
                <span>
                  {activeMajorObj.majorCategory}
                  {drillMinor ? ` · ${drillMinor}` : ''}
                </span>
              </button>

              <div className="space-y-5 lg:grid lg:grid-cols-12 lg:gap-6 lg:space-y-0 lg:items-stretch">
                <section className="lg:col-span-5 bg-[#ffd84d] rounded-xl p-6 flex flex-col justify-between gap-5">
                  <div className="flex items-center justify-between text-xs font-medium text-black">
                    <span>
                      {timeDisplayLabel} · {activeMajorObj.majorCategory}
                    </span>
                    <span className="tabular-nums font-semibold">占比 {activeMajorObj.ratio.toFixed(1)}%</span>
                  </div>
                  <p className="text-[36px] font-bold text-black tabular-nums tracking-tight leading-none">
                    ¥{activeMajorObj.amount.toFixed(2)}
                  </p>
                  <div className="pt-3.5 border-t border-black/10 text-xs font-medium text-black tabular-nums">
                    共 {activeMajorObj.minors.length} 个子类 · {drillMinor ? `当前筛选：${drillMinor}` : `共 ${activeMajorObj.count} 笔`}
                  </div>
                </section>

                <article className="lg:col-span-7 bg-white border border-[#f1f5f9] rounded-xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-bold text-[#0f172a]">小类排行</span>
                    {drillMinor && (
                      <button
                        type="button"
                        onClick={() => setDrillMinor(null)}
                        aria-label="重置筛选"
                        title="查看全部小类"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs text-[#475569] hover:bg-[#f1f5f9] font-medium transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        全部小类
                      </button>
                    )}
                  </div>
                  <div className="space-y-3.5">
                    {activeMajorObj.minors.map((sub, subIdx) => {
                      const selected = drillMinor === sub.minorCategory;
                      const subColor = getCategoryColor(subIdx + activeMajorIdx, flowType);
                      return (
                        <button
                          key={sub.minorCategory}
                          type="button"
                          onClick={() => setDrillMinor(selected ? null : sub.minorCategory)}
                          className={`w-full text-left space-y-1.5 rounded-lg px-2 py-1 -mx-2 transition ${
                            selected ? 'bg-[#f8fafc]' : 'hover:bg-[#f8fafc]/70'
                          }`}
                        >
                          <div className="flex items-center justify-between text-sm">
                            <span className="inline-flex items-center gap-2">
                              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: subColor }} />
                              <span className={selected ? 'font-semibold text-[#0f172a]' : 'font-medium text-[#0f172a]'}>
                                {sub.minorCategory}
                              </span>
                            </span>
                            <span className="font-semibold text-[#0f172a] tabular-nums">
                              ¥{sub.amount.toFixed(2)}{' '}
                              <span className="text-xs text-[#475569] font-normal ml-1">{sub.ratioOfMajor.toFixed(1)}%</span>
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-[#f1f5f9] rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${Math.min(100, sub.ratioOfMajor)}%`, backgroundColor: subColor }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </article>
              </div>

              <article className="bg-white border border-[#f1f5f9] rounded-xl p-6">
                <div className="text-base font-bold text-[#0f172a] mb-3">
                  {drillMinor || drillMajor}明细（{filteredDrillItems.length}）
                </div>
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
            /* ========== Stitch 优化版账单主视图：桌面端 5:7 主卡+分类排行 + 通栏流水 ========== */
            <div className="space-y-5 lg:space-y-6">
              <div className="space-y-5 lg:grid lg:grid-cols-12 lg:gap-6 lg:space-y-0 lg:items-stretch">
                {/* 鹅黄英雄主卡 */}
                <section className="lg:col-span-5 bg-[#ffd84d] rounded-xl p-6 flex flex-col justify-between gap-6">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-black">
                      <Wallet className="w-[18px] h-[18px]" />
                      <span className="text-sm font-medium">
                        {timeDisplayLabel} · {flowType === 'expense' ? '支出' : '收入'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFlowType((f) => (f === 'expense' ? 'income' : 'expense'))}
                      aria-label="切换收支视图"
                      className="w-8 h-8 rounded-full bg-white/85 hover:bg-white text-black flex items-center justify-center transition-colors"
                    >
                      <ArrowUpDown className="w-4 h-4" />
                    </button>
                  </div>

                  <p className="text-[36px] font-bold text-black tabular-nums tracking-tight leading-none">
                    ¥{billStats.totalAmount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>

                  <div className="grid grid-cols-2 gap-4 pt-3.5 border-t border-black/10 text-xs font-medium text-black tabular-nums">
                    <div>日均 ¥{billStats.dailyAverage.toFixed(2)}</div>
                    <div>
                      {billSnap?.status === 'ready' && billSnap.comparisons?.previous?.deltaFen !== undefined
                        ? `较上期 ${billSnap.comparisons.previous.deltaFen >= 0 ? '+' : ''}¥${(billSnap.comparisons.previous.deltaFen / 100).toFixed(0)}${
                            billSnap.comparisons.previous.changeBp !== null && billSnap.comparisons.previous.changeBp !== undefined
                              ? ` (${billSnap.comparisons.previous.changeBp >= 0 ? '+' : ''}${(billSnap.comparisons.previous.changeBp / 100).toFixed(0)}%)`
                              : ''
                          }`
                        : `${flowType === 'expense' ? '收入' : '支出'} ¥${billStats.otherFlowTotal.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </div>
                  </div>
                </section>

                {/* 桌面端直接与主卡并排的分类排行卡片 */}
                <article
                  className={`${
                    billViewMode === 'ranking' ? 'block' : 'hidden lg:block'
                  } lg:col-span-7 bg-white border border-[#f1f5f9] rounded-xl p-6 space-y-4`}
                >
                  <header className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <LayoutGrid className="w-[18px] h-[18px] text-[#475569]" />
                      <h2 className="text-base font-bold text-[#0f172a]">分类排行</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setBillViewMode('timeline')}
                      className="lg:hidden inline-flex items-center gap-1 text-xs font-medium text-[#475569] hover:text-[#0f172a] px-2.5 py-1 rounded-full bg-[#f8fafc] border border-[#f1f5f9]"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      看流水
                    </button>
                  </header>

                  {billStats.majors.length === 0 ? (
                    <div className="py-8 text-center text-xs text-[#94a3b8]">暂无数据</div>
                  ) : (
                    <div className="space-y-3.5">
                      {billStats.majors.map((m, idx) => {
                        const color = getCategoryColor(idx, flowType);
                        return (
                          <button
                            key={m.majorCategory}
                            type="button"
                            onClick={() => setDrillMajor(m.majorCategory)}
                            className="w-full text-left space-y-1.5 active:opacity-75 hover:opacity-85 transition"
                          >
                            <div className="flex items-center justify-between text-sm">
                              <div className="flex items-center gap-2.5">
                                <CategoryBadge majorCategory={m.majorCategory} flowType={flowType} size={28} rounded="lg" />
                                <span className="font-medium text-[#0f172a]">{m.majorCategory}</span>
                                <span className="text-xs text-[#94a3b8]">{m.count}笔</span>
                              </div>
                              <span className="font-semibold text-[#0f172a] tabular-nums">
                                ¥{m.amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-[#f1f5f9] rounded-full overflow-hidden">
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

              {/* 轻量待补金额提醒（仅当有待补账单时出现） */}
              {billStats.pendingAmountCount > 0 && (
                <div className="bg-white border border-[#e2e8f0] rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#0f172a]">
                      <AlertCircle className="w-4 h-4 text-[#f59e0b] shrink-0" />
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
                      className="px-3 py-1 rounded-full bg-[#ffd84d] text-black text-xs font-semibold active:scale-95 transition"
                    >
                      {billStats.pendingItems.length === 1 ? '去补填' : showPendingList ? '收起' : '去补填'}
                    </button>
                  </div>
                  {showPendingList && (
                    <div className="divide-y divide-[#f1f5f9] pt-1">
                      {billStats.pendingItems.map((pb) => (
                        <button
                          key={pb.id}
                          type="button"
                          onClick={() => setEditingBill(pb)}
                          className="w-full text-left py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-medium text-[#0f172a] truncate">{pb.note || pb.minor_category}</span>
                          <span className="text-[#f59e0b] font-semibold shrink-0">补填 →</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 通栏全部流水卡片（桌面端始终展开；移动端通过“看流水”切换） */}
              <article
                className={`${
                  billViewMode === 'timeline' ? 'block' : 'hidden lg:block'
                } bg-white border border-[#f1f5f9] rounded-xl p-6 space-y-4`}
              >
                <header className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-[18px] h-[18px] text-[#475569] hidden lg:block" />
                    <h2 className="text-base font-bold text-[#0f172a]">全部流水（{billStats.items.length}）</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBillViewMode('ranking')}
                    className="lg:hidden inline-flex items-center gap-1 text-xs font-medium text-[#475569] hover:text-[#0f172a] px-2.5 py-1 rounded-full bg-[#f8fafc] border border-[#f1f5f9]"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    看排行
                  </button>
                </header>

                {billStats.items.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#94a3b8]">暂无流水</div>
                ) : (
                  <div className="divide-y divide-[#f1f5f9]">
                    {billStats.items.map((b) => (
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
                              {b.bill_date} · {b.major_category}/{b.minor_category}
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
                          <span
                            className={`text-sm font-semibold tabular-nums ${
                              b.amount === null
                                ? 'text-[#f59e0b]'
                                : b.flow_type === 'income'
                                  ? 'text-[#10b981]'
                                  : 'text-[#0f172a]'
                            }`}
                          >
                            {b.amount === null ? '待补' : `${b.flow_type === 'income' ? '+' : '-'}¥${b.amount.toFixed(2)}`}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </article>
            </div>
          )
        ) : tab === 'task' && taskStats ? (
          /* ========== 任务板块看板（Stitch 优化版：5:7 双栏） ========== */
          <div className="space-y-5 lg:grid lg:grid-cols-12 lg:gap-8 lg:space-y-0 lg:items-start">
            <section className="lg:col-span-5 bg-white border border-[#f1f5f9] rounded-xl p-6 shadow-sm flex items-center gap-6">
              <ProgressRing percent={taskStats.overallCompletionRate} label="综合达成" size={88} />
              <div className="flex-1 grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-[#f8fafc] border border-[#f1f5f9] p-4">
                  <div className="text-xs text-[#475569]">活跃任务</div>
                  <div className="text-xl font-bold text-[#0f172a] mt-1.5 tabular-nums">{taskStats.activeCount}</div>
                </div>
                <div className="rounded-xl bg-[#f8fafc] border border-[#f1f5f9] p-4">
                  <div className="text-xs text-[#475569]">周期打卡</div>
                  <div className="text-xl font-bold text-[#0f172a] mt-1.5 tabular-nums">{taskStats.totalPeriodCheckins} 次</div>
                </div>
              </div>
            </section>

            <article className="lg:col-span-7 bg-white border border-[#f1f5f9] rounded-xl p-6 shadow-sm space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-[#0f172a]">任务完成率</h2>
                <span className="text-xs text-[#94a3b8]">点按修改</span>
              </div>
              {taskStats.cards.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#94a3b8]">暂无任务数据</div>
              ) : (
                <div className="space-y-4">
                  {taskStats.cards.map((c, idx) => {
                    const isArchived = c.status === 'archived';
                    const rateVal = isArchived ? (c.finalRate ?? c.completionRate) : c.completionRate;
                    const gradeLabel =
                      isArchived ? c.resultLabel || (rateVal >= 100 ? '优秀' : rateVal > 90 ? '完成' : '失败') : null;
                    const gradeStyle =
                      gradeLabel === '优秀'
                        ? 'bg-[#ecfdf5] text-[#059669]'
                        : gradeLabel === '完成'
                          ? 'bg-[#eff6ff] text-[#2563eb]'
                          : 'bg-[#fef2f2] text-[#dc2626]';
                    const color = isArchived
                      ? gradeLabel === '优秀'
                        ? '#10b981'
                        : gradeLabel === '完成'
                          ? '#3b82f6'
                          : '#ef4444'
                      : c.completionRate >= 100
                        ? '#10b981'
                        : getCategoryColor(idx, 'expense');
                    const spanLabel =
                      c.startDate || c.endDate
                        ? `${c.startDate ? c.startDate.slice(5) : ''} ~ ${c.endDate ? c.endDate.slice(5) : '长期'}`
                        : '';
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
                        className="w-full text-left space-y-1.5 active:opacity-75 transition"
                      >
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-medium text-[#0f172a] truncate">{c.name}</span>
                            {gradeLabel && (
                              <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${gradeStyle}`}>
                                {gradeLabel}
                              </span>
                            )}
                            {spanLabel && (
                              <span className="text-[11px] text-[#94a3b8] tabular-nums shrink-0 hidden sm:inline">
                                {spanLabel}
                              </span>
                            )}
                          </div>
                          <span className="text-xs tabular-nums text-[#475569] shrink-0">
                            {c.periodCheckins}/{c.periodTarget} · <strong className="text-[#0f172a]">{rateVal.toFixed(0)}%</strong>
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-[#f1f5f9] rounded-full overflow-hidden">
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
          /* ========== 待办板块看板（Stitch 优化版：3 列 KPI 条 + 平铺 divide-y 每日清单） ========== */
          <div className="space-y-5 lg:space-y-6">
            <section className="grid grid-cols-1 sm:grid-cols-3 gap-4 lg:gap-5">
              <div className="bg-white border border-[#f1f5f9] rounded-xl p-5 flex items-center gap-4">
                <ProgressRing percent={todoStats.completionRate} label="" color="#10b981" size={64} strokeWidth={7} />
                <div>
                  <div className="text-xs text-[#475569]">完成率</div>
                  <div className="text-sm font-semibold text-[#0f172a] mt-0.5">{timeDisplayLabel}待办</div>
                </div>
              </div>
              <div className="bg-white border border-[#f1f5f9] rounded-xl p-5 flex items-center justify-between">
                <div>
                  <div className="text-xs text-[#475569]">已完成</div>
                  <div className="text-[28px] font-bold text-[#0f172a] tabular-nums mt-1 leading-none">{todoStats.completedCount}</div>
                </div>
                <span className="w-10 h-10 rounded-full bg-[#f1f5f9] flex items-center justify-center text-[#475569]">
                  <CheckCircle2 className="w-5 h-5" />
                </span>
              </div>
              <div className="bg-white border border-[#f1f5f9] rounded-xl p-5 flex items-center justify-between">
                <div>
                  <div className="text-xs text-[#475569]">待完成</div>
                  <div className="text-[28px] font-bold text-[#0f172a] tabular-nums mt-1 leading-none">{todoStats.pendingCount}</div>
                </div>
                <span className="w-10 h-10 rounded-full bg-[#f1f5f9] flex items-center justify-center text-[#475569]">
                  <Circle className="w-5 h-5" />
                </span>
              </div>
            </section>

            <article className="bg-white border border-[#f1f5f9] rounded-xl p-6">
              <h2 className="text-base font-bold text-[#0f172a] mb-4">每日完成状态</h2>
              {todoStats.dailyBreakdown.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#94a3b8]">暂无待办数据</div>
              ) : (
                <div className="divide-y divide-[#f1f5f9]">
                  {todoStats.dailyBreakdown.map((d) => {
                    const open = expandedDate === d.date;
                    return (
                      <div key={d.date} className="py-1">
                        <button
                          type="button"
                          onClick={() => setExpandedDate(open ? null : d.date)}
                          className="w-full py-2.5 flex items-center justify-between text-sm hover:opacity-80 transition"
                        >
                          <div className="flex items-center gap-2 font-semibold text-[#0f172a] tabular-nums">
                            {open ? (
                              <ChevronDown className="w-[18px] h-[18px] text-[#475569]" />
                            ) : (
                              <ChevronRight className="w-[18px] h-[18px] text-[#475569]" />
                            )}
                            <span>{d.date}</span>
                          </div>
                          <div className="flex items-center gap-2.5 tabular-nums">
                            <span className="text-xs text-[#475569]">
                              {d.completed}/{d.total}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                                d.allDone ? 'bg-[#d1fae5] text-[#047857]' : 'bg-[#f1f5f9] text-[#0f172a]'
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
                                      <CheckCircle2 className="w-[18px] h-[18px] text-[#475569]" />
                                    ) : (
                                      <Circle className="w-[18px] h-[18px] text-[#e2e8f0]" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingTodo(item)}
                                    className="flex-1 min-w-0 text-left flex items-center justify-between gap-2"
                                  >
                                    <span className={`truncate ${item.status === 'completed' ? 'line-through text-[#475569]' : 'text-[#0f172a]'}`}>
                                      {item.title}
                                    </span>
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
          /* ========== 记事板块看板（Stitch 优化版：3 列 KPI 条 + 平铺 divide-y 日期分布） ========== */
          <div className="space-y-5 lg:space-y-6">
            <section className="grid grid-cols-1 sm:grid-cols-3 gap-4 lg:gap-5">
              <div className="bg-white border border-[#f1f5f9] rounded-xl p-5 flex items-center gap-4">
                <ProgressRing
                  percent={noteStats.reminderCount > 0 ? noteStats.reminderDoneRate : 0}
                  label=""
                  color="#f59e0b"
                  size={64}
                  strokeWidth={7}
                />
                <div>
                  <div className="text-xs text-[#475569]">提醒已办</div>
                  <div className="text-sm font-semibold text-[#0f172a] mt-0.5">{timeDisplayLabel}完成</div>
                </div>
              </div>
              <div className="bg-white border border-[#f1f5f9] rounded-xl p-5 flex items-center justify-between">
                <div>
                  <div className="text-xs text-[#475569]">定时提醒</div>
                  <div className="text-[28px] font-bold text-[#0f172a] tabular-nums mt-1 leading-none">{noteStats.reminderCount}</div>
                </div>
                <span className="w-10 h-10 rounded-full bg-[#f1f5f9] flex items-center justify-center text-[#475569]">
                  <Bell className="w-5 h-5" />
                </span>
              </div>
              <div className="bg-white border border-[#f1f5f9] rounded-xl p-5 flex items-center justify-between">
                <div>
                  <div className="text-xs text-[#475569]">纯记事</div>
                  <div className="text-[28px] font-bold text-[#0f172a] tabular-nums mt-1 leading-none">{noteStats.pureNoteCount}</div>
                </div>
                <span className="w-10 h-10 rounded-full bg-[#f1f5f9] flex items-center justify-center text-[#475569]">
                  <StickyNote className="w-5 h-5" />
                </span>
              </div>
            </section>

            <article className="bg-white border border-[#f1f5f9] rounded-xl p-6 space-y-5">
              <h2 className="text-base font-bold text-[#0f172a]">记录分布（{noteStats.totalCount}）</h2>
              {noteStats.dailyBreakdown.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#94a3b8]">暂无记录</div>
              ) : (
                noteStats.dailyBreakdown.map((day) => (
                  <div key={day.date} className="space-y-2 pb-4 border-b border-[#f1f5f9] last:border-none last:pb-0">
                    <div className="text-xs font-semibold text-[#475569] tabular-nums">{day.date}</div>
                    <div className="divide-y divide-[#f1f5f9]">
                      {day.items.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setEditingNote(item)}
                          className="w-full text-left py-3 px-2 -mx-2 rounded-lg hover:bg-[#f8fafc] flex items-start gap-3.5 transition-colors"
                        >
                          {item.note_type === 'reminder' ? (
                            <Bell className="w-[18px] h-[18px] text-[#0f172a] mt-0.5 shrink-0" />
                          ) : (
                            <StickyNote className="w-[18px] h-[18px] text-[#475569] mt-0.5 shrink-0" />
                          )}
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="text-sm text-[#0f172a] leading-relaxed">{item.content}</div>
                            {item.note_type === 'reminder' && (
                              <div className="flex items-center gap-2 text-xs text-[#475569] tabular-nums">
                                <span>{item.remind_at || item.target_date}</span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                    item.reminder_status === 'done'
                                      ? 'bg-[#f1f5f9] text-[#475569]'
                                      : 'bg-[#fff3bf] text-[#92400e]'
                                  }`}
                                >
                                  {item.reminder_status === 'done' ? '已提醒' : '待提醒'}
                                </span>
                              </div>
                            )}
                            {item.tags && item.tags.split(',').filter(Boolean).length > 0 && (
                              <div className="pt-0.5 flex items-center gap-1.5 flex-wrap">
                                {item.tags
                                  .split(',')
                                  .filter(Boolean)
                                  .slice(0, 4)
                                  .map((t) => (
                                    <span key={t} className="px-2 py-0.5 rounded-full bg-[#f1f5f9] text-[11px] text-[#475569] leading-tight">
                                      #{t}
                                    </span>
                                  ))}
                              </div>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </article>
          </div>
        ) : null}
        </div>
      </div>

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
