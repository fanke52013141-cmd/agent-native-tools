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

/** 对齐 Stitch v2 21 · #05 到期提醒弹窗 */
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
    <div onClick={onClose} className="fixed inset-0 z-[90] bg-[#1E293B]/35 backdrop-blur-[2px] flex items-center justify-center p-5">
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-3xl bg-white shadow-2xl border border-[#E8ECF2] overflow-hidden"
      >
        <div className="px-5 pt-4 pb-2 flex items-center justify-between">
          <span className="text-xs font-bold text-[#5B677B] tabular-nums">到期提醒（{reminders.length}）</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="w-8 h-8 rounded-full bg-[#F1F4F9] hover:bg-[#E2E8F0] flex items-center justify-center text-[#5B677B]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pb-5 space-y-4 max-h-[65vh] overflow-y-auto">
          {reminders.map((r) => {
            const busy = busyId === r.id;
            return (
              <div key={r.id} className="rounded-2xl bg-[#F8F9FB] border border-[#E8ECF2] p-5 text-center space-y-3">
                <div className="w-11 h-11 rounded-full bg-[#FEF7DC] text-[#A56A07] flex items-center justify-center mx-auto">
                  <Bell className="w-5 h-5 stroke-[2.2]" />
                </div>
                <div className="text-xs font-bold text-[#A56A07] tabular-nums">
                  {(r.remind_at || r.target_date).replace(/^20\d{2}-/, '')}
                </div>
                <div className="text-[16px] font-bold text-[#1E293B] leading-snug">{r.content}</div>
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAction(r.id, 'snooze_1h')}
                    className="py-2.5 rounded-full bg-[#F1F4F9] hover:bg-[#E2E8F0] text-[#1E293B] text-xs font-bold active:scale-95 transition disabled:opacity-50"
                  >
                    稍后提醒
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAction(r.id, 'done')}
                    className="py-2.5 rounded-full bg-[#0C875E] hover:bg-[#047857] text-white text-xs font-bold active:scale-95 transition disabled:opacity-50"
                  >
                    已完成
                  </button>
                </div>
                <div className="flex items-center justify-center gap-4 text-[11px] font-semibold text-[#5B677B]">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAction(r.id, 'convert_to_todo')}
                    className="hover:text-[#1E293B] disabled:opacity-50"
                  >
                    转为待办
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAction(r.id, 'snooze_tomorrow')}
                    className="hover:text-[#1E293B] disabled:opacity-50"
                  >
                    推迟到明天
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {isAndroidNative() && onOpenSettings && (
          <div className="px-5 py-3 bg-[#F8F9FB] border-t border-[#F1F4F9]">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="w-full py-2.5 rounded-full bg-white border border-[#E8ECF2] text-xs font-semibold text-[#1E293B] inline-flex items-center justify-center gap-1.5 active:scale-[0.99] transition"
            >
              <BellRing className="w-3.5 h-3.5 text-[#A56A07]" />
              开启系统强弹窗 / 悬浮窗权限 →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
