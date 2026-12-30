import { useState } from 'react';
import { Bell, BellRing, X } from 'lucide-react';
import { ApiClient, DueReminder } from '../lib/api';
import { isAndroidNative } from '../lib/strongReminders';

interface Props {
  api: ApiClient;
  reminders: DueReminder[];
  open: boolean;
  onClose: () => void;
  onHandled: (handledId: number, toastMsg: string) => void;
  onOpenSettings?: () => void;
}

export function ReminderModal({ api, reminders, open, onClose, onHandled, onOpenSettings }: Props) {
  const [busyId, setBusyId] = useState<number | null>(null);

  if (!open || reminders.length === 0) return null;

  const runAction = async (id: number, action: 'done' | 'convert_to_todo' | 'snooze_1h' | 'snooze_tomorrow') => {
    if (busyId !== null) return;
    setBusyId(id);
    try {
      const res = await api.handleReminderAction(id, action);
      onHandled(id, res.message);
    } catch (err) {
      onHandled(-1, err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 bg-[#0f172a]/35 backdrop-blur-[2px] flex items-center justify-center p-6">
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-white shadow-xl border border-[#e2e8f0] overflow-hidden"
      >
        <div className="px-5 py-4 bg-[#f8fafc] border-b border-[#f1f5f9] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-full bg-[#ffd84d] text-black flex items-center justify-center">
              <Bell className="w-4 h-4" />
            </span>
            <span className="text-base font-bold text-[#0f172a]">到期提醒（{reminders.length}）</span>
          </div>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full hover:bg-[#f1f5f9] flex items-center justify-center text-[#475569]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 max-h-[60vh] overflow-y-auto">
          {reminders.map((r) => {
            const busy = busyId === r.id;
            return (
              <div key={r.id} className="rounded-xl border border-[#f1f5f9] bg-[#f8fafc] p-4">
                <div className="text-xs font-medium text-[#f59e0b] mb-1 tabular-nums">{r.remind_at || r.target_date}</div>
                <div className="text-sm text-[#0f172a] font-medium leading-relaxed">{r.content}</div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAction(r.id, 'done')}
                    className="text-xs px-3.5 py-1.5 rounded-full bg-[#0f172a] text-white font-semibold active:scale-95 transition disabled:opacity-50"
                  >
                    知道了
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAction(r.id, 'convert_to_todo')}
                    className="text-xs px-3.5 py-1.5 rounded-full bg-[#ffd84d] text-black font-semibold active:scale-95 transition disabled:opacity-50"
                  >
                    转待办
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAction(r.id, 'snooze_1h')}
                    className="text-xs px-3 py-1.5 rounded-full bg-white text-[#475569] border border-[#e2e8f0] active:scale-95 transition disabled:opacity-50"
                  >
                    1小时后
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAction(r.id, 'snooze_tomorrow')}
                    className="text-xs px-3 py-1.5 rounded-full bg-white text-[#475569] border border-[#e2e8f0] active:scale-95 transition disabled:opacity-50"
                  >
                    明天
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {isAndroidNative() && onOpenSettings && (
          <div className="px-5 py-3 bg-[#f8fafc] border-t border-[#f1f5f9]">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="w-full py-2 rounded-full bg-white border border-[#e2e8f0] text-xs font-semibold text-[#0f172a] inline-flex items-center justify-center gap-1.5 active:scale-[0.99] transition"
            >
              <BellRing className="w-3.5 h-3.5 text-[#f59e0b]" />
              开启系统强弹窗 / 悬浮窗权限 →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
