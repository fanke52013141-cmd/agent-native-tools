import { FormEvent, Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Check, ChevronUp, Copy, Loader2, LogOut, Plus, RotateCcw, Undo2 } from 'lucide-react';
import { AgentCardView } from '../components/AgentCardView';
import { CompositeResultCard } from '../components/CompositeResultCard';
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
import { MarkdownText } from '../components/MarkdownText';
import { ClayIcon, ClayIconName } from '../components/Pickers';
import { AgentCard, ApiClient, buildClientTime, ChatContextHint, ChatMessageItem, DueReminder } from '../lib/api';
import { cancelStrongReminder } from '../lib/strongReminders';
import { ProfilePage } from './ProfilePage';

const QUICK_PROMPT_CARDS: Array<{ tag: string; clay: ClayIconName; tagClass: string; label: string; prompt: string }> = [
  { tag: '记账', clay: 'ledger', tagClass: 'bg-[#FFFBEB] text-[#B45309]', label: '早饭 5 元', prompt: '早上吃了一个包子花了5块' },
  { tag: '待办', clay: 'todo', tagClass: 'bg-[#EEF2FF] text-[#3730A3]', label: '9 点交房租', prompt: '明天9点提醒我交房租' },
  { tag: '习惯', clay: 'habit', tagClass: 'bg-[#ECFDF5] text-[#047857]', label: '每周健身 3 次', prompt: '建个每周健身3次的习惯' },
  { tag: '洞察', clay: 'insight', tagClass: 'bg-[#FEF7DC] text-[#713F12]', label: '本月消费', prompt: '分析一下本月的消费情况' },
];

function isPureWriteConfirmation(content: string, cards: AgentCard[]): boolean {
  if (!cards || cards.length === 0) return false;
  const hasAnalysisOrStats = cards.some((c) => c.type === 'stats' || c.type === 'export');
  if (hasAnalysisOrStats) return false;
  const lines = content.split('\n').map((s) => s.trim()).filter(Boolean);
  if (lines.length === 0) return true;
  return lines.every((l) =>
    /^(已记下|已记录|已记\s*\d+\s*项|已处理\s*\d+\s*项|已更新|已删除|已添加到|提醒已设|任务卡已创建|习惯已创建|已打卡|已勾选|已改回|已顺延|已归档|已恢复|已转为|【)/.test(l),
  );
}

function isTouchDevice(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

function countActionableCards(cards: AgentCard[]): number {
  let count = 0;
  for (const c of cards) {
    if (c.type === 'bill' || c.type === 'note' || c.type === 'reminder' || c.type === 'task_card' || c.type === 'checkin') {
      count += 1;
    } else if (c.type === 'todo' && Array.isArray(c.data.items)) {
      count += (c.data.items as unknown[]).length;
    }
  }
  return count;
}
function formatDateDivider(ymd: string, todayYmd: string): string {
  if (ymd === todayYmd) return '今天';
  const [y, m, d] = todayYmd.split('-').map(Number);
  const yest = new Date(y, m - 1, d - 1);
  const yestStr = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;
  if (ymd === yestStr) return '昨天';
  const parts = ymd.split('-');
  if (parts.length === 3) return `${Number(parts[1])}月${Number(parts[2])}日`;
  return ymd;
}

function cycleUnit(ct: string): string {
  return ct === 'daily' ? '每天' : ct === 'monthly' ? '每月' : '每周';
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 降级到 execCommand
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function formatRollbackSummaryItems(s: {
  billsCreated: number;
  billsModified: number;
  billsDeleted: number;
  todosCreated: number;
  todosModified: number;
  todosDeleted: number;
  notesCreated: number;
  notesModified: number;
  notesDeleted: number;
  tasksCreated: number;
  tasksModified: number;
  tasksDeleted: number;
  checkinsCreated: number;
  checkinsUndone: number;
  feedbacksCreated: number;
}): string[] {
  const parts: string[] = [];
  if (s.billsCreated) parts.push(`删除新增账单 ${s.billsCreated} 笔`);
  if (s.billsModified) parts.push(`还原账单修改 ${s.billsModified} 笔`);
  if (s.billsDeleted) parts.push(`恢复已删账单 ${s.billsDeleted} 笔`);
  if (s.todosCreated) parts.push(`删除新增待办 ${s.todosCreated} 项`);
  if (s.todosModified) parts.push(`还原待办状态 ${s.todosModified} 项`);
  if (s.todosDeleted) parts.push(`恢复已删待办 ${s.todosDeleted} 项`);
  if (s.notesCreated) parts.push(`删除新增笔记 ${s.notesCreated} 条`);
  if (s.notesModified) parts.push(`还原笔记修改 ${s.notesModified} 条`);
  if (s.notesDeleted) parts.push(`恢复已删笔记 ${s.notesDeleted} 条`);
  if (s.tasksCreated) parts.push(`删除新建习惯 ${s.tasksCreated} 个`);
  if (s.tasksModified) parts.push(`还原习惯修改 ${s.tasksModified} 个`);
  if (s.tasksDeleted) parts.push(`恢复已删习惯 ${s.tasksDeleted} 个`);
  if (s.checkinsCreated) parts.push(`撤销打卡 ${s.checkinsCreated} 次`);
  if (s.checkinsUndone) parts.push(`恢复打卡 ${s.checkinsUndone} 次`);
  if (s.feedbacksCreated) parts.push(`撤回反馈 ${s.feedbacksCreated} 条`);
  return parts;
}

interface Props {
  api: ApiClient;
  username: string;
  refreshKey: number;
  dueReminders: DueReminder[];
  hasApkUpdate?: boolean;
  pendingCommand: string | null;
  draftPrefill: string | null;
  draftContext?: ChatContextHint | null;
  onConsumePendingCommand: () => void;
  onConsumeDraftPrefill: () => void;
  onClearDraftContext?: () => void;
  onNavigateTab?: (tab: 'chat' | 'schedule' | 'report') => void;
  onOpenReminders: () => void;
  onCompleteReminder?: (id: number) => Promise<void>;
  onOpenReminderSettings?: () => void;
  onOpenAppUpdate?: () => void;
  onLogout: () => void;
  onUnauthorized: () => void;
  onDataMutated: () => void;
  onDeleted: (entity: 'bill' | 'todo' | 'note' | 'task', id: number, label: string) => void;
  onToast: (msg: string) => void;
  registerBackHandler: (fn: () => boolean) => () => void;
}

export function ChatPage({
  api,
  username,
  refreshKey,
  dueReminders,
  hasApkUpdate = false,
  pendingCommand,
  draftPrefill,
  draftContext,
  onConsumePendingCommand,
  onConsumeDraftPrefill,
  onClearDraftContext,
  onNavigateTab,
  onOpenReminders,
  onCompleteReminder,
  onOpenReminderSettings,
  onOpenAppUpdate,
  onLogout,
  onUnauthorized,
  onDataMutated,
  onDeleted,
  onToast,
  registerBackHandler,
}: Props) {
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [baseline, setBaseline] = useState({ todayExpense: 0, weekExpense: 0, monthExpense: 0 });
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingInit, setLoadingInit] = useState(true);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<number | null>(null);
  const [inputMultiline, setInputMultiline] = useState(false);
  const [rollbackPreview, setRollbackPreview] = useState<Awaited<ReturnType<ApiClient['previewRollback']>> | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const [previewLoadingId, setPreviewLoadingId] = useState<number | null>(null);

  const [editingBill, setEditingBill] = useState<EditableBill | null>(null);
  const [editingTodo, setEditingTodo] = useState<EditableTodo | null>(null);
  const [editingNote, setEditingNote] = useState<EditableNote | null>(null);
  const [editingTaskCard, setEditingTaskCard] = useState<EditableTaskCard | null>(null);

  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const initialScrolledRef = useRef(false);
  const skipNextAutoScrollRef = useRef(false);
  const composingRef = useRef(false);
  const lastRefreshKeyRef = useRef(refreshKey);

  const ct = buildClientTime();

  const overlayStateRef = useRef({
    accountMenuOpen,
    logoutConfirmOpen,
    rollbackPreview,
    editingBill,
    editingTodo,
    editingNote,
    editingTaskCard,
  });
  overlayStateRef.current = {
    accountMenuOpen,
    logoutConfirmOpen,
    rollbackPreview,
    editingBill,
    editingTodo,
    editingNote,
    editingTaskCard,
  };

  useEffect(() => {
    return registerBackHandler(() => {
      const s = overlayStateRef.current;
      if (s.rollbackPreview) {
        setRollbackPreview(null);
        return true;
      }
      if (s.accountMenuOpen) {
        setAccountMenuOpen(false);
        return true;
      }
      if (s.logoutConfirmOpen) {
        setLogoutConfirmOpen(false);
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
      return false;
    });
  }, [registerBackHandler]);

  const loadHistory = async () => {
    try {
      const res = await api.getChatHistory(undefined, 30);
      setMessages(res.messages);
      setHasMore(res.hasMore);
      setBaseline(res.baseline);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载失败');
    } finally {
      setLoadingInit(false);
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  useEffect(() => {
    if (lastRefreshKeyRef.current === refreshKey) return;
    lastRefreshKeyRef.current = refreshKey;
    api
      .getBaseline()
      .then((res) => setBaseline(res.baseline))
      .catch(() => undefined);
  }, [refreshKey, api]);

  useEffect(() => {
    if (loadingInit) return;
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }
    if (!initialScrolledRef.current) {
      initialScrolledRef.current = true;
      bottomRef.current?.scrollIntoView({ behavior: 'auto' });
      return;
    }
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending, loadingInit]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const rawH = el.scrollHeight;
    // 严格按真实排版高度判断是否超过 1 行 & 封顶在 3 行（22px * 3 + 8px ≈ 74px），超出后内部滚动不切字
    setInputMultiline(rawH > 44);
    const nextH = Math.min(rawH, 74);
    el.style.height = `${Math.max(34, nextH)}px`;
  }, [input]);

  // 来自日程页 `+` 快捷预填（仅填入输入框并聚焦，用户说完回车即由 Agent 执行）
  useEffect(() => {
    if (draftPrefill) {
      setInput(draftPrefill);
      onConsumeDraftPrefill();
      setTimeout(() => textareaRef.current?.focus(), 60);
    }
  }, [draftPrefill]);

  const handleLoadOlder = async () => {
    if (loadingMore || !hasMore || messages.length === 0) return;
    const oldestId = messages[0].id;
    const box = scrollBoxRef.current;
    const prevScrollHeight = box?.scrollHeight || 0;
    setLoadingMore(true);
    try {
      const res = await api.getChatHistory(oldestId, 30);
      skipNextAutoScrollRef.current = true;
      setMessages((prev) => [...res.messages, ...prev]);
      setHasMore(res.hasMore);
      requestAnimationFrame(() => {
        if (box) {
          box.scrollTop = box.scrollHeight - prevScrollHeight;
        }
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载更早记录失败');
    } finally {
      setLoadingMore(false);
    }
  };

  const sendText = async (rawText: string, replaceFailedMsgId?: number, existingRequestId?: string) => {
    const text = rawText.trim();
    if (!text || sending) return;
    if (!replaceFailedMsgId) {
      setInput('');
    }
    setSending(true);

    const requestId =
      existingRequestId || `req_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const activeCtx = draftContext || undefined;

    const tempUserId = Date.now();
    setMessages((prev) => {
      const base = replaceFailedMsgId ? prev.filter((m) => m.id !== replaceFailedMsgId) : prev;
      return replaceFailedMsgId
        ? base
        : [
            ...base,
            {
              id: tempUserId,
              sessionDate: buildClientTime().date,
              role: 'user',
              content: text,
              cards: [],
              createdAt: new Date().toISOString(),
              requestId,
            },
          ];
    });

    try {
      const res = await api.sendChat(text, { requestId, context: activeCtx });
      if (activeCtx) onClearDraftContext?.();
      const returnedCards = res.cards || [];

      // P0: 若本轮包含 update_bill 改账且返回了 prevAmount，同步原地更新历史对话里的原账单卡片并显示变化提示！
      const billUpdates = returnedCards.filter(
        (c) => c.type === 'bill' && Number(c.data.id) > 0 && c.data.prevAmount !== undefined && c.data.prevAmount !== null,
      );
      if (billUpdates.length > 0) {
        billUpdates.forEach((upd) => {
          const id = Number(upd.data.id);
          const prevAmt = Number(upd.data.prevAmount);
          const nextAmt = upd.data.amount !== null && upd.data.amount !== undefined ? Number(upd.data.amount) : null;
          patchCardInMessages(
            (c) => c.type === 'bill' && Number(c.data.id) === id,
            (c) => ({
              ...c,
              title: upd.title,
              subtitle: upd.subtitle,
              statusTag:
                nextAmt !== null && prevAmt !== nextAmt
                  ? `¥${prevAmt.toFixed(2)} → ¥${nextAmt.toFixed(2)} · 已改`
                  : upd.statusTag,
              data: { ...c.data, ...upd.data },
            }),
          );
        });
      }

      setMessages((prev) => [
        ...prev.map((m) =>
          m.id === tempUserId && res.userMessageId && res.userMessageId > 0
            ? { ...m, id: res.userMessageId }
            : m,
        ),
        {
          id: res.messageId || tempUserId + 1,
          sessionDate: buildClientTime().date,
          role: 'assistant',
          content: res.reply,
          cards: returnedCards,
          createdAt: new Date().toISOString(),
          requestId: res.requestId || requestId,
          requestStatus: res.status,
          actions: res.actions,
        },
      ]);
      if (res.baseline) {
        setBaseline(res.baseline);
      } else {
        api
          .getBaseline()
          .then((b) => setBaseline(b.baseline))
          .catch(() => undefined);
      }
      onDataMutated();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : '网络开了小差，请重试';
      // 网络断开时先核实服务端是否已受理，避免盲目重复写入（U02）
      try {
        const check = await api.getRequestStatus(requestId);
        if (check.result) {
          setMessages((prev) => [
            ...prev,
            {
              id: check.result!.cards ? tempUserId + 1 : tempUserId + 2,
              sessionDate: buildClientTime().date,
              role: 'assistant',
              content: check.result!.reply,
              cards: check.result!.cards || [],
              createdAt: new Date().toISOString(),
              requestId,
              requestStatus: check.result!.status,
              actions: check.result!.actions,
            },
          ]);
          onDataMutated();
          return;
        }
      } catch {
        // 服务端确实未收到或仍无网络，保留同 requestId 供安全重试
      }
      setMessages((prev) => [
        ...prev,
        {
          id: tempUserId + 2,
          sessionDate: buildClientTime().date,
          role: 'assistant',
          content: errMsg,
          cards: [],
          createdAt: new Date().toISOString(),
          failed: true,
          retryPrompt: text,
          requestId,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleRetryPartial = async (msg: ChatMessageItem) => {
    if (!msg.requestId || sending) return;
    setSending(true);
    try {
      const failedIds = (msg.actions || [])
        .filter((a) => a.status === 'failed' && a.retryable)
        .map((a) => a.actionId);
      const res = await api.retryRequest(msg.requestId, failedIds.length > 0 ? failedIds : undefined);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id
            ? {
                ...m,
                content: res.reply,
                cards: res.cards || m.cards,
                requestStatus: res.status,
                actions: res.actions,
              }
            : m,
        ),
      );
      onDataMutated();
      onToast(res.status === 'succeeded' ? '已完成剩余操作' : '仍有部分待处理');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '重试失败');
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    if (pendingCommand && !sending) {
      const cmd = pendingCommand;
      onConsumePendingCommand();
      sendText(cmd);
    }
  }, [pendingCommand, sending]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    sendText(input);
  };

  const patchCardInMessages = (predicate: (c: AgentCard) => boolean, updater: (c: AgentCard) => AgentCard) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.cards && m.cards.length > 0
          ? { ...m, cards: m.cards.map((c) => (predicate(c) ? updater(c) : c)) }
          : m,
      ),
    );
  };

  const markCardDeleted = (entity: 'bill' | 'todo' | 'note' | 'task', id: number) => {
    patchCardInMessages(
      (c) => {
        if (entity === 'bill') return c.type === 'bill' && Number(c.data.id) === id;
        if (entity === 'note') return (c.type === 'note' || c.type === 'reminder') && Number(c.data.id) === id;
        if (entity === 'task') return c.type === 'task_card' && Number(c.data.id) === id;
        return false;
      },
      (c) => ({
        ...c,
        statusTag: '已删除',
        badgeColor: 'slate',
        data: { ...c.data, deleted: true },
      }),
    );
  };

  const handleToggleChatTodo = async (todoId: number) => {
    const res = await api.toggleTodo(todoId);
    onToast(res.status === 'completed' ? '已完成' : '已取消完成');
    onDataMutated();
  };

  // 仅在最近 8 轮用户消息下方展示「复制 + 回溯」按钮
  const recentUserMsgIds = useMemo(() => {
    const userMsgs = messages.filter((m) => m.role === 'user');
    return new Set(userMsgs.slice(-8).map((m) => m.id));
  }, [messages]);

  const handleCopyMessage = async (msgId: number, content: string) => {
    const ok = await copyTextSafe(content);
    if (ok) {
      setCopiedMsgId(msgId);
      onToast('已复制');
      setTimeout(() => {
        setCopiedMsgId((cur) => (cur === msgId ? null : cur));
      }, 1600);
    } else {
      onToast('复制失败，请长按手动选择');
    }
  };

  const handleOpenRollback = async (msgId: number) => {
    if (sending || previewLoadingId !== null) return;
    setPreviewLoadingId(msgId);
    try {
      const preview = await api.previewRollback(msgId);
      setRollbackPreview(preview);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载回溯预览失败');
    } finally {
      setPreviewLoadingId(null);
    }
  };

  const handleConfirmRollback = async () => {
    if (!rollbackPreview || rollingBack) return;
    setRollingBack(true);
    const targetId = rollbackPreview.targetMessageId;
    try {
      const res = await api.executeRollback(targetId);
      if (Array.isArray(res.remindersToCancel)) {
        res.remindersToCancel.forEach((rid) => cancelStrongReminder(rid).catch(() => undefined));
      }
      setMessages((prev) => prev.filter((m) => m.id < targetId));
      setInput(res.restoredText || '');
      setRollbackPreview(null);
      api
        .getBaseline()
        .then((b) => setBaseline(b.baseline))
        .catch(() => undefined);
      onDataMutated();
      onToast(
        res.warnings && res.warnings.length > 0
          ? `已回溯 ${res.revertedRounds} 轮（部分旧修改保留原值）`
          : `已回溯 ${res.revertedRounds} 轮，原消息已放回输入框`,
      );
      setTimeout(() => textareaRef.current?.focus(), 80);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '回溯失败，请重试');
    } finally {
      setRollingBack(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#F8F9FB]">
      {/* 顶栏：Stitch v6 取消底部栏，右侧放置 日历/看板/小熊 3D 黏土快捷入口 */}
      <header className="shrink-0 bg-[#F8F9FB]/92 backdrop-blur safe-pt z-10 border-b border-[#F1F4F9]/80">
        <div className="w-full max-w-5xl mx-auto px-4 lg:px-8 py-2 lg:py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <div className="lg:hidden shrink-0">
              <ClayIcon name="mascot" size={38} />
            </div>
            <div className="flex items-baseline gap-2.5 min-w-0">
              <h1 className="text-[20px] font-bold text-[#1E293B] tracking-tight truncate leading-none">
                灵感
              </h1>
              <p className="hidden lg:inline text-xs text-[#5B677B] tabular-nums">
                今日 ¥{baseline.todayExpense.toFixed(2)} · 本月 ¥{baseline.monthExpense.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setInput('');
              onClearDraftContext?.();
              textareaRef.current?.focus();
            }}
            aria-label="快速输入"
            title="聚焦输入框"
            className="hidden lg:inline-flex items-center justify-center w-9 h-9 rounded-full bg-white border border-[#E8ECF2] text-[#5B677B] hover:text-[#1E293B] shadow-xs transition-colors"
          >
            <Plus className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1 relative lg:hidden">
            <button
              type="button"
              onClick={() => onNavigateTab?.('schedule')}
              className="inline-flex items-center justify-center w-10 h-10 rounded-2xl hover:bg-white/80 active:scale-95 transition"
              aria-label="日程"
              title="日程"
            >
              <ClayIcon name="schedule" size={30} />
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab?.('report')}
              className="inline-flex items-center justify-center w-10 h-10 rounded-2xl hover:bg-white/80 active:scale-95 transition"
              aria-label="看板"
              title="看板"
            >
              <ClayIcon name="dashboard" size={30} />
            </button>

            <button
              type="button"
              onClick={() => setAccountMenuOpen(true)}
              className="relative inline-flex items-center justify-center w-10 h-10 rounded-2xl hover:bg-white/80 active:scale-95 transition"
              aria-label="个人中心"
              title="个人中心"
            >
              <ClayIcon name="avatar" size={30} />
              {dueReminders.length > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#D83D3D] ring-2 ring-[#F8F9FB]" />
              )}
              {dueReminders.length === 0 && hasApkUpdate && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#0C875E] ring-2 ring-[#F8F9FB]" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* 对话与记录流 */}
      <div ref={scrollBoxRef} className="flex-1 overflow-y-auto py-3">
        <div className="w-full max-w-5xl mx-auto px-4 lg:px-8 space-y-4 h-full">
        {loadingInit ? (
          <div className="py-16 text-center text-xs text-[#94A3B8]">加载中…</div>
        ) : messages.length === 0 ? (
          <div className="min-h-full flex flex-col items-center justify-center py-4 max-w-md mx-auto">
            <ClayIcon name="mascot" size={168} alt="AI 随手记吉祥物" />
            <h2 className="text-[22px] font-bold text-[#1E293B] tracking-tight mt-2 mb-6">说点什么</h2>
            <div className="w-full grid grid-cols-2 gap-3">
              {QUICK_PROMPT_CARDS.map((card) => (
                <button
                  key={card.tag}
                  type="button"
                  onClick={() => {
                    setInput(card.prompt);
                    textareaRef.current?.focus();
                  }}
                  className="text-left rounded-3xl bg-white border border-[#F1F4F9] hover:border-[#F5C431]/60 p-4 shadow-[0_4px_16px_rgba(30,41,59,0.04)] active:scale-95 transition space-y-2.5"
                >
                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold ${card.tagClass}`}>
                    <ClayIcon name={card.clay} size={18} />
                    <span>{card.tag}</span>
                  </span>
                  <div className="text-[14px] font-semibold text-[#1E293B] leading-snug">{card.label}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {hasMore && (
              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={handleLoadOlder}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white border border-[#E8ECF2] text-xs text-[#5B677B] shadow-xs active:scale-95 transition disabled:opacity-50"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                  {loadingMore ? '加载中…' : '查看更早记录'}
                </button>
              </div>
            )}

            {messages.map((m, idx) => {
              const prevDate = idx > 0 ? messages[idx - 1].sessionDate : '';
              const showDateDivider = m.sessionDate && m.sessionDate !== prevDate;
              return (
                <Fragment key={m.id}>
                  {showDateDivider && (
                    <div className="flex justify-center">
                      <span className="px-3 py-0.5 rounded-full bg-[#F1F4F9] text-[11px] font-medium text-[#5B677B] tabular-nums">
                        {formatDateDivider(m.sessionDate, ct.date)}
                      </span>
                    </div>
                  )}
                  <div className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-stretch'}`}>
                    {(() => {
                      const hasCards = m.role === 'assistant' && m.cards && m.cards.length > 0;
                      const hideDuplicateBubble =
                        hasCards &&
                        !m.failed &&
                        m.requestStatus !== 'partial' &&
                        m.requestStatus !== 'incomplete' &&
                        isPureWriteConfirmation(m.content, m.cards);
                      const isComposite =
                        hasCards &&
                        countActionableCards(m.cards) >= 2 &&
                        !m.cards.some((c) => c.type === 'stats' || c.type === 'export');

                      return (
                        <>
                          {!hideDuplicateBubble && (
                            <div
                              style={{ WebkitTouchCallout: 'default', WebkitUserSelect: 'text', userSelect: 'text' }}
                              className={
                                m.role === 'user'
                                  ? 'bubble-user max-w-[85%] lg:max-w-[70%] bg-[#F5C431] text-[#1E293B] rounded-2xl rounded-tr-md px-4 py-2.5 text-[15px] font-medium leading-relaxed whitespace-pre-wrap break-words shadow-xs select-text'
                                  : m.failed
                                    ? 'bubble-assistant bg-[#FEF2F2] text-[#D83D3D] border border-[#FECACA] rounded-2xl px-4 py-3 text-sm leading-relaxed select-text break-words'
                                    : 'bubble-assistant bg-white text-[#1E293B] border border-[#E8ECF2] rounded-2xl p-4 shadow-xs select-text break-words'
                              }
                            >
                              {m.role === 'assistant' && !m.failed ? <MarkdownText content={m.content} /> : m.content}
                              {m.failed && m.retryPrompt && (
                                <div className="mt-2.5 pt-2.5 border-t border-[#FECACA] flex items-center gap-2.5">
                                  <button
                                    type="button"
                                    disabled={sending}
                                    onClick={() => sendText(m.retryPrompt!, m.id, m.requestId)}
                                    className="inline-flex items-center gap-1 text-xs font-bold px-3.5 py-1.5 rounded-full bg-[#D83D3D] text-white active:scale-95 transition disabled:opacity-50"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    重试
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setInput(m.retryPrompt!);
                                      textareaRef.current?.focus();
                                    }}
                                    className="text-xs font-medium text-[#B91C1C] underline"
                                  >
                                    改写内容
                                  </button>
                                </div>
                              )}
                              {!m.failed && m.requestStatus === 'partial' && m.requestId && (
                                <div className="mt-2.5 pt-2.5 border-t border-[#F1F4F9] flex items-center justify-between gap-2">
                                  <span className="text-xs text-[#D83D3D] font-medium">
                                    {(m.actions || []).filter((a) => a.status === 'failed').length} 项未能识别
                                  </span>
                                  <button
                                    type="button"
                                    disabled={sending}
                                    onClick={() => handleRetryPartial(m)}
                                    className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1 rounded-full bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA] active:scale-95 transition disabled:opacity-50"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    重试
                                  </button>
                                </div>
                              )}
                              {!m.failed && m.requestStatus === 'incomplete' && (
                                <div className="mt-2 text-xs text-[#A56A07]">本批因内容过长未写入，请拆分后继续发送。</div>
                              )}
                            </div>
                          )}

                          {m.role === 'user' && recentUserMsgIds.has(m.id) && (
                            <div className="mt-1 flex items-center gap-1 pr-0.5 select-none">
                              <button
                                type="button"
                                onClick={() => handleCopyMessage(m.id, m.content)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium text-[#5B677B] hover:text-[#1E293B] hover:bg-[#E8ECF2]/70 active:scale-95 transition"
                                aria-label="复制消息"
                                title="复制"
                              >
                                {copiedMsgId === m.id ? (
                                  <Check className="w-3 h-3 text-[#0C875E] stroke-[2.5]" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>{copiedMsgId === m.id ? '已复制' : '复制'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={sending || previewLoadingId !== null}
                                onClick={() => handleOpenRollback(m.id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium text-[#5B677B] hover:text-[#D83D3D] hover:bg-[#FEF2F2] active:scale-95 transition disabled:opacity-40"
                                aria-label="回溯到此处"
                                title="撤回并重新编辑"
                              >
                                {previewLoadingId === m.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Undo2 className="w-3 h-3" />
                                )}
                                <span>撤回</span>
                              </button>
                            </div>
                          )}

                          {hasCards && (
                            <div className={hideDuplicateBubble ? 'w-full' : 'w-full mt-2'}>
                              {isComposite ? (
                                <CompositeResultCard
                                  cards={m.cards}
                                  onEditBill={setEditingBill}
                                  onEditTodo={setEditingTodo}
                                  onEditNote={setEditingNote}
                                  onEditTaskCard={setEditingTaskCard}
                                  onToggleTodo={handleToggleChatTodo}
                                />
                              ) : (
                                m.cards.map((card, cIdx) => (
                                  <AgentCardView
                                    key={cIdx}
                                    card={card}
                                    api={api}
                                    onEditBill={setEditingBill}
                                    onEditTodo={setEditingTodo}
                                    onEditNote={setEditingNote}
                                    onEditTaskCard={setEditingTaskCard}
                                    onToggleTodo={handleToggleChatTodo}
                                    onUnauthorized={onUnauthorized}
                                    onToast={onToast}
                                  />
                                ))
                              )}
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </Fragment>
              );
            })}
          </>
        )}

        {sending && (
          <div className="flex items-start">
            <div className="inline-flex items-center gap-2 rounded-2xl bg-white border border-[#E8ECF2] px-4 py-3 text-xs text-[#5B677B] shadow-xs">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F5C431]" />
              正在处理…
            </div>
          </div>
        )}
        <div ref={bottomRef} className="h-2" />
        </div>
      </div>

      {/* 自适应圆角输入栏：取消底部导航后增加 safe-pb 避让系统手势条 */}
      <form onSubmit={handleSubmit} className="shrink-0 bg-[#F8F9FB] pt-2 pb-2 safe-pb lg:pb-5">
        <div className="w-full max-w-5xl mx-auto px-4 lg:px-8">
          <div
            className={`bg-white border border-[#E8ECF2] focus-within:border-[#F5C431] pl-4 pr-1.5 lg:pl-5 lg:pr-2 py-1.5 shadow-sm flex items-end gap-2 transition-colors overflow-hidden ${
              inputMultiline ? 'rounded-2xl' : 'rounded-full'
            }`}
          >
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onCompositionStart={() => {
                composingRef.current = true;
              }}
              onCompositionEnd={() => {
                composingRef.current = false;
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !composingRef.current && !e.nativeEvent.isComposing && !isTouchDevice()) {
                  e.preventDefault();
                  sendText(input);
                }
              }}
              placeholder=""
              className="flex-1 min-w-0 w-full bg-transparent resize-none text-[15px] text-[#1E293B] focus:outline-none max-h-[74px] overflow-y-auto overflow-x-hidden break-all py-1 leading-[22px]"
            />
            <button
              type="submit"
              disabled={!input.trim() || sending}
              className="w-9 h-9 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] flex items-center justify-center shrink-0 mb-[1px] disabled:bg-[#F5C431]/75 disabled:text-[#1E293B]/45 active:scale-95 transition"
              aria-label="发送"
            >
              <ArrowUp className="w-4 h-4 stroke-[2.5]" />
            </button>
          </div>
        </div>
      </form>

      {/* 独立全屏个人中心与提醒页（Stitch v2 09） */}
      <ProfilePage
        open={accountMenuOpen}
        username={username}
        baseline={baseline}
        dueReminders={dueReminders}
        hasApkUpdate={hasApkUpdate}
        onClose={() => setAccountMenuOpen(false)}
        onOpenReminders={onOpenReminders}
        onCompleteReminder={onCompleteReminder}
        onOpenAppUpdate={() => onOpenAppUpdate?.()}
        onOpenReminderSettings={onOpenReminderSettings}
        onRequestLogout={() => setLogoutConfirmOpen(true)}
      />

      {/* 回溯二次确认弹窗（Stitch v2 21 · #02） */}
      {rollbackPreview && (
        <div
          onClick={() => !rollingBack && setRollbackPreview(null)}
          className="fixed inset-0 z-[90] bg-[#1E293B]/35 backdrop-blur-[2px] flex items-center justify-center p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-white border border-[#E8ECF2] p-6 shadow-2xl space-y-4"
          >
            <div className="text-center space-y-2">
              <div className="w-12 h-12 rounded-full bg-[#FEF7DC] text-[#A56A07] flex items-center justify-center mx-auto">
                <Undo2 className="w-5 h-5" />
              </div>
              <div className="text-[17px] font-bold text-[#1E293B]">回溯到此处？</div>
              <p className="text-xs text-[#5B677B] leading-relaxed">
                将撤回自身及之后共 <strong className="text-[#1E293B]">{rollbackPreview.roundCount} 轮</strong>对话与记录
              </p>
            </div>

            <div className="rounded-2xl bg-[#F8F9FB] border border-[#E8ECF2] p-3.5 text-xs space-y-1.5">
              <div className="text-[#5B677B] line-clamp-2">“{rollbackPreview.targetContent}”</div>
              <div className="pt-1.5 border-t border-[#E8ECF2] space-y-1 text-[#1E293B]">
                {(() => {
                  const items = formatRollbackSummaryItems(rollbackPreview.summary);
                  if (items.length === 0) {
                    return <div className="text-[#5B677B]">仅撤回对话记录，无数据库写入需要撤销。</div>;
                  }
                  return items.map((line) => (
                    <div key={line} className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#F5C431] shrink-0" />
                      <span>{line}</span>
                    </div>
                  ));
                })()}
              </div>
            </div>

            {rollbackPreview.summary.warnings.length > 0 && (
              <div className="rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 text-[11px] text-[#B45309] leading-relaxed">
                {rollbackPreview.summary.warnings.join(' ')}
              </div>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={rollingBack}
                onClick={() => setRollbackPreview(null)}
                className="flex-1 py-2.5 rounded-full bg-[#F1F4F9] text-[#1E293B] text-sm font-semibold hover:bg-[#E2E8F0] transition disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={rollingBack}
                onClick={handleConfirmRollback}
                className="flex-1 py-2.5 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] text-sm font-bold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition disabled:opacity-60"
              >
                {rollingBack && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {rollingBack ? '回溯中…' : '确认'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 退出登录二次确认弹窗（Stitch v2 21 · #03） */}
      {logoutConfirmOpen && (
        <div
          onClick={() => setLogoutConfirmOpen(false)}
          className="fixed inset-0 z-[90] bg-[#1E293B]/35 backdrop-blur-[2px] flex items-center justify-center p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-3xl bg-white border border-[#E8ECF2] p-6 shadow-2xl text-center space-y-5"
          >
            <div className="w-12 h-12 rounded-full bg-[#FEF2F2] text-[#D83D3D] flex items-center justify-center mx-auto">
              <LogOut className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[17px] font-bold text-[#1E293B]">退出登录？</div>
              <p className="text-xs text-[#5B677B] mt-1.5">本地未同步数据将保留，云端数据不会丢失</p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setLogoutConfirmOpen(false)}
                className="flex-1 py-2.5 rounded-full bg-[#F1F4F9] text-[#1E293B] text-sm font-semibold hover:bg-[#E2E8F0] transition"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  setLogoutConfirmOpen(false);
                  onLogout();
                }}
                className="flex-1 py-2.5 rounded-full bg-[#D83D3D] hover:bg-[#B91C1C] text-white text-sm font-bold transition"
              >
                退出
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 对话结果卡片原地轻编辑抽屉 */}
      <BillEditDrawer
        bill={editingBill}
        api={api}
        onClose={() => setEditingBill(null)}
        onSaved={(updated) => {
          if (updated) {
            patchCardInMessages(
              (c) => c.type === 'bill' && Number(c.data.id) === updated.id,
              (c) => ({
                ...c,
                title: `${updated.major_category} · ${updated.minor_category}`,
                subtitle: `${updated.bill_date} · ${updated.note || '无备注'}`,
                statusTag:
                  updated.amount !== null
                    ? `${updated.flow_type === 'income' ? '收入' : '支出'} ¥${updated.amount.toFixed(2)}`
                    : '待补金额',
                badgeColor: updated.amount === null ? 'rose' : updated.flow_type === 'income' ? 'emerald' : 'amber',
                data: {
                  ...c.data,
                  flowType: updated.flow_type,
                  majorCategory: updated.major_category,
                  minorCategory: updated.minor_category,
                  amount: updated.amount,
                  billDate: updated.bill_date,
                  note: updated.note,
                  tags: updated.tags ? updated.tags.split(',').filter(Boolean) : [],
                },
              }),
            );
          }
          onDataMutated();
        }}
        onDeleted={(entity, id, label) => {
          markCardDeleted(entity, id);
          onDeleted(entity, id, label);
        }}
        onToast={onToast}
      />

      <TodoEditDrawer
        todo={editingTodo}
        api={api}
        onClose={() => setEditingTodo(null)}
        onSaved={(updated) => {
          if (updated) {
            patchCardInMessages(
              (c) => c.type === 'todo' && Array.isArray(c.data.items),
              (c) => ({
                ...c,
                data: {
                  ...c.data,
                  items: (c.data.items as Array<{ id: number; title: string; todoDate?: string }>).map((it) =>
                    it.id === updated.id ? { ...it, title: updated.title, todoDate: updated.todo_date } : it,
                  ),
                },
              }),
            );
          }
          onDataMutated();
        }}
        onDeleted={(entity, id, label) => {
          patchCardInMessages(
            (c) => c.type === 'todo' && Array.isArray(c.data.items),
            (c) => ({
              ...c,
              data: {
                ...c.data,
                items: (c.data.items as Array<{ id: number }>).filter((it) => it.id !== id),
              },
            }),
          );
          onDeleted(entity, id, label);
        }}
        onToast={onToast}
      />

      <NoteEditDrawer
        note={editingNote}
        api={api}
        onClose={() => setEditingNote(null)}
        onSaved={(updated) => {
          if (updated) {
            patchCardInMessages(
              (c) => (c.type === 'note' || c.type === 'reminder') && Number(c.data.id) === updated.id,
              (c) => ({
                ...c,
                type: updated.note_type === 'reminder' ? 'reminder' : 'note',
                title: updated.content,
                subtitle: updated.remind_at || updated.target_date,
                statusTag:
                  updated.note_type === 'reminder'
                    ? updated.reminder_status === 'done'
                      ? '已提醒'
                      : '提醒'
                    : '记事',
                badgeColor:
                  updated.note_type === 'reminder'
                    ? updated.reminder_status === 'done'
                      ? 'emerald'
                      : 'amber'
                    : 'slate',
                data: {
                  ...c.data,
                  noteType: updated.note_type,
                  targetDate: updated.target_date,
                  remindAt: updated.remind_at,
                  content: updated.content,
                  reminderStatus: updated.reminder_status,
                  tags: updated.tags ? updated.tags.split(',').filter(Boolean) : [],
                },
              }),
            );
          }
          onDataMutated();
        }}
        onDeleted={(entity, id, label) => {
          markCardDeleted(entity, id);
          onDeleted(entity, id, label);
        }}
        onToast={onToast}
      />

      <TaskCardEditDrawer
        card={editingTaskCard}
        api={api}
        onClose={() => setEditingTaskCard(null)}
        onSaved={(updated) => {
          if (updated) {
            patchCardInMessages(
              (c) => c.type === 'task_card' && Number(c.data.id) === updated.id,
              (c) => ({
                ...c,
                title: updated.name,
                subtitle: `${cycleUnit(updated.cycle_type)} ${updated.target_count} 次${updated.description ? ` · ${updated.description}` : ''}`,
                statusTag: updated.status === 'archived' ? '已归档' : `${cycleUnit(updated.cycle_type)}${updated.target_count}次`,
                badgeColor: updated.status === 'archived' ? 'slate' : 'amber',
                data: {
                  ...c.data,
                  name: updated.name,
                  description: updated.description,
                  cycleType: updated.cycle_type,
                  targetCount: updated.target_count,
                  status: updated.status,
                  tags: updated.tags ? updated.tags.split(',').filter(Boolean) : [],
                },
              }),
            );
          }
          onDataMutated();
        }}
        onDeleted={(entity, id, label) => {
          markCardDeleted(entity, id);
          onDeleted(entity, id, label);
        }}
        onToast={onToast}
      />
    </div>
  );
}
