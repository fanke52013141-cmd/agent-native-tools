import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Keyboard } from '@capacitor/keyboard';
import { StatusBar, Style } from '@capacitor/status-bar';
import { BarChart3, Calendar, MessageCircle, Undo2 } from 'lucide-react';
import { ReminderModal } from './components/ReminderModal';
import { ApiClient, buildClientTime, ChatContextHint, DueReminder } from './lib/api';
import { syncNativeReminderNotifications } from './lib/notifications';
import { clearAuthSession, loadAuthSession, saveAuthSession } from './lib/storage';
import { ChatPage } from './pages/ChatPage';
import { LoginPage } from './pages/LoginPage';
import { ReportPage } from './pages/ReportPage';
import { SchedulePage } from './pages/SchedulePage';

type MainTab = 'chat' | 'schedule' | 'report';
type UndoEntity = 'bill' | 'todo' | 'note' | 'task';

interface ToastState {
  id: number;
  message: string;
  undo?: { entity: UndoEntity; id: number };
}

export default function App() {
  const [booted, setBooted] = useState(false);
  const [token, setToken] = useState('');
  const [username, setUsername] = useState('admin');
  const [apiBase, setApiBase] = useState('');
  const [loginNotice, setLoginNotice] = useState('');
  const [activeTab, setActiveTab] = useState<MainTab>('chat');
  const [refreshKey, setRefreshKey] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const [dueReminders, setDueReminders] = useState<DueReminder[]>([]);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [pendingCommand, setPendingCommand] = useState<string | null>(null);
  const [draftPrefill, setDraftPrefill] = useState<string | null>(null);
  const [draftContext, setDraftContext] = useState<ChatContextHint | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissedReminderIdsRef = useRef<Set<number>>(new Set());
  const lastDateRef = useRef(buildClientTime().date);
  const lastBackTapRef = useRef(0);
  const unauthorizedGuardRef = useRef(false);
  const usernameRef = useRef(username);
  usernameRef.current = username;

  const backHandlersRef = useRef<Record<MainTab, () => boolean>>({
    chat: () => false,
    schedule: () => false,
    report: () => false,
  });

  const activeTabRef = useRef<MainTab>(activeTab);
  activeTabRef.current = activeTab;
  const reminderModalOpenRef = useRef(reminderModalOpen);
  reminderModalOpenRef.current = reminderModalOpen;
  const dueRemindersRef = useRef(dueReminders);
  dueRemindersRef.current = dueReminders;

  const showToast = useCallback((message: string, undo?: { entity: UndoEntity; id: number }) => {
    if (!message) return;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    const id = Date.now();
    setToast({ id, message, undo });
    toastTimerRef.current = setTimeout(() => {
      setToast((cur) => (cur && cur.id === id ? null : cur));
    }, undo ? 5200 : 2600);
  }, []);

  const handleUnauthorized = useCallback(() => {
    if (unauthorizedGuardRef.current) return;
    unauthorizedGuardRef.current = true;
    clearAuthSession().catch(() => undefined);
    setToken('');
    setDueReminders([]);
    setReminderModalOpen(false);
    setActiveTab('chat');
    setLoginNotice('登录状态已过期，请重新登录');
  }, []);

  const handleTokenRenewed = useCallback((newToken: string) => {
    setToken(newToken);
    saveAuthSession(newToken, usernameRef.current || 'admin').catch(() => undefined);
  }, []);

  useEffect(() => {
    loadAuthSession().then((s) => {
      setToken(s.token);
      setUsername(s.username || 'admin');
      setApiBase(s.apiBase);
      setBooted(true);
    });
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    StatusBar.setStyle({ style: Style.Light }).catch(() => undefined);
    StatusBar.setBackgroundColor({ color: '#f8fafc' }).catch(() => undefined);

    const subs: Array<{ remove: () => Promise<void> }> = [];
    Keyboard.addListener('keyboardWillShow', () => setKeyboardOpen(true))
      .then((h) => subs.push(h))
      .catch(() => undefined);
    Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true))
      .then((h) => subs.push(h))
      .catch(() => undefined);
    Keyboard.addListener('keyboardWillHide', () => setKeyboardOpen(false))
      .then((h) => subs.push(h))
      .catch(() => undefined);
    Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false))
      .then((h) => subs.push(h))
      .catch(() => undefined);

    return () => {
      subs.forEach((s) => s.remove().catch(() => undefined));
    };
  }, []);

  const api = useMemo(
    () =>
      new ApiClient(apiBase, token, {
        onUnauthorized: handleUnauthorized,
        onTokenRenewed: handleTokenRenewed,
      }),
    [apiBase, token, handleUnauthorized, handleTokenRenewed],
  );

  const fetchDueReminders = useCallback(
    async (autoOpen = false) => {
      if (!token) return;
      try {
        const res = await api.getDueReminders();
        setDueReminders(res.reminders);
        syncNativeReminderNotifications(res.upcomingReminders || []).catch(() => undefined);

        if (autoOpen && res.reminders.length > 0) {
          const hasUnseen = res.reminders.some((r) => !dismissedReminderIdsRef.current.has(r.id));
          if (hasUnseen) {
            setReminderModalOpen(true);
          }
        }
      } catch {
        // 401 已统一处理
      }
    },
    [api, token],
  );

  const checkMidnightAndPoll = useCallback(
    (autoOpen = true) => {
      const nowDate = buildClientTime().date;
      if (nowDate !== lastDateRef.current) {
        lastDateRef.current = nowDate;
        setRefreshKey((k) => k + 1);
      }
      fetchDueReminders(autoOpen);
    },
    [fetchDueReminders],
  );

  useEffect(() => {
    if (!token) return;
    unauthorizedGuardRef.current = false;
    fetchDueReminders(true);

    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        checkMidnightAndPoll(true);
      }
    }, 60_000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkMidnightAndPoll(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    let appStateHandle: { remove: () => Promise<void> } | null = null;
    if (Capacitor.isNativePlatform()) {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          checkMidnightAndPoll(true);
        }
      })
        .then((h) => {
          appStateHandle = h;
        })
        .catch(() => undefined);
    }

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      appStateHandle?.remove().catch(() => undefined);
    };
  }, [token, apiBase, fetchDueReminders, checkMidnightAndPoll]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let handle: { remove: () => Promise<void> } | null = null;
    CapApp.addListener('backButton', () => {
      if (reminderModalOpenRef.current) {
        dueRemindersRef.current.forEach((r) => dismissedReminderIdsRef.current.add(r.id));
        setReminderModalOpen(false);
        return;
      }
      const tabHandler = backHandlersRef.current[activeTabRef.current];
      if (tabHandler && tabHandler()) {
        return;
      }
      if (activeTabRef.current !== 'chat') {
        setActiveTab('chat');
        return;
      }
      const now = Date.now();
      if (now - lastBackTapRef.current < 2000) {
        CapApp.minimizeApp().catch(() => CapApp.exitApp());
      } else {
        lastBackTapRef.current = now;
        showToast('再按一次退出应用');
      }
    })
      .then((h) => {
        handle = h;
      })
      .catch(() => undefined);

    return () => {
      handle?.remove().catch(() => undefined);
    };
  }, [showToast]);

  const makeBackRegistrar = useCallback(
    (tab: MainTab) => (fn: () => boolean) => {
      backHandlersRef.current[tab] = fn;
      return () => {
        if (backHandlersRef.current[tab] === fn) {
          backHandlersRef.current[tab] = () => false;
        }
      };
    },
    [],
  );

  const registerChatBack = useMemo(() => makeBackRegistrar('chat'), [makeBackRegistrar]);
  const registerScheduleBack = useMemo(() => makeBackRegistrar('schedule'), [makeBackRegistrar]);
  const registerReportBack = useMemo(() => makeBackRegistrar('report'), [makeBackRegistrar]);

  const dispatchCommandToAgent = useCallback((commandText: string) => {
    setActiveTab('chat');
    setPendingCommand(commandText);
  }, []);

  const prefillAssistantInput = useCallback((starterText: string, context?: ChatContextHint) => {
    setActiveTab('chat');
    setDraftPrefill(starterText);
    setDraftContext(context || null);
  }, []);

  const handleDataMutated = useCallback(() => {
    setRefreshKey((k) => k + 1);
    fetchDueReminders(false);
  }, [fetchDueReminders]);

  const handleDeleted = useCallback(
    (entity: UndoEntity, id: number, label: string) => {
      showToast(label, { entity, id });
    },
    [showToast],
  );

  const handleUndoDelete = async () => {
    if (!toast?.undo) return;
    const { entity, id } = toast.undo;
    setToast(null);
    try {
      await api.restoreDeleted(entity, id);
      showToast('已撤销删除');
      handleDataMutated();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '撤销失败');
    }
  };

  const handleReminderHandled = (handledId: number, msg: string) => {
    if (handledId > 0) {
      dismissedReminderIdsRef.current.delete(handledId);
      setDueReminders((prev) => {
        const next = prev.filter((r) => r.id !== handledId);
        if (next.length === 0) setReminderModalOpen(false);
        return next;
      });
      showToast(msg);
      handleDataMutated();
    } else {
      showToast(msg);
    }
  };

  const handleCloseReminderModal = () => {
    dueReminders.forEach((r) => dismissedReminderIdsRef.current.add(r.id));
    setReminderModalOpen(false);
  };

  const handleLogout = async () => {
    await clearAuthSession();
    dismissedReminderIdsRef.current.clear();
    setToken('');
    setDueReminders([]);
    setReminderModalOpen(false);
    setLoginNotice('');
    setActiveTab('chat');
  };

  if (!booted) {
    return <div className="h-full flex items-center justify-center text-xs text-[#94a3b8] bg-[#f8fafc]">启动中…</div>;
  }

  if (!token) {
    return (
      <LoginPage
        initialApiBase={apiBase}
        initialUsername={username}
        notice={loginNotice}
        onSuccess={(tk, u, base) => {
          unauthorizedGuardRef.current = false;
          setLoginNotice('');
          setUsername(u);
          setToken(tk);
          setApiBase(base);
        }}
      />
    );
  }

  return (
    <div className="h-full max-w-md mx-auto bg-[#f8fafc] flex flex-col relative shadow-xl shadow-slate-200/70 overflow-hidden">
      <main className="flex-1 min-h-0 overflow-hidden">
        <div className={activeTab === 'chat' ? 'h-full' : 'hidden'}>
          <ChatPage
            api={api}
            username={username}
            refreshKey={refreshKey}
            dueReminders={dueReminders}
            pendingCommand={pendingCommand}
            draftPrefill={draftPrefill}
            draftContext={draftContext}
            onConsumePendingCommand={() => setPendingCommand(null)}
            onConsumeDraftPrefill={() => {
              setDraftPrefill(null);
            }}
            onClearDraftContext={() => setDraftContext(null)}
            onOpenReminders={() => {
              if (dueReminders.length === 0) {
                showToast('暂无到期提醒');
              } else {
                setReminderModalOpen(true);
              }
            }}
            onLogout={handleLogout}
            onUnauthorized={handleUnauthorized}
            onDataMutated={handleDataMutated}
            onDeleted={handleDeleted}
            onToast={showToast}
            registerBackHandler={registerChatBack}
          />
        </div>
        <div className={activeTab === 'schedule' ? 'h-full' : 'hidden'}>
          <SchedulePage
            api={api}
            refreshKey={refreshKey}
            onDataMutated={handleDataMutated}
            onDeleted={handleDeleted}
            onPrefillAssistant={prefillAssistantInput}
            onToast={showToast}
            registerBackHandler={registerScheduleBack}
          />
        </div>
        <div className={activeTab === 'report' ? 'h-full' : 'hidden'}>
          <ReportPage
            api={api}
            refreshKey={refreshKey}
            onRequestAiAnalysis={dispatchCommandToAgent}
            onUnauthorized={handleUnauthorized}
            onDataMutated={handleDataMutated}
            onDeleted={handleDeleted}
            onToast={showToast}
            registerBackHandler={registerReportBack}
          />
        </div>
      </main>

      {/* 对齐 Stitch 优化版纯白底部导航 */}
      {!keyboardOpen && (
        <nav className="shrink-0 bg-white border-t border-[#f1f5f9] grid grid-cols-3 gap-2 px-6 pt-2 safe-pb">
          {[
            { id: 'chat', label: '助手', Icon: MessageCircle },
            { id: 'schedule', label: '日程', Icon: Calendar },
            { id: 'report', label: '看板', Icon: BarChart3 },
          ].map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id as MainTab)}
                className={`flex flex-col items-center gap-1 py-1 transition-colors ${
                  active ? 'text-[#0f172a]' : 'text-[#475569] hover:text-[#0f172a]'
                }`}
              >
                <span
                  className={`px-4 py-1 rounded-full flex items-center justify-center transition-colors ${
                    active ? 'bg-[#ffd84d] text-black' : ''
                  }`}
                >
                  <Icon className={`w-5 h-5 ${active ? 'stroke-[2.2]' : 'stroke-[1.8]'}`} />
                </span>
                <span className={`text-xs ${active ? 'font-semibold' : 'font-normal'}`}>{label}</span>
              </button>
            );
          })}
        </nav>
      )}

      <ReminderModal
        api={api}
        reminders={dueReminders}
        open={reminderModalOpen}
        onClose={handleCloseReminderModal}
        onHandled={handleReminderHandled}
      />

      {toast && (
        <div className="fixed top-[calc(var(--safe-top)+12px)] left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#0f172a]/95 text-white text-xs font-medium shadow-lg max-w-[88vw] flex items-center gap-2.5">
          <span className="truncate">{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={handleUndoDelete}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ffd84d] text-black font-semibold shrink-0 active:scale-95 transition"
            >
              <Undo2 className="w-3 h-3" />
              撤销
            </button>
          )}
        </div>
      )}
    </div>
  );
}
