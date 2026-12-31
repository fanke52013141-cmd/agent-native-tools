import { FormEvent, Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowUp, Bell, BellRing, Check, ChevronUp, Copy, Loader2, LogOut, Plus, RotateCcw, User } from 'lucide-react';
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
import { BrandMark } from '../components/Pickers';
import { AgentCard, ApiClient, buildClientTime, ChatContextHint, ChatMessageItem, DueReminder } from '../lib/api';
import { cancelStrongReminder, isAndroidNative } from '../lib/strongReminders';

const QUICK_EXAMPLES = [
  '早上吃了一个包子花了5块',
  '买青菜和鸡蛋花了42.5',
  '明天9点提醒我交房租',
  '建个每周健身3次的任务卡',
  '搜一下我最近买咖啡花了多少钱',
  '分析一下本月的消费情况',
];

function isPureWriteConfirmation(content: string, cards: AgentCard[]): boolean {
  if (!cards || cards.length === 0) return false;
  const hasAnalysisOrStats = cards.some((c) => c.type === 'stats' || c.type === 'export');
  if (hasAnalysisOrStats) return false;
  const lines = content.split('\n').map((s) => s.trim()).filter(Boolean);
  if (lines.length === 0) return true;
  return lines.every((l) =>
    /^(已记下|已记录|已更新|已删除|已添加到|提醒已设|任务卡已创建|已打卡|已勾选|已改回|已顺延|已归档|已恢复|已转为|【)/.test(l),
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
  if (s.notesCreated) parts.push(`删除新增记事/提醒 ${s.notesCreated} 条`);
  if (s.notesModified) parts.push(`还原记事/提醒 ${s.notesModified} 条`);
  if (s.notesDeleted) parts.push(`恢复已删记事/提醒 ${s.notesDeleted} 条`);
  if (s.tasksCreated) parts.push(`删除新建任务卡 ${s.tasksCreated} 张`);
  if (s.tasksModified) parts.push(`还原任务卡修改 ${s.tasksModified} 张`);
  if (s.tasksDeleted) parts.push(`恢复已删任务卡 ${s.tasksDeleted} 张`);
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
  pendingCommand: string | null;
  draftPrefill: string | null;
  draftContext?: ChatContextHint | null;
  onConsumePendingCommand: () => void;
  onConsumeDraftPrefill: () => void;
  onClearDraftContext?: () => void;
  onOpenReminders: () => void;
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
  pendingCommand,
  draftPrefill,
  draftContext,
  onConsumePendingCommand,
  onConsumeDraftPrefill,
  onClearDraftContext,
  onOpenReminders,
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
    // 精确控制最多 3 行高度（22px * 3 + 12px 内边距 ≈ 78px），超出后内部滚动避免切边或撑爆
    const nextH = Math.min(el.scrollHeight, 78);
    el.style.height = `${Math.max(36, nextH)}px`;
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
    <div className="flex flex-col h-full bg-[#f8fafc]">
      {/* 顶栏：统一三页紧凑精致高度与字号 */}
      <header className="shrink-0 bg-[#f8fafc]/90 backdrop-blur border-b border-[#f1f5f9] safe-pt z-10">
        <div className="w-full max-w-5xl mx-auto px-4 lg:px-8 py-2.5 lg:py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <div className="lg:hidden shrink-0">
              <BrandMark size={26} />
            </div>
            <div className="min-w-0">
              <h1 className="text-[19px] font-bold text-[#0f172a] tracking-tight truncate leading-none">
                <span className="lg:hidden">助手</span>
                <span className="hidden lg:inline">助手</span>
              </h1>
              <p className="hidden lg:block text-[11px] text-[#475569] leading-tight mt-1 tabular-nums">
                今日支出 ¥{baseline.todayExpense.toFixed(2)} · 本月 ¥{baseline.monthExpense.toFixed(2)}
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
            className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-full bg-white border border-[#f1f5f9] text-[#475569] hover:text-[#0f172a] shadow-xs transition-colors"
          >
            <Plus className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1.5 relative lg:hidden">
          <button
            type="button"
            onClick={onOpenReminders}
            className="relative inline-flex items-center justify-center w-8 h-8 rounded-full bg-white border border-[#f1f5f9] hover:bg-[#f1f5f9] text-[#475569] hover:text-[#0f172a] shadow-xs transition-colors"
            aria-label="提醒通知"
          >
            <Bell className="w-4 h-4" />
            {dueReminders.length > 0 && (
              <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[#ef4444]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setAccountMenuOpen((v) => !v)}
            className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-white border border-[#f1f5f9] hover:bg-[#f1f5f9] text-[#475569] hover:text-[#0f172a] shadow-xs transition-colors"
            aria-label="个人中心"
          >
            <User className="w-4 h-4" />
          </button>

          {accountMenuOpen && (
            <>
              <div onClick={() => setAccountMenuOpen(false)} className="fixed inset-0 z-30" />
              <div className="absolute right-0 top-10 z-40 w-52 rounded-xl bg-white border border-[#e2e8f0] shadow-xl p-2 space-y-1">
                <div className="px-3 py-2 border-b border-[#f1f5f9]">
                  <div className="text-sm font-semibold text-[#0f172a] truncate">{username || '用户'}</div>
                  <div className="text-xs text-[#475569] mt-1 tabular-nums">
                    今日 ¥{baseline.todayExpense.toFixed(2)} · 本月 ¥{baseline.monthExpense.toFixed(2)}
                  </div>
                </div>
                {onOpenAppUpdate && (
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onOpenAppUpdate();
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#f8fafc] text-xs font-semibold text-[#0f172a] flex items-center gap-2"
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5 text-[#059669]" />
                    检查更新
                  </button>
                )}
                {isAndroidNative() && onOpenReminderSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onOpenReminderSettings();
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#f8fafc] text-xs font-semibold text-[#0f172a] flex items-center gap-2"
                  >
                    <BellRing className="w-3.5 h-3.5 text-[#f59e0b]" />
                    系统强提醒设置
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    setLogoutConfirmOpen(true);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#fef2f2] text-xs font-semibold text-[#dc2626] flex items-center gap-2"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  退出登录
                </button>
              </div>
            </>
          )}
        </div>
        </div>
      </header>

      {/* 对话与记录流（与日程/看板统一左右边距与阅读宽度） */}
      <div ref={scrollBoxRef} className="flex-1 overflow-y-auto py-3">
        <div className="w-full max-w-5xl mx-auto px-4 lg:px-8 space-y-4">
        {loadingInit ? (
          <div className="py-16 text-center text-xs text-[#94a3b8]">加载中…</div>
        ) : messages.length === 0 ? (
          <div className="py-4">
            <div className="rounded-xl bg-white border border-[#f1f5f9] p-6 shadow-sm">
              <div className="text-base font-bold text-[#0f172a]">记一笔，或吩咐一件事</div>
              <p className="text-sm text-[#475569] mt-1 leading-relaxed">
                一句话完成记账、记事设提醒、建待办与任务卡；点下方示例填入试试。
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                {QUICK_EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => {
                      setInput(ex);
                      textareaRef.current?.focus();
                    }}
                    className="text-left text-xs px-3 py-1.5 rounded-full bg-[#f8fafc] hover:bg-[#ffd84d]/30 text-[#0f172a] font-medium border border-[#e2e8f0] active:scale-95 transition"
                  >
                    {ex}
                  </button>
                ))}
              </div>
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
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white border border-[#e2e8f0] text-xs text-[#475569] shadow-xs active:scale-95 transition disabled:opacity-50"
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
                      <span className="px-3 py-0.5 rounded-full bg-[#f1f5f9] text-[11px] font-medium text-[#475569] tabular-nums">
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
                                  ? 'bubble-user max-w-[85%] lg:max-w-[70%] bg-[#ffd84d] text-black rounded-2xl px-4 py-2.5 text-[15px] font-medium leading-relaxed whitespace-pre-wrap break-words shadow-xs select-text'
                                  : m.failed
                                    ? 'bubble-assistant bg-[#fef2f2] text-[#dc2626] border border-[#fecaca] rounded-2xl px-4 py-3 text-sm leading-relaxed select-text break-words'
                                    : 'bubble-assistant bg-white text-[#0f172a] border border-[#f1f5f9] rounded-2xl p-4 shadow-xs select-text break-words'
                              }
                            >
                              {m.role === 'assistant' && !m.failed ? <MarkdownText content={m.content} /> : m.content}
                              {m.failed && m.retryPrompt && (
                                <div className="mt-2.5 pt-2.5 border-t border-[#fecaca] flex items-center gap-2.5">
                                  <button
                                    type="button"
                                    disabled={sending}
                                    onClick={() => sendText(m.retryPrompt!, m.id, m.requestId)}
                                    className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full bg-[#ef4444] text-white active:scale-95 transition disabled:opacity-50"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    重试发送
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setInput(m.retryPrompt!);
                                      textareaRef.current?.focus();
                                    }}
                                    className="text-xs font-medium text-[#dc2626] underline"
                                  >
                                    改写内容
                                  </button>
                                </div>
                              )}
                              {!m.failed && m.requestStatus === 'partial' && m.requestId && (
                                <div className="mt-2.5 pt-2.5 border-t border-[#f1f5f9] flex items-center justify-between gap-2">
                                  <span className="text-xs text-[#f59e0b] font-medium">
                                    部分已完成 · {(m.actions || []).filter((a) => a.status === 'failed').length} 项待重试
                                  </span>
                                  <button
                                    type="button"
                                    disabled={sending}
                                    onClick={() => handleRetryPartial(m)}
                                    className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full bg-[#ffd84d] text-black active:scale-95 transition disabled:opacity-50"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    仅重试失败项
                                  </button>
                                </div>
                              )}
                              {!m.failed && m.requestStatus === 'incomplete' && (
                                <div className="mt-2 text-xs text-[#f59e0b]">本批因内容过长未写入，请拆分后继续发送。</div>
                              )}
                            </div>
                          )}

                          {m.role === 'user' && recentUserMsgIds.has(m.id) && (
                            <div className="mt-1 flex items-center gap-1 pr-0.5 select-none">
                              <button
                                type="button"
                                onClick={() => handleCopyMessage(m.id, m.content)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium text-[#64748b] hover:text-[#0f172a] hover:bg-[#e2e8f0]/60 active:scale-95 transition"
                                aria-label="复制消息"
                                title="复制"
                              >
                                {copiedMsgId === m.id ? (
                                  <Check className="w-3 h-3 text-[#059669] stroke-[2.5]" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>{copiedMsgId === m.id ? '已复制' : '复制'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={sending || previewLoadingId !== null}
                                onClick={() => handleOpenRollback(m.id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium text-[#64748b] hover:text-[#dc2626] hover:bg-[#fef2f2] active:scale-95 transition disabled:opacity-40"
                                aria-label="回溯到此处"
                                title="回溯并重新编辑"
                              >
                                {previewLoadingId === m.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <RotateCcw className="w-3 h-3" />
                                )}
                                <span>回溯</span>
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
            <div className="inline-flex items-center gap-2 rounded-xl bg-white border border-[#f1f5f9] px-4 py-3 text-xs text-[#475569] shadow-sm">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#f59e0b]" />
              正在处理…
            </div>
          </div>
        )}
        <div ref={bottomRef} className="h-2" />
        </div>
      </div>

      {/* #10 自适应圆角输入栏：单行胶囊、多行切 rounded-2xl，超 3 行内部滚动，长 URL 强制换行不撑宽 */}
      <form onSubmit={handleSubmit} className="shrink-0 bg-[#f8fafc]/95 backdrop-blur pt-2 pb-3 lg:pb-5 border-t border-[#f1f5f9]/70">
        <div className="w-full max-w-5xl mx-auto px-4 lg:px-8">
          {(() => {
            const isMultiline = input.includes('\n') || input.length > 26;
            return (
              <div
                className={`bg-white border border-[#e2e8f0] focus-within:border-[#0f172a] pl-4 pr-1.5 lg:pl-5 lg:pr-2 py-1.5 shadow-sm flex items-end gap-2 transition-all overflow-hidden ${
                  isMultiline ? 'rounded-2xl' : 'rounded-full'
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
                    // 手机触控端回车默认换行、点击发送提交；桌面端回车提交、Shift+Enter 换行
                    if (e.key === 'Enter' && !e.shiftKey && !composingRef.current && !e.nativeEvent.isComposing && !isTouchDevice()) {
                      e.preventDefault();
                      sendText(input);
                    }
                  }}
                  placeholder=""
                  className="flex-1 min-w-0 w-full bg-transparent resize-none text-[15px] text-[#0f172a] focus:outline-none max-h-[78px] overflow-y-auto overflow-x-hidden break-all py-1.5 leading-[22px]"
                />
                <button
                  type="submit"
                  disabled={!input.trim() || sending}
                  className="w-9 h-9 rounded-full bg-[#ffd84d] hover:bg-[#d9b841] text-black flex items-center justify-center shrink-0 mb-[1px] disabled:bg-[#f1f5f9] disabled:text-[#94a3b8] active:scale-95 transition"
                  aria-label="发送"
                >
                  <ArrowUp className="w-4 h-4 stroke-[2.5]" />
                </button>
              </div>
            );
          })()}
          <p className="hidden lg:block text-center text-[11px] text-[#475569] mt-2">
            Enter 发送 · Shift + Enter 换行
          </p>
        </div>
      </form>

      {/* 回溯二次确认弹窗 */}
      {rollbackPreview && (
        <div
          onClick={() => !rollingBack && setRollbackPreview(null)}
          className="fixed inset-0 z-50 bg-[#0f172a]/35 backdrop-blur-[2px] flex items-center justify-center p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white border border-[#e2e8f0] p-5 shadow-xl space-y-4"
          >
            <div>
              <div className="text-base font-bold text-[#0f172a]">确认回溯到这条消息？</div>
              <p className="text-xs text-[#64748b] mt-1 leading-relaxed">
                将撤销这条消息<strong className="text-[#0f172a]">自身及之后共 {rollbackPreview.roundCount} 轮对话</strong>的全部操作，并将原消息放回输入框供你编辑。
              </p>
            </div>

            <div className="rounded-xl bg-[#f8fafc] border border-[#f1f5f9] p-3 text-xs space-y-1.5">
              <div className="text-[#475569] line-clamp-2">“{rollbackPreview.targetContent}”</div>
              <div className="pt-1.5 border-t border-[#e2e8f0]/70 space-y-1 text-[#0f172a]">
                {(() => {
                  const items = formatRollbackSummaryItems(rollbackPreview.summary);
                  if (items.length === 0) {
                    return <div className="text-[#64748b]">仅撤回对话记录，无数据库写入需要撤销。</div>;
                  }
                  return items.map((line) => (
                    <div key={line} className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#ef4444] shrink-0" />
                      <span>{line}</span>
                    </div>
                  ));
                })()}
              </div>
            </div>

            {rollbackPreview.summary.warnings.length > 0 && (
              <div className="rounded-xl bg-[#fff7ed] border border-[#fed7aa] px-3 py-2 text-[11px] text-[#c2410c] leading-relaxed">
                {rollbackPreview.summary.warnings.join(' ')}
              </div>
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={rollingBack}
                onClick={() => setRollbackPreview(null)}
                className="flex-1 py-2.5 rounded-full bg-[#f1f5f9] text-[#475569] text-xs font-semibold disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={rollingBack}
                onClick={handleConfirmRollback}
                className="flex-1 py-2.5 rounded-full bg-[#ef4444] hover:bg-[#dc2626] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition disabled:opacity-60"
              >
                {rollingBack && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {rollingBack ? '正在回溯…' : '确认回溯'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 退出登录二次确认弹窗 */}
      {logoutConfirmOpen && (
        <div
          onClick={() => setLogoutConfirmOpen(false)}
          className="fixed inset-0 z-50 bg-[#0f172a]/35 backdrop-blur-[2px] flex items-center justify-center p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl bg-white border border-[#e2e8f0] p-6 shadow-xl space-y-4"
          >
            <div>
              <div className="text-base font-bold text-[#0f172a]">确认退出登录？</div>
              <p className="text-xs text-[#475569] mt-1.5">退出后需要重新输入账号密码，云端数据不会丢失。</p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setLogoutConfirmOpen(false)}
                className="flex-1 py-2.5 rounded-full bg-[#f1f5f9] text-[#475569] text-xs font-semibold"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  setLogoutConfirmOpen(false);
                  onLogout();
                }}
                className="flex-1 py-2.5 rounded-full bg-[#ef4444] text-white text-xs font-semibold"
              >
                退出登录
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
