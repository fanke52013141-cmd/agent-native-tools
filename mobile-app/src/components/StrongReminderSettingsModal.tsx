import { useCallback, useEffect, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { BellRing, CheckCircle2, ChevronRight, AlertCircle, X } from 'lucide-react';
import {
  getStrongReminderPermissions,
  openStrongReminderPermission,
  StrongReminderPermissionStatus,
  StrongReminderPermissionTarget,
  triggerTestStrongAlarm,
} from '../lib/strongReminders';

interface Props {
  open: boolean;
  onClose: () => void;
  onToast: (msg: string) => void;
}

const ITEMS: Array<{
  key: keyof StrongReminderPermissionStatus;
  target: StrongReminderPermissionTarget;
  title: string;
  desc: string;
}> = [
  { key: 'notifications', target: 'notifications', title: '通知权限', desc: '基础状态栏与常驻通知展示' },
  { key: 'exactAlarm', target: 'exactAlarm', title: '精准闹钟', desc: '休眠/息屏时也能准点响铃触发' },
  { key: 'fullScreenIntent', target: 'fullScreenIntent', title: '全屏强提醒', desc: '锁屏时直接亮屏弹出全屏闹钟页' },
  { key: 'overlay', target: 'overlay', title: '悬浮窗盖屏', desc: '刷其他 App 时居中弹出强制提醒卡' },
  { key: 'batteryOptimization', target: 'batteryOptimization', title: '忽略电池优化', desc: '防止系统后台省电策略杀掉闹钟' },
];

export function StrongReminderSettingsModal({ open, onClose, onToast }: Props) {
  const [status, setStatus] = useState<StrongReminderPermissionStatus | null>(null);
  const [testing, setTesting] = useState(false);

  const refresh = useCallback(async () => {
    const s = await getStrongReminderPermissions();
    setStatus(s);
  }, []);

  useEffect(() => {
    if (!open) return;
    refresh();

    const onVis = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVis);

    let sub: { remove: () => Promise<void> } | null = null;
    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) refresh();
    })
      .then((h) => {
        sub = h;
      })
      .catch(() => undefined);

    return () => {
      document.removeEventListener('visibilitychange', onVis);
      sub?.remove().catch(() => undefined);
    };
  }, [open, refresh]);

  if (!open) return null;

  const handleOpen = async (target: StrongReminderPermissionTarget) => {
    try {
      await openStrongReminderPermission(target);
    } catch {
      onToast('无法跳转设置页，请前往系统设置手动开启');
    }
  };

  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    try {
      await triggerTestStrongAlarm(5);
      onToast('已预约 5 秒后响铃，请立刻锁屏或切到桌面测试');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '测试闹钟设置失败');
    } finally {
      setTimeout(() => setTesting(false), 2000);
    }
  };

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 bg-[#0f172a]/35 backdrop-blur-[2px] flex items-center justify-center p-5">
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-white shadow-xl border border-[#e2e8f0] overflow-hidden"
      >
        <div className="px-5 py-4 bg-[#f8fafc] border-b border-[#f1f5f9] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-full bg-[#ffd84d] text-black flex items-center justify-center">
              <BellRing className="w-4 h-4" />
            </span>
            <span className="text-base font-bold text-[#0f172a]">系统强提醒设置</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="w-8 h-8 rounded-full hover:bg-[#f1f5f9] flex items-center justify-center text-[#475569]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[72vh] overflow-y-auto">
          <div className="rounded-xl border border-[#f1f5f9] divide-y divide-[#f1f5f9] bg-white overflow-hidden">
            {ITEMS.map((it) => {
              const ok = status ? status[it.key] : false;
              return (
                <button
                  key={it.key}
                  type="button"
                  onClick={() => handleOpen(it.target)}
                  className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#f8fafc] active:bg-[#f1f5f9] transition"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold text-[#0f172a]">{it.title}</span>
                      {ok ? (
                        <CheckCircle2 className="w-4 h-4 text-[#10b981] shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-[#f59e0b] shrink-0" />
                      )}
                    </div>
                    <div className="text-xs text-[#64748b] mt-0.5 leading-snug">{it.desc}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                        ok ? 'bg-[#d1fae5] text-[#047857]' : 'bg-[#fef3c7] text-[#92400e]'
                      }`}
                    >
                      {status ? (ok ? '已开启' : '去开启') : '检测中'}
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#94a3b8]" />
                  </div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={testing}
            onClick={handleTest}
            className="w-full py-3 rounded-full bg-[#ffd84d] hover:bg-[#d9b841] text-black text-sm font-bold active:scale-[0.99] transition disabled:opacity-60"
          >
            {testing ? '已预约 5 秒后响铃…' : '5 秒后测试强提醒'}
          </button>

          <p className="text-[11px] text-[#64748b] leading-relaxed">
            国产机型（小米 / 华为 / OPPO / vivo）若锁屏不弹出，请再点击{' '}
            <button
              type="button"
              onClick={() => handleOpen('appDetails')}
              className="text-[#0f172a] font-semibold underline underline-offset-2"
            >
              应用详情
            </button>{' '}
            手动开启「自启动」「锁屏显示」「后台弹出界面」。
          </p>
        </div>
      </div>
    </div>
  );
}
