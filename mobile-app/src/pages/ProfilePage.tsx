import { useEffect, useState } from 'react';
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

          {open && <PersonalSettings api={api} />}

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
  const [prefs, setPrefs] = useState<PreferencesView | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    api.checkHealth().then(health => health.features?.includes('personal') ? api.getPersonal() : null)
      .then(value => { if (active && value?.style) setPrefs(value); })
      .catch(() => { if (active) setNotice('当前服务暂不支持个人偏好，或连接失败'); });
    return () => { active = false; };
  }, [api]);
  if (!prefs) return notice ? <p className="text-xs text-slate-500">{notice}</p> : null;
  const change = (patch: Partial<PreferencesView>) => {
    setNotice('');
    setPrefs({ ...prefs, ...patch });
  };
  const save = async (reset: boolean) => {
    if (reset && !window.confirm('清除 AI 偏好和已生成的周报，并关闭自动周报？')) return;
    setBusy(true);
    try {
      await api.savePersonal(reset ? null : prefs);
      setPrefs(await api.getPersonal());
      setNotice(reset ? '已清除' : '已保存');
    } catch { setNotice('未能确认设置，请重新打开个人中心核对'); }
    finally { setBusy(false); }
  };
  return <section className="record-card text-sm space-y-3">
    <h2 className="record-title">AI 偏好与周报</h2>
    <fieldset disabled={busy} className="space-y-3">
      <label className="flex items-center justify-between">回复方式
        <select value={prefs.style} onChange={e => change({style: e.target.value})} className="bg-slate-50 rounded-xl p-2">
          <option value="default">默认</option><option value="brief">简短</option><option value="detail">详细</option>
        </select>
      </label>
      <label className="flex items-center justify-between">重点关注
        <select value={prefs.focus} onChange={e => change({focus: e.target.value})} className="bg-slate-50 rounded-xl p-2">
          <option value="">整体</option>{['消费','习惯','待办','笔记'].map(x => <option key={x}>{x}</option>)}
        </select>
      </label>
      <label className="flex items-center justify-between">自动生成周报
        <input type="checkbox" checked={prefs.weekly} onChange={e => change({weekly: e.target.checked})} className="size-5 accent-amber-400" />
      </label>
      <p className="record-meta">开启后，每周日 23:55（北京时间）将本周和上周的汇总指标发送给已配置的 AI 服务。只保留最新一期，关闭并保存会清除周报。</p>
      <div className="flex items-center justify-between">
        <button type="button" className="text-slate-500 py-2" onClick={() => save(true)}>清除设置</button>
        <span role="status" className="record-meta">{notice}</span>
        <button type="button" className="rounded-full px-5 py-2 bg-[#F5C431] font-semibold" onClick={() => save(false)}>保存</button>
      </div>
    </fieldset>
    {prefs.report && <article className="rounded-xl bg-amber-50 p-3 whitespace-pre-wrap break-words">
      <h3 className="font-semibold mb-2">{prefs.report.start} 至 {prefs.report.end}</h3>{prefs.report.text}
    </article>}
  </section>;
}
