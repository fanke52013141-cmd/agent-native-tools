import { createPortal } from 'react-dom';
import { useEffect, useState, useRef } from 'react';
import { ClayChevronLeft, ClayChevronRight } from '../components/ClayGlyph';
import { ClayBottomNav, NavDestination } from '../components/ClayNavBar';
import { ClayIcon } from '../components/Pickers';
import { ProgressiveBlurEdge } from '../components/ProgressiveBlurEdge';
import { ApiClient, DueReminder, PreferencesView } from '../lib/api';
import { getLocalAppInfo, LocalAppInfo } from '../lib/appUpdater';
import { isAndroidNative } from '../lib/strongReminders';

interface Props {
  api: ApiClient;
  open: boolean;
  username: string;
  baseline: { todayExpense: number; weekExpense: number; monthExpense: number };
  dueReminders: DueReminder[];
  hasApkUpdate?: boolean;
  onClose: () => void;
  onNavigate?: (dest: NavDestination) => void;
  onOpenReminders: () => void;
  onCompleteReminder?: (id: number) => Promise<void>;
  onOpenAppUpdate: () => void;
  onOpenReminderSettings?: () => void;
  onRequestLogout: () => void;
}

/** 对齐 Stitch v2「09 · 个人中心与提醒」独立全屏子页 */
export function ProfilePage({
  api,
  open,
  username,
  baseline,
  dueReminders,
  hasApkUpdate = false,
  onClose,
  onNavigate,
  onOpenReminders,
  onCompleteReminder,
  onOpenAppUpdate,
  onOpenReminderSettings,
  onRequestLogout,
}: Props) {
  const [localInfo, setLocalInfo] = useState<LocalAppInfo | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    getLocalAppInfo()
      .then((info) => setLocalInfo(info))
      .catch(() => undefined);
  }, [open]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-[#F8F9FB] lg:bg-[#1E293B]/35 lg:backdrop-blur-[2px] flex lg:items-center lg:justify-center lg:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="subpage-slide-in relative w-full h-full lg:h-auto lg:min-h-[420px] lg:max-w-md lg:max-h-[86vh] bg-[#F8F9FB] lg:rounded-3xl flex flex-col lg:border lg:border-[#E8ECF2] lg:shadow-2xl overflow-hidden"
      >
        <ProgressiveBlurEdge edge="top" className="[--pbe-h:72px]" />
        <header className="absolute top-0 inset-x-0 z-20 pointer-events-none bg-transparent px-4 py-3 safe-pt flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="pointer-events-auto hidden lg:flex w-9 h-9 rounded-full bg-white border border-[#E8ECF2] hover:bg-[#F1F4F9] items-center justify-center text-[#1E293B] shrink-0 active:scale-95 transition"
            aria-label="返回"
          >
            <ClayChevronLeft className="w-4 h-4" />
          </button>
          <span className="flex-1 lg:text-center text-[20px] lg:text-[17px] font-bold text-[#1E293B] tracking-tight">我的</span>
          <div className="hidden lg:block w-9 shrink-0" />
        </header>

        <div className="h-full overflow-y-auto px-4 pt-[62px] pb-[96px] lg:pt-[64px] lg:pb-8 space-y-4">
          {/* 账号概览卡（小熊 3D 黏土头像） */}
          <div className="bg-white border border-[#E8ECF2] rounded-2xl p-4 shadow-xs flex items-center gap-3.5">
            <div className="w-12 h-12 flex items-center justify-center shrink-0">
              <ClayIcon name="avatar" size={48} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[17px] font-bold text-[#1E293B] truncate">{username || '用户'}</div>
              <div className="text-xs text-[#5B677B] mt-0.5 tabular-nums">
                已同步云端 · 本月支出 ¥{baseline.monthExpense.toFixed(2)}
              </div>
            </div>
          </div>



          {/* 待处理提醒卡（若存在） */}
          {dueReminders.length > 0 && (
            <div className="space-y-2">
              {dueReminders.slice(0, 3).map((rem) => (
                <div
                  key={rem.id}
                  className="bg-white border border-[#E8ECF2] rounded-2xl px-4 py-3.5 shadow-xs flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenReminders();
                    }}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left"
                  >
                    <span className="w-9 h-9 flex items-center justify-center shrink-0">
                      <ClayIcon name="todo" size={34} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#1E293B] truncate">{rem.content}</div>
                      <div className="text-xs text-[#5B677B] tabular-nums mt-0.5">{rem.remind_at || rem.target_date}</div>
                    </div>
                  </button>
                  {onCompleteReminder && (
                    <button
                      type="button"
                      disabled={busyId === rem.id}
                      onClick={async () => {
                        setBusyId(rem.id);
                        try {
                          await onCompleteReminder(rem.id);
                        } finally {
                          setBusyId(null);
                        }
                      }}
                      className="px-3.5 py-1.5 rounded-full bg-[#FEF7DC] text-[#713F12] text-xs font-semibold shrink-0 active:scale-95 transition disabled:opacity-50"
                    >
                      完成
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* 设置列表卡 */}
          <div className="bg-white border border-[#E8ECF2] rounded-2xl divide-y divide-[#F1F4F9] overflow-hidden shadow-xs">
            <PersonalSettings api={api} />
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAppUpdate();
              }}
              className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F8F9FB] transition text-left"
            >
              <span className="inline-flex items-center gap-3 text-sm font-medium text-[#1E293B]">
                <ClayIcon name="ui_refresh" size={20} />
                <span>检查更新</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs text-[#5B677B] tabular-nums">
                {hasApkUpdate && <span className="w-2 h-2 rounded-full bg-[#0C875E]" />}
                <span>{localInfo ? `v${localInfo.versionName}` : isAndroidNative() ? 'Android' : `Web ${import.meta.env.VITE_WEB_VERSION}`}</span>
                <ClayChevronRight className="w-4 h-4 text-[#94A3B8]" />
              </span>
            </button>

            {isAndroidNative() && onOpenReminderSettings && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenReminderSettings();
                }}
                className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F8F9FB] transition text-left"
              >
                <span className="inline-flex items-center gap-3 text-sm font-medium text-[#1E293B]">
                  <ClayIcon name="ui_bell" size={20} />
                  <span>系统强提醒设置</span>
                </span>
                <ClayChevronRight className="w-4 h-4 text-[#94A3B8]" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onClose();
                onRequestLogout();
              }}
              className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[#FEF2F2] transition text-left"
            >
              <span className="inline-flex items-center gap-3 text-sm font-medium text-[#D83D3D]">
                <ClayIcon name="ui_logout" size={20} />
                <span>退出登录</span>
              </span>
              <ClayChevronRight className="w-4 h-4 text-[#94A3B8]" />
            </button>
          </div>
        </div>

        {onNavigate && (
          <>
            <ProgressiveBlurEdge edge="bottom" className="lg:hidden [--pbe-h:96px]" />
            <ClayBottomNav
              active="profile"
              onSelect={onNavigate}
              hasReminderDot={dueReminders.length > 0}
              hasUpdateDot={hasApkUpdate}
            />
          </>
        )}
      </div>
    </div>
  );
}


function PersonalSettings({ api }: { api: ApiClient }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saved, setSaved] = useState<PreferencesView | null>(null);
  const [prefs, setPrefs] = useState<PreferencesView | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    api.checkHealth().then(health => health.features?.includes('personal') ? api.getPersonal() : null)
      .then(value => { if (active && value?.style) { setPrefs(value); setSaved(value); } })
      .catch(() => { if (active) setNotice('当前服务暂不支持个人偏好，或连接失败'); });
    return () => { active = false; };
  }, [api]);
  if (!prefs) return notice ? <p className="text-xs text-slate-500">{notice}</p> : null;
  const change = (patch: Partial<PreferencesView>) => {
    setNotice('');
    setPrefs({ ...prefs, ...patch });
  };
  const save = async (reset: boolean) => {
    if (reset && !window.confirm('重置提示词和偏好并关闭周报？已发送的聊天消息会保留。')) return;
    setBusy(true);
    try {
      await api.savePersonal(reset ? null : prefs);
      const updated = await api.getPersonal();
      setPrefs(updated);
      setSaved(updated);
      setNotice(reset ? '已清除' : '已保存');
    } catch { setNotice('未能确认设置，请重新打开个人中心核对'); }
    finally { setBusy(false); }
  };
  const field = 'mt-2 w-full rounded-2xl border border-slate-200 bg-slate-50 p-3 text-sm leading-6 focus:outline-none focus:border-amber-400 resize-none';
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => {
      setPrefs(saved); setNotice(''); dialog.current?.showModal();
    }} className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F8F9FB] transition text-left">
      <span className="inline-flex items-center gap-3 text-sm font-medium text-[#1E293B]">
        <ClayIcon name="ui_sparkle" size={20} />AI 偏好与周报
      </span>
      <span className="inline-flex items-center gap-1.5 text-xs text-[#5B677B]">
        {saved?.weekly ? '周报已开启' : '周报已关闭'}<ClayChevronRight className="w-4 h-4 text-[#94A3B8]" />
      </span>
    </button>
    {createPortal(<dialog ref={dialog} aria-labelledby="ai-pref-title"
      onClick={e => { e.stopPropagation(); if (e.target === dialog.current && !busy) dialog.current?.close(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-3xl bg-white text-slate-800 shadow-xl backdrop:bg-slate-900/35">
      <div className="flex flex-col max-h-[85dvh] text-sm">
        <header className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-slate-100">
          <h2 id="ai-pref-title" className="font-bold text-lg">AI 偏好与周报</h2>
          <button type="button" aria-label="关闭设置" onClick={() => dialog.current?.close()} className="size-8 rounded-full bg-slate-100 text-xl text-slate-500">×</button>
        </header>
        <div className="overflow-y-auto overscroll-contain px-5 py-4">
          <fieldset disabled={busy} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <label>回复方式<select value={prefs.style} onChange={e => change({style:e.target.value})} className={field}>
                <option value="default">默认</option><option value="brief">简短</option><option value="detail">详细</option>
              </select></label>
              <label>重点关注<select value={prefs.focus} onChange={e => change({focus:e.target.value})} className={field}>
                <option value="">整体</option>{['消费','习惯','待办','笔记'].map(x => <option key={x}>{x}</option>)}
              </select></label>
            </div>
            <label className="block">日常回复提示词
              <textarea className={field} rows={2} maxLength={1000} placeholder="例如，先说结论，再列三条行动建议。" value={prefs.chatPrompt ?? ''} onChange={e => change({chatPrompt:e.target.value})} />
            </label>
            <div className="rounded-2xl bg-amber-50 p-3.5">
              <label className="flex items-center justify-between font-semibold">每周发送周报
                <input type="checkbox" role="switch" checked={prefs.weekly} onChange={e => change({weekly:e.target.checked})} className="appearance-none w-11 h-6 rounded-full bg-slate-300 checked:bg-amber-400 relative after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-white after:shadow-sm checked:after:translate-x-5 after:transition-transform" />
              </label>
              <p className="mt-1.5 text-xs text-slate-600 leading-5">每周日 23:50（北京时间）发到「灵感」。关闭后保留已发送的消息。</p>
            </div>
            <label className="block">周报提示词
              <textarea rows={3} className={field} maxLength={1000} value={prefs.reportPrompt ?? ''} onChange={e => change({reportPrompt:e.target.value})} placeholder="默认用小红书手账风，配上 emoji 和颜文字，回顾收支、习惯、待办与笔记，最后给一个下周小目标。" />
            </label>
            <p className="text-xs text-slate-500 leading-5">留空使用默认风格。周报只发送两周的汇总指标和周报偏好给 AI，不含笔记正文。</p>
          </fieldset>
          {prefs.report && <details className="mt-3 rounded-xl bg-slate-50 p-3"><summary>查看最近一期周报</summary>
            <article className="mt-3 whitespace-pre-wrap break-words leading-6">{prefs.report.start} 至 {prefs.report.end}{'\n'}{prefs.report.text}</article>
          </details>}
        </div>
        <footer className="flex items-center justify-between border-t border-slate-100 px-5 py-3 gap-2">
          <button type="button" disabled={busy} className="text-slate-500 shrink-0" onClick={() => save(true)}>重置设置</button>
          <span role="status" className="text-xs text-slate-600">{notice}</span>
          <button type="button" disabled={busy} className="shrink-0 rounded-full px-6 py-2.5 bg-[#F5C431] font-semibold" onClick={() => save(false)}>{busy ? '保存中' : '保存'}</button>
        </footer>
      </div>
    </dialog>, document.body)}
  </>;
}
