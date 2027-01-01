import { invalidateViews } from './lib/cache';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Keyboard } from '@capacitor/keyboard';
import { StatusBar, Style } from '@capacitor/status-bar';
import { AppUpdateModal } from './components/AppUpdateModal';
import { NavDestination } from './components/ClayNavBar';
import { BrandMark, ClayIcon, ClayIconName } from './components/Pickers';
import { ReminderModal } from './components/ReminderModal';
import { StrongReminderSettingsModal } from './components/StrongReminderSettingsModal';
import { ApiClient, buildClientTime, ChatContextHint, DueReminder } from './lib/api';
import { clearUserCache } from './lib/cache';
import { fetchLatestAppVersion, getLocalAppInfo, isUpdaterSupported } from './lib/appUpdater';
import { setLoggerAuth } from './lib/logger';
import { syncNativeReminderNotifications } from './lib/notifications';
import { cancelStrongReminder, clearStrongReminderAuth, syncStrongReminderAuth } from './lib/strongReminders';
import { clearAuthSession, loadAuthSession, saveAuthSession } from './lib/storage';
import { ChatPage } from './pages/ChatPage';
import { LoginPage } from './pages/LoginPage';
import { ProfilePage } from './pages/ProfilePage';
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
  useEffect(() => {
    const viewport = window.visualViewport;
    let restingHeight = window.innerHeight;
    const update = () => {
      const editing = document.activeElement?.matches('input,textarea,[contenteditable=true]');
      if (!editing) restingHeight = window.innerHeight;
      const softKeyboard = editing && window.matchMedia('(pointer: coarse)').matches &&
        Math.max(restingHeight, window.innerHeight) - (viewport?.height ?? window.innerHeight) > 100;
      document.documentElement.toggleAttribute('data-keyboard', Boolean(keyboardOpen || softKeyboard));
    };
    update();
    window.addEventListener('resize', update);
    viewport?.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    return () => {
      window.removeEventListener('resize', update);
      viewport?.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
      document.documentElement.removeAttribute('data-keyboard');
    };
  }, [keyboardOpen]);

  const [dueReminders, setDueReminders] = useState<DueReminder[]>([]);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [reminderSettingsOpen, setReminderSettingsOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [hasApkUpdate, setHasApkUpdate] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [baseline, setBaseline] = useState({ todayExpense: 0, weekExpense: 0, monthExpense: 0 });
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
    StatusBar.setBackgroundColor({ color: '#F8F9FB' }).catch(() => undefined);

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
    const effectiveNativeBase = apiBase || (typeof window !== 'undefined' && /^https?:\/\//.test(window.location.origin) ? window.location.origin : '');
    if (effectiveNativeBase) {
      syncStrongReminderAuth(effectiveNativeBase, token).catch(() => undefined);
    }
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
    if (!token || !isUpdaterSupported()) return;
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
      const calendar = document.querySelector<HTMLElement>('[data-date-overlay]');
      if (calendar) { calendar.click(); return; }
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

  const prefillAssistantInput = useCallback((starterText: string, context?: ChatContextHint) => {
    setActiveTab('chat');
    setDraftPrefill(starterText);
    setDraftContext(context || null);
  }, []);

  const handleDataMutated = useCallback(() => {
    invalidateViews(username);
    setRefreshKey((k) => k + 1);
    fetchDueReminders(false);
  }, [fetchDueReminders, username]);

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
    clearUserCache();
    dismissedReminderIdsRef.current.clear();
    setToken('');
    setDueReminders([]);
    setReminderModalOpen(false);
    setReminderSettingsOpen(false);
    setProfileOpen(false);
    setLoginNotice('');
    setActiveTab('chat');
  };

  const navigateTo = (dest: NavDestination) => {
    if (dest === 'profile') {
      setProfileOpen(true);
    } else {
      setProfileOpen(false);
      setActiveTab(dest);
    }
  };

  if (!booted) {
    return <div className="h-full flex items-center justify-center text-xs text-[#94A3B8] bg-[#F8F9FB]">启动中…</div>;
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

  const navItems: Array<{ id: MainTab; label: string; clay: ClayIconName }> = [
    { id: 'chat', label: '灵感', clay: 'mascot' },
    { id: 'schedule', label: '日程', clay: 'schedule' },
    { id: 'report', label: '看板', clay: 'dashboard' },
  ];

  return (
    <div className="h-full w-full bg-[#F8F9FB] flex flex-col lg:flex-row relative overflow-hidden">
      {/* 桌面端固定左侧边栏（Stitch v6：3D 黏土萌系图标 + 小熊账号胶囊） */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col shrink-0 bg-white border-r border-[#E8ECF2] px-4 py-6 justify-between select-none">
        <div className="space-y-8">
          <div className="flex items-center gap-2.5 px-2.5">
            <BrandMark size={34} />
            <div className="text-[16px] font-bold text-[#1E293B] tracking-tight truncate">AI 随手记</div>
          </div>

          <nav className="space-y-1.5" aria-label="主导航">
            {navItems.map(({ id, label, clay }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-full text-sm transition-all ${
                    active
                      ? 'bg-[#F5C431] text-[#1E293B] font-bold shadow-xs'
                      : 'text-[#5B677B] hover:bg-[#F1F4F9] hover:text-[#1E293B] font-medium'
                  }`}
                >
                  <ClayIcon name={clay} size={22} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2 pt-4 border-t border-[#F1F4F9]">
          <button
            type="button"
            onClick={() => {
              if (dueReminders.length === 0) {
                showToast('暂无到期提醒');
              } else {
                setReminderModalOpen(true);
              }
            }}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm text-[#5B677B] hover:bg-[#F8F9FB] hover:text-[#1E293B] transition-colors"
          >
            <span className="inline-flex items-center gap-2.5">
              <ClayIcon name="ui_bell" size={19} />
              <span>到期提醒</span>
            </span>
            {dueReminders.length > 0 && <span className="w-2 h-2 rounded-full bg-[#D83D3D]" />}
          </button>

          <button
            type="button"
            onClick={() => setUpdateModalOpen(true)}
            className="w-full flex items-center justify-between px-3 py-2 rounded-full bg-[#F8F9FB] hover:bg-[#F1F4F9] border border-[#E8ECF2] text-sm text-[#1E293B] transition-colors"
          >
            <span className="inline-flex items-center gap-2.5 min-w-0">
              <ClayIcon name="avatar" size={26} className="rounded-full" />
              <span className="truncate font-semibold text-xs">{username || '用户'}</span>
            </span>
            <span className="inline-flex items-center gap-2 shrink-0">
              {hasApkUpdate && <span className="w-2 h-2 rounded-full bg-[#0C875E]" />}
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  setSidebarLogoutOpen(true);
                }}
                className="inline-flex items-center justify-center rounded-full p-0.5 hover:bg-[#FEE2E2] transition-colors"
                title="退出登录"
              >
                <ClayIcon name="ui_logout" size={18} />
              </span>
            </span>
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 min-h-0 overflow-hidden bg-[#F8F9FB]">
        <div className={activeTab === 'chat' ? 'h-full' : 'hidden'}>
          <ChatPage
            api={api}
            username={username}
            refreshKey={refreshKey}
            dueReminders={dueReminders}
            hasApkUpdate={hasApkUpdate}
            pendingCommand={pendingCommand}
            draftPrefill={draftPrefill}
            draftContext={draftContext}
            onConsumePendingCommand={() => setPendingCommand(null)}
            onConsumeDraftPrefill={() => {
              setDraftPrefill(null);
            }}
            onClearDraftContext={() => setDraftContext(null)}
            onNavigate={navigateTo}
            onBaselineChange={setBaseline}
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
            username={username}
            refreshKey={refreshKey}
            isActive={activeTab === 'schedule'}
            hasReminderDot={dueReminders.length > 0}
            hasUpdateDot={hasApkUpdate}
            onNavigate={navigateTo}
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
            username={username}
            refreshKey={refreshKey}
            isActive={activeTab === 'report'}
            hasReminderDot={dueReminders.length > 0}
            hasUpdateDot={hasApkUpdate}
            onNavigate={navigateTo}
            onUnauthorized={handleUnauthorized}
            onDataMutated={handleDataMutated}
            onDeleted={handleDeleted}
            onToast={showToast}
            registerBackHandler={registerReportBack}
          />
        </div>
      </main>

      {/* 独立全屏个人中心与提醒页（统一 4 图标左侧栏切换） */}
      <ProfilePage
        api={api}
        open={profileOpen}
        username={username}
        baseline={baseline}
        dueReminders={dueReminders}
        hasApkUpdate={hasApkUpdate}
        onClose={() => setProfileOpen(false)}
        onNavigate={navigateTo}
        onOpenReminders={() => {
          if (dueReminders.length === 0) {
            showToast('暂无到期提醒');
          } else {
            setReminderModalOpen(true);
          }
        }}
        onCompleteReminder={async (id) => {
          const res = await api.handleReminderAction(id, 'done');
          handleReminderHandled(id, res.message);
        }}
        onOpenAppUpdate={() => setUpdateModalOpen(true)}
        onOpenReminderSettings={() => setReminderSettingsOpen(true)}
        onRequestLogout={() => setSidebarLogoutOpen(true)}
      />

      {/* 退出登录确认弹窗（对齐 Stitch v2 21 · #03） */}
      {sidebarLogoutOpen && (
        <div
          onClick={() => setSidebarLogoutOpen(false)}
          className="fixed inset-0 z-[90] bg-[#1E293B]/35 backdrop-blur-[2px] flex items-center justify-center p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-3xl bg-white border border-[#E8ECF2] p-6 shadow-2xl text-center space-y-5"
          >
            <div className="w-12 h-12 flex items-center justify-center mx-auto">
              <ClayIcon name="ui_logout" size={38} />
            </div>
            <div>
              <div className="text-[17px] font-bold text-[#1E293B]">退出登录？</div>
              <p className="text-xs text-[#5B677B] mt-1.5">本地未同步数据将保留，云端数据不会丢失</p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSidebarLogoutOpen(false)}
                className="flex-1 py-2.5 rounded-full bg-[#F1F4F9] text-[#1E293B] text-sm font-semibold hover:bg-[#E2E8F0] transition"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  setSidebarLogoutOpen(false);
                  handleLogout();
                }}
                className="flex-1 py-2.5 rounded-full bg-[#D83D3D] hover:bg-[#B91C1C] text-white text-sm font-bold transition"
              >
                退出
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
        <div className="fixed top-[calc(var(--safe-top)+12px)] left-1/2 -translate-x-1/2 z-[110] px-4 py-2 rounded-full bg-[#1E293B]/95 text-white text-xs font-medium shadow-lg max-w-[88vw] flex items-center gap-2.5">
          <span className="truncate">{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={handleUndoDelete}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F5C431] text-[#1E293B] font-bold shrink-0 active:scale-95 transition"
            >
              <ClayIcon name="ui_undo" size={14} />
              撤销
            </button>
          )}
        </div>
      )}
    </div>
  );
}
