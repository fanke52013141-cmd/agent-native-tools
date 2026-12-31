import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Keyboard } from '@capacitor/keyboard';
import { StatusBar, Style } from '@capacitor/status-bar';
import { ArrowDownToLine, Bell, BarChart3, Calendar, LogOut, MessageCircle, Undo2 } from 'lucide-react';
import { AppUpdateModal } from './components/AppUpdateModal';
import { BrandMark } from './components/Pickers';
import { ReminderModal } from './components/ReminderModal';
import { StrongReminderSettingsModal } from './components/StrongReminderSettingsModal';
import { ApiClient, buildClientTime, ChatContextHint, DueReminder } from './lib/api';
import { fetchLatestAppVersion, getLocalAppInfo, isUpdaterSupported } from './lib/appUpdater';
import { setLoggerAuth } from './lib/logger';
import { syncNativeReminderNotifications } from './lib/notifications';
import { cancelStrongReminder, clearStrongReminderAuth, syncStrongReminderAuth } from './lib/strongReminders';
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
  const [username, setUsername] = useState('');
  const [apiBase, setApiBase] = useState('');
  const [loginNotice, setLoginNotice] = useState('');
  const [activeTab, setActiveTab] = useState<MainTab>('chat');
  const [refreshKey, setRefreshKey] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const [dueReminders, setDueReminders] = useState<DueReminder[]>([]);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [reminderSettingsOpen, setReminderSettingsOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [hasApkUpdate, setHasApkUpdate] = useState(false);
  const [sidebarLogoutOpen, setSidebarLogoutOpen] = useState(false);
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
  const reminderSettingsOpenRef = useRef(reminderSettingsOpen);
  reminderSettingsOpenRef.current = reminderSettingsOpen;
  const updateModalOpenRef = useRef(updateModalOpen);
  updateModalOpenRef.current = updateModalOpen;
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
    clearStrongReminderAuth().catch(() => undefined);
    setToken('');
    setDueReminders([]);
    setReminderModalOpen(false);
    setReminderSettingsOpen(false);
    setActiveTab('chat');
    setLoginNotice('登录状态已过期，请重新登录');
  }, []);

  const handleTokenRenewed = useCallback((newToken: string) => {
    setToken(newToken);
    saveAuthSession(newToken, usernameRef.current || '').catch(() => undefined);
  }, []);

  useEffect(() => {
    loadAuthSession().then((s) => {
      setToken(s.token);
      setUsername(s.username || '');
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
    setLoggerAuth(apiBase, token);
  }, [apiBase, token]);

  useEffect(() => {
    if (!token) return;
    unauthorizedGuardRef.current = false;
    syncStrongReminderAuth(apiBase, token).catch(() => undefined);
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
    if (!token || !apiBase || !isUpdaterSupported()) return;
    Promise.all([getLocalAppInfo(), fetchLatestAppVersion(apiBase)])
      .then(([local, latest]) => {
        if (latest.available && local && latest.versionCode > local.versionCode) {
          setHasApkUpdate(true);
        }
      })
      .catch(() => undefined);
  }, [token, apiBase]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let handle: { remove: () => Promise<void> } | null = null;
    CapApp.addListener('backButton', () => {
      if (updateModalOpenRef.current) {
        setUpdateModalOpen(false);
        return;
      }
      if (reminderSettingsOpenRef.current) {
        setReminderSettingsOpen(false);
        return;
      }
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
      cancelStrongReminder(handledId).catch(() => undefined);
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
    await clearStrongReminderAuth();
    dismissedReminderIdsRef.current.clear();
    setToken('');
    setDueReminders([]);
    setReminderModalOpen(false);
    setReminderSettingsOpen(false);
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

  const navItems: Array<{ id: MainTab; label: string; Icon: typeof MessageCircle }> = [
    { id: 'chat', label: '助手', Icon: MessageCircle },
    { id: 'schedule', label: '日程', Icon: Calendar },
    { id: 'report', label: '看板', Icon: BarChart3 },
  ];

  return (
    <div className="h-full w-full bg-[#f8fafc] flex flex-col lg:flex-row relative overflow-hidden">
      {/* 桌面端固定左侧边栏（>=1024px，对齐 Stitch 优化版） */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col shrink-0 bg-white border-r border-[#f1f5f9] px-5 py-6 justify-between select-none">
        <div className="space-y-8">
          <div className="flex items-center gap-3 px-2">
            <BrandMark size={36} />
            <div className="min-w-0">
              <div className="text-base font-bold text-[#0f172a] tracking-tight leading-tight truncate">AI 随手记</div>
              <div className="text-[11px] text-[#475569] mt-0.5 truncate">智能生活助手</div>
            </div>
          </div>

          <nav className="space-y-1.5" aria-label="主导航">
            {navItems.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`relative w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm transition-all ${
                    active
                      ? 'bg-[#fff8d6] text-[#0f172a] font-bold border border-[#f5e19a]/80 shadow-xs'
                      : 'text-[#475569] hover:bg-[#f8fafc] hover:text-[#0f172a] font-medium border border-transparent'
                  }`}
                >
                  {active && <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-[#f59e0b]" />}
                  <Icon className={`w-[18px] h-[18px] ${active ? 'text-[#d97706] stroke-[2.3]' : 'stroke-[1.8]'}`} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2.5 pt-4 border-t border-[#f1f5f9]">
          <button
            type="button"
            onClick={() => setUpdateModalOpen(true)}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm text-[#475569] hover:bg-[#f8fafc] hover:text-[#0f172a] transition-colors"
          >
            <span className="inline-flex items-center gap-2.5">
              <ArrowDownToLine className="w-[18px] h-[18px]" />
              <span>检查更新</span>
            </span>
            {hasApkUpdate && <span className="w-2 h-2 rounded-full bg-[#10b981]" />}
          </button>

          <button
            type="button"
            onClick={() => {
              if (dueReminders.length === 0) {
                showToast('暂无到期提醒');
              } else {
                setReminderModalOpen(true);
              }
            }}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm text-[#475569] hover:bg-[#f8fafc] hover:text-[#0f172a] transition-colors"
          >
            <span className="inline-flex items-center gap-2.5">
              <Bell className="w-[18px] h-[18px]" />
              <span>到期提醒</span>
            </span>
            {dueReminders.length > 0 && <span className="w-2 h-2 rounded-full bg-[#ef4444]" />}
          </button>

          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#f8fafc] border border-[#f1f5f9]">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#0f172a] truncate">{username || '用户'}</div>
              <div className="text-[11px] text-[#475569]">已登录</div>
            </div>
            <button
              type="button"
              onClick={() => setSidebarLogoutOpen(true)}
              className="w-8 h-8 rounded-full flex items-center justify-center text-[#475569] hover:bg-[#f1f5f9] hover:text-[#dc2626] transition-colors"
              title="退出登录"
              aria-label="退出登录"
            >
              <LogOut className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>
      </aside>

      <main className="flex-1 min-w-0 min-h-0 overflow-hidden bg-[#f8fafc]">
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
            onOpenReminderSettings={() => setReminderSettingsOpen(true)}
            onOpenAppUpdate={() => setUpdateModalOpen(true)}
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
            isActive={activeTab === 'schedule'}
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
            isActive={activeTab === 'report'}
            onRequestAiAnalysis={dispatchCommandToAgent}
            onUnauthorized={handleUnauthorized}
            onDataMutated={handleDataMutated}
            onDeleted={handleDeleted}
            onToast={showToast}
            registerBackHandler={registerReportBack}
          />
        </div>
      </main>

      {/* 移动端底部导航（柔和选中态 + 底部微光指示条） */}
      {!keyboardOpen && (
        <nav className="lg:hidden shrink-0 bg-white/95 backdrop-blur border-t border-[#f1f5f9] grid grid-cols-3 px-4 pt-1.5 safe-pb">
          {navItems.map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className="relative flex flex-col items-center gap-0.5 py-1 transition-all active:scale-95"
              >
                <span
                  className={`w-12 h-7 rounded-xl flex items-center justify-center transition-all ${
                    active ? 'bg-[#fff8d6] text-[#d97706]' : 'text-[#64748b]'
                  }`}
                >
                  <Icon className={`w-[19px] h-[19px] ${active ? 'stroke-[2.3]' : 'stroke-[1.8]'}`} />
                </span>
                <span className={`text-[11px] leading-tight transition-colors ${active ? 'font-bold text-[#0f172a]' : 'font-medium text-[#64748b]'}`}>
                  {label}
                </span>
                {active && <span className="w-4 h-0.5 rounded-full bg-[#ffd84d] mt-0.5" />}
              </button>
            );
          })}
        </nav>
      )}

      {sidebarLogoutOpen && (
        <div
          onClick={() => setSidebarLogoutOpen(false)}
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
                onClick={() => setSidebarLogoutOpen(false)}
                className="flex-1 py-2.5 rounded-full bg-[#f1f5f9] text-[#475569] text-xs font-semibold"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  setSidebarLogoutOpen(false);
                  handleLogout();
                }}
                className="flex-1 py-2.5 rounded-full bg-[#ef4444] text-white text-xs font-semibold"
              >
                退出登录
              </button>
            </div>
          </div>
        </div>
      )}

      <ReminderModal
        api={api}
        reminders={dueReminders}
        open={reminderModalOpen}
        onClose={handleCloseReminderModal}
        onHandled={handleReminderHandled}
        onOpenSettings={() => setReminderSettingsOpen(true)}
      />

      <StrongReminderSettingsModal
        open={reminderSettingsOpen}
        onClose={() => setReminderSettingsOpen(false)}
        onToast={showToast}
      />

      <AppUpdateModal
        open={updateModalOpen}
        apiBase={apiBase}
        onClose={() => setUpdateModalOpen(false)}
        onToast={showToast}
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
