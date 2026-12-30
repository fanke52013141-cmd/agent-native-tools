import { useEffect, useState } from 'react';
import { Archive, Minus, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { ApiClient, ApiConflictError, CategoryMeta } from '../lib/api';
import { DatePillInput, TimePillInput, ToggleSwitch } from './Pickers';

type UndoableDelete = (entity: 'bill' | 'todo' | 'note' | 'task', id: number, label: string) => void;

function SheetHandle() {
  return <div className="lg:hidden w-10 h-1 rounded-full bg-[#e2e8f0] mx-auto -mt-1 mb-2.5" />;
}

/* ==================== 1. 账单轻编辑抽屉（Stitch 极简 token + 触控分类芯片） ==================== */
export interface EditableBill {
  id: number;
  version?: number;
  flow_type: 'expense' | 'income';
  major_category: string;
  minor_category: string;
  amount: number | null;
  bill_date: string;
  note: string;
  tags?: string;
}

export function BillEditDrawer({
  bill,
  api,
  onClose,
  onSaved,
  onDeleted,
  onToast,
}: {
  bill: EditableBill | null;
  api: ApiClient;
  onClose: () => void;
  onSaved: (updated?: EditableBill) => void;
  onDeleted?: UndoableDelete;
  onToast: (msg: string) => void;
}) {
  const [categories, setCategories] = useState<CategoryMeta[]>([]);
  const [flowType, setFlowType] = useState<'expense' | 'income'>('expense');
  const [major, setMajor] = useState('');
  const [minor, setMinor] = useState('');
  const [amount, setAmount] = useState('');
  const [billDate, setBillDate] = useState('');
  const [note, setNote] = useState('');
  const [tags, setTags] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);

  useEffect(() => {
    if (!bill) return;
    setFlowType(bill.flow_type);
    setMajor(bill.major_category);
    setMinor(bill.minor_category);
    setAmount(bill.amount !== null ? String(bill.amount) : '');
    setBillDate(bill.bill_date);
    setNote(bill.note);
    setTags(bill.tags || '');
    setConfirmDel(false);
    api
      .getCategoryOptions()
      .then((res) => setCategories(res.categories))
      .catch(() => undefined);
  }, [bill?.id]);

  useEffect(() => {
    if (!confirmDel) return;
    const t = setTimeout(() => setConfirmDel(false), 3500);
    return () => clearTimeout(t);
  }, [confirmDel]);

  if (!bill) return null;

  const flowCats = categories.filter((c) => c.flow_type === flowType);
  const majors = Array.from(new Set(flowCats.map((c) => c.major_name)));
  const minors = flowCats.filter((c) => c.major_name === major).map((c) => c.minor_name);
  const majorOptions = majors.length > 0 ? majors : [major];
  const minorOptions = minors.length > 0 ? minors : [minor || '未细分'];

  const handleSwitchFlow = (nextFlow: 'expense' | 'income') => {
    if (nextFlow === flowType) return;
    setFlowType(nextFlow);
    const nextCats = categories.filter((c) => c.flow_type === nextFlow);
    if (nextCats.length > 0) {
      setMajor(nextCats[0].major_name);
      setMinor(nextCats[0].minor_name);
    }
  };

  const handleSave = async () => {
    const trimmedAmt = amount.trim();
    if (trimmedAmt !== '') {
      const parsed = Number(trimmedAmt);
      if (Number.isNaN(parsed) || parsed <= 0) {
        onToast('请输入大于 0 的金额');
        return;
      }
    }
    setSaving(true);
    try {
      // U03/B06: 仅提交变更字段 + expectedVersion + 幂等 actionId
      const patch: {
        flowType?: 'expense' | 'income';
        majorCategory?: string;
        minorCategory?: string;
        amount?: number;
        billDate?: string;
        note?: string;
        tags?: string;
        expectedVersion?: number;
        actionId: string;
      } = {
        expectedVersion: bill.version,
        actionId: `bill_edit_${bill.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      };
      if (flowType !== bill.flow_type) patch.flowType = flowType;
      if (major !== bill.major_category) patch.majorCategory = major;
      const nextMinorVal = minor || minors[0] || '未细分';
      if (nextMinorVal !== bill.minor_category) patch.minorCategory = nextMinorVal;
      const origAmtStr = bill.amount !== null ? String(bill.amount) : '';
      if (trimmedAmt !== '' && trimmedAmt !== origAmtStr) patch.amount = Number(trimmedAmt);
      if (billDate !== bill.bill_date) patch.billDate = billDate;
      if (note.trim() !== bill.note) patch.note = note.trim();
      if (tags.trim() !== (bill.tags || '')) patch.tags = tags.trim();

      const res = await api.updateBill(bill.id, patch);
      onToast('已保存');
      onSaved(res.bill);
      onClose();
    } catch (err) {
      if (err instanceof ApiConflictError) {
        onToast('这条账单刚被更新，请核对最新内容后再保存');
        return;
      }
      onToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDel) {
      setConfirmDel(true);
      return;
    }
    setSaving(true);
    try {
      await api.deleteBill(bill.id);
      onDeleted?.('bill', bill.id, '已删除账单');
      onSaved();
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 bg-[#0f172a]/35 backdrop-blur-[1px] flex items-end lg:items-center justify-center lg:p-6">
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md lg:max-w-lg bg-white rounded-t-3xl lg:rounded-2xl px-6 pt-4 lg:pt-5 pb-6 space-y-4 max-h-[86vh] overflow-y-auto safe-pb border-t lg:border border-[#e2e8f0] shadow-xl"
      >
        <SheetHandle />
        <div className="flex items-center justify-between">
          <span className="text-lg font-bold text-[#0f172a]">修改账单</span>
          <div className="flex items-center gap-2">
            <div className="flex gap-0.5 bg-[#f1f5f9] p-0.5 rounded-full">
              <button
                type="button"
                onClick={() => handleSwitchFlow('expense')}
                className={`px-3 py-1 text-xs font-semibold rounded-full transition ${
                  flowType === 'expense' ? 'bg-[#0f172a] text-white' : 'text-[#475569]'
                }`}
              >
                支出
              </button>
              <button
                type="button"
                onClick={() => handleSwitchFlow('income')}
                className={`px-3 py-1 text-xs font-semibold rounded-full transition ${
                  flowType === 'income' ? 'bg-[#10b981] text-white' : 'text-[#475569]'
                }`}
              >
                收入
              </button>
            </div>
            <button type="button" onClick={onClose} className="w-8 h-8 rounded-full bg-[#f8fafc] flex items-center justify-center text-[#475569]">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-[#475569] block mb-1.5">金额（元）</label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#94a3b8]">¥</span>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                value={amount}
                placeholder="待补金额"
                onChange={(e) => setAmount(e.target.value)}
                className="w-full pl-8 pr-3.5 py-2.5 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-base font-semibold text-[#0f172a] tabular-nums focus:outline-none focus:border-[#0f172a]"
              />
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-[#475569] block mb-1.5">日期</label>
            <DatePillInput
              value={billDate}
              onChange={setBillDate}
              className="w-full py-2.5 px-3.5 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-sm"
            />
          </div>
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] block mb-1.5">大类</label>
          <div className="flex flex-wrap gap-2">
            {majorOptions.map((m) => {
              const active = m === major;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMajor(m);
                    const firstMin = flowCats.find((c) => c.major_name === m)?.minor_name || '未细分';
                    setMinor(firstMin);
                  }}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold transition active:scale-95 ${
                    active
                      ? 'bg-[#ffd84d] text-black'
                      : 'bg-[#f8fafc] text-[#475569] border border-[#e2e8f0]'
                  }`}
                >
                  {m}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] block mb-1.5">小类</label>
          <div className="flex flex-wrap gap-2">
            {minorOptions.map((m) => {
              const active = m === minor;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMinor(m)}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium transition active:scale-95 ${
                    active
                      ? 'bg-[#0f172a] text-white'
                      : 'bg-white text-[#475569] border border-[#e2e8f0]'
                  }`}
                >
                  {m}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] block mb-1.5">备注</label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full px-4 py-2.5 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-base text-[#0f172a] focus:outline-none focus:border-[#0f172a]"
          />
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] block mb-1.5">标签（便于搜索，逗号或空格分隔）</label>
          <input
            type="text"
            value={tags}
            placeholder="如：早餐, 包子"
            onChange={(e) => setTags(e.target.value)}
            className="w-full px-4 py-2 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-sm text-[#0f172a] focus:outline-none focus:border-[#0f172a]"
          />
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={handleDelete}
            className={`px-4 py-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition ${
              confirmDel ? 'bg-[#ef4444] text-white' : 'bg-[#fef2f2] text-[#dc2626]'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            {confirmDel ? '确认删除？' : '删除'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="flex-1 py-2.5 rounded-full bg-[#ffd84d] hover:bg-[#d9b841] text-black text-sm font-semibold active:scale-[0.98] transition disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存修改'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ==================== 2. 待办轻编辑抽屉 ==================== */
export interface EditableTodo {
  id: number;
  title: string;
  todo_date: string;
  tags?: string;
}

export function TodoEditDrawer({
  todo,
  api,
  onClose,
  onSaved,
  onDeleted,
  onToast,
}: {
  todo: EditableTodo | null;
  api: ApiClient;
  onClose: () => void;
  onSaved: (updated?: EditableTodo) => void;
  onDeleted?: UndoableDelete;
  onToast: (msg: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [todoDate, setTodoDate] = useState('');
  const [tags, setTags] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);

  useEffect(() => {
    if (!todo) return;
    setTitle(todo.title);
    setTodoDate(todo.todo_date);
    setTags(todo.tags || '');
    setConfirmDel(false);
  }, [todo?.id]);

  useEffect(() => {
    if (!confirmDel) return;
    const t = setTimeout(() => setConfirmDel(false), 3500);
    return () => clearTimeout(t);
  }, [confirmDel]);

  if (!todo) return null;

  const handleSave = async () => {
    if (!title.trim()) {
      onToast('待办内容不能为空');
      return;
    }
    setSaving(true);
    try {
      const res = await api.updateTodo(todo.id, { title: title.trim(), todoDate, tags: tags.trim() });
      onToast('已保存');
      onSaved({ id: todo.id, title: title.trim(), todo_date: todoDate, tags: res.tags ?? tags.trim() });
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDel) {
      setConfirmDel(true);
      return;
    }
    setSaving(true);
    try {
      await api.deleteTodo(todo.id);
      onDeleted?.('todo', todo.id, '已删除待办');
      onSaved();
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 bg-[#0f172a]/35 backdrop-blur-[1px] flex items-end lg:items-center justify-center lg:p-6">
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md lg:max-w-lg bg-white rounded-t-3xl lg:rounded-2xl px-6 pt-4 lg:pt-5 pb-6 space-y-4 safe-pb border-t lg:border border-[#e2e8f0] shadow-xl"
      >
        <SheetHandle />
        <div className="flex items-center justify-between">
          <span className="text-lg font-bold text-[#0f172a]">修改待办</span>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full bg-[#f8fafc] flex items-center justify-center text-[#475569]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] block mb-1.5">待办内容</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full px-4 py-2.5 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-base text-[#0f172a] focus:outline-none focus:border-[#0f172a]"
          />
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] block mb-1.5">日期</label>
          <DatePillInput
            value={todoDate}
            onChange={setTodoDate}
            className="w-full py-2.5 px-3.5 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-sm"
          />
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] block mb-1.5">标签（便于搜索）</label>
          <input
            type="text"
            value={tags}
            placeholder="如：工作, 周报"
            onChange={(e) => setTags(e.target.value)}
            className="w-full px-4 py-2 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-sm text-[#0f172a] focus:outline-none focus:border-[#0f172a]"
          />
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={handleDelete}
            className={`px-4 py-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition ${
              confirmDel ? 'bg-[#ef4444] text-white' : 'bg-[#fef2f2] text-[#dc2626]'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            {confirmDel ? '确认删除？' : '删除'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="flex-1 py-2.5 rounded-full bg-[#ffd84d] hover:bg-[#d9b841] text-black text-sm font-semibold active:scale-[0.98] transition disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存修改'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ==================== 3. 记事/提醒轻编辑抽屉 ==================== */
export interface EditableNote {
  id: number;
  note_type: 'note' | 'reminder';
  target_date: string;
  remind_at: string | null;
  content: string;
  tags?: string;
  reminder_status: 'none' | 'pending' | 'done';
}

export function NoteEditDrawer({
  note,
  api,
  onClose,
  onSaved,
  onDeleted,
  onToast,
}: {
  note: EditableNote | null;
  api: ApiClient;
  onClose: () => void;
  onSaved: (updated?: EditableNote) => void;
  onDeleted?: UndoableDelete;
  onToast: (msg: string) => void;
}) {
  const [content, setContent] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [isReminder, setIsReminder] = useState(false);
  const [remindTime, setRemindTime] = useState('09:00');
  const [isDone, setIsDone] = useState(false);
  const [tags, setTags] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);

  useEffect(() => {
    if (!note) return;
    setContent(note.content);
    setTargetDate(note.target_date);
    setIsReminder(note.note_type === 'reminder');
    setRemindTime(note.remind_at?.split(' ')[1] || '09:00');
    setIsDone(note.reminder_status === 'done');
    setTags(note.tags || '');
    setConfirmDel(false);
  }, [note?.id]);

  useEffect(() => {
    if (!confirmDel) return;
    const t = setTimeout(() => setConfirmDel(false), 3500);
    return () => clearTimeout(t);
  }, [confirmDel]);

  if (!note) return null;

  const handleSave = async () => {
    if (!content.trim()) {
      onToast('记录内容不能为空');
      return;
    }
    setSaving(true);
    try {
      const nextStatus: 'none' | 'pending' | 'done' = isReminder ? (isDone ? 'done' : 'pending') : 'none';
      const res = await api.updateNote(note.id, {
        content: content.trim(),
        targetDate,
        noteType: isReminder ? 'reminder' : 'note',
        remindTime: isReminder ? remindTime : undefined,
        reminderStatus: nextStatus,
        tags: tags.trim(),
      });
      onToast('已保存');
      onSaved({
        id: note.id,
        note_type: isReminder ? 'reminder' : 'note',
        target_date: targetDate,
        remind_at: isReminder ? `${targetDate} ${remindTime}` : null,
        content: content.trim(),
        tags: res.tags ?? tags.trim(),
        reminder_status: nextStatus,
      });
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDel) {
      setConfirmDel(true);
      return;
    }
    setSaving(true);
    try {
      await api.deleteNote(note.id);
      onDeleted?.('note', note.id, '已删除记录');
      onSaved();
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 bg-[#0f172a]/35 backdrop-blur-[1px] flex items-end lg:items-center justify-center lg:p-6">
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md lg:max-w-lg bg-white rounded-t-3xl lg:rounded-2xl px-6 pt-4 lg:pt-5 pb-6 space-y-4 safe-pb border-t lg:border border-[#e2e8f0] shadow-xl"
      >
        <SheetHandle />
        <div className="flex items-center justify-between">
          <span className="text-lg font-bold text-[#0f172a]">修改记录</span>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full bg-[#f8fafc] flex items-center justify-center text-[#475569]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] block mb-1.5">内容</label>
          <textarea
            rows={3}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl border border-[#e2e8f0] bg-[#f8fafc] text-base text-[#0f172a] focus:outline-none focus:border-[#0f172a]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-[#475569] block mb-1.5">日期</label>
            <DatePillInput
              value={targetDate}
              onChange={(v) => {
                setTargetDate(v);
                setIsDone(false);
              }}
              className="w-full py-2.5 px-3.5 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-[#475569] block mb-1.5">提醒时刻</label>
            <TimePillInput
              value={remindTime}
              disabled={!isReminder}
              onChange={(v) => {
                setRemindTime(v);
                setIsDone(false);
              }}
              className="w-full py-2.5 px-3.5 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-sm"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <ToggleSwitch checked={isReminder} onChange={setIsReminder} label="开启到期提醒" />
          {isReminder && <ToggleSwitch checked={isDone} onChange={setIsDone} label="已提醒" activeColor="bg-[#10b981]" />}
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] block mb-1.5">标签（便于搜索）</label>
          <input
            type="text"
            value={tags}
            placeholder="如：房租, 提醒"
            onChange={(e) => setTags(e.target.value)}
            className="w-full px-4 py-2 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-sm text-[#0f172a] focus:outline-none focus:border-[#0f172a]"
          />
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={handleDelete}
            className={`px-4 py-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition ${
              confirmDel ? 'bg-[#ef4444] text-white' : 'bg-[#fef2f2] text-[#dc2626]'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            {confirmDel ? '确认删除？' : '删除'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="flex-1 py-2.5 rounded-full bg-[#ffd84d] hover:bg-[#d9b841] text-black text-sm font-semibold active:scale-[0.98] transition disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存修改'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ==================== 4. 任务卡轻编辑抽屉 ==================== */
export interface EditableTaskCard {
  id: number;
  name: string;
  description: string;
  cycle_type: 'daily' | 'weekly' | 'monthly';
  target_count: number;
  status: 'active' | 'archived';
  start_date?: string | null;
  end_date?: string | null;
  final_rate?: number | null;
  result_label?: string | null;
  tags?: string;
}

export function TaskCardEditDrawer({
  card,
  api,
  onClose,
  onSaved,
  onDeleted,
  onToast,
}: {
  card: EditableTaskCard | null;
  api: ApiClient;
  onClose: () => void;
  onSaved: (updated?: EditableTaskCard) => void;
  onDeleted?: UndoableDelete;
  onToast: (msg: string) => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [cycleType, setCycleType] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [targetCount, setTargetCount] = useState(3);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [tags, setTags] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);

  useEffect(() => {
    if (!card) return;
    setName(card.name);
    setDescription(card.description || '');
    setCycleType(card.cycle_type);
    setTargetCount(Math.max(1, card.target_count));
    setStartDate(card.start_date || '');
    setEndDate(card.end_date || '');
    setTags(card.tags || '');
    setConfirmDel(false);
  }, [card?.id]);

  useEffect(() => {
    if (!confirmDel) return;
    const t = setTimeout(() => setConfirmDel(false), 3500);
    return () => clearTimeout(t);
  }, [confirmDel]);

  if (!card) return null;

  const handleSave = async () => {
    if (!name.trim()) {
      onToast('任务名称不能为空');
      return;
    }
    if (startDate && endDate && endDate < startDate) {
      onToast('结束日期不能早于开始日期');
      return;
    }
    const target = Math.max(1, Math.min(99, Math.round(targetCount)));
    setSaving(true);
    try {
      const res = await api.updateTaskCard(card.id, {
        name: name.trim(),
        description: description.trim(),
        cycleType,
        targetCount: target,
        startDate: startDate || null,
        endDate: endDate || null,
        tags: tags.trim(),
      });
      onToast('已保存');
      onSaved({
        id: card.id,
        name: name.trim(),
        description: description.trim(),
        cycle_type: cycleType,
        target_count: target,
        status: card.status,
        start_date: startDate || null,
        end_date: endDate || null,
        final_rate: card.final_rate,
        result_label: card.result_label,
        tags: res.tags ?? tags.trim(),
      });
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async () => {
    setSaving(true);
    try {
      const nextStatus = card.status === 'active' ? 'archived' : 'active';
      await api.updateTaskCard(card.id, { status: nextStatus });
      onToast(nextStatus === 'archived' ? '已归档' : '已恢复');
      onSaved({
        ...card,
        name: name.trim() || card.name,
        description: description.trim(),
        cycle_type: cycleType,
        target_count: Math.max(1, Math.min(99, Math.round(targetCount))),
        status: nextStatus,
      });
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDel) {
      setConfirmDel(true);
      return;
    }
    setSaving(true);
    try {
      await api.deleteTaskCard(card.id);
      onDeleted?.('task', card.id, '已删除任务卡');
      onSaved();
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 bg-[#0f172a]/35 backdrop-blur-[1px] flex items-end lg:items-center justify-center lg:p-6">
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md lg:max-w-lg bg-white rounded-t-3xl lg:rounded-2xl px-6 pt-4 lg:pt-5 pb-6 space-y-4 safe-pb border-t lg:border border-[#e2e8f0] shadow-xl"
      >
        <SheetHandle />
        <div className="flex items-center justify-between">
          <span className="text-lg font-bold text-[#0f172a]">修改任务卡</span>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full bg-[#f8fafc] flex items-center justify-center text-[#475569]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] block mb-1.5">任务名称</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-4 py-2.5 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-base text-[#0f172a] focus:outline-none focus:border-[#0f172a]"
          />
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] block mb-1.5">任务描述</label>
          <input
            type="text"
            value={description}
            placeholder="可选，如每次 30 分钟"
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-4 py-2.5 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-base text-[#0f172a] focus:outline-none focus:border-[#0f172a]"
          />
        </div>

        <div>
          <label className="text-xs font-medium text-[#475569] block mb-1.5">标签（便于搜索）</label>
          <input
            type="text"
            value={tags}
            placeholder="如：运动, 健身"
            onChange={(e) => setTags(e.target.value)}
            className="w-full px-4 py-2 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-sm text-[#0f172a] focus:outline-none focus:border-[#0f172a]"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-[#475569]">任务周期（可选，到期自动归档并评级）</label>
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                }}
                className="text-[11px] font-medium text-[#94a3b8] hover:text-[#0f172a]"
              >
                清除
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <span className="block text-[11px] text-[#94a3b8] mb-1">开始日期</span>
              <DatePillInput
                value={startDate}
                onChange={setStartDate}
                className="w-full py-2 px-3 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-xs"
              />
            </div>
            <div>
              <span className="block text-[11px] text-[#94a3b8] mb-1">结束日期</span>
              <DatePillInput
                value={endDate}
                onChange={setEndDate}
                className="w-full py-2 px-3 rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-xs"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 items-end">
          <div>
            <label className="text-xs font-medium text-[#475569] block mb-1.5">打卡周期</label>
            <div className="grid grid-cols-3 gap-0.5 bg-[#f1f5f9] p-1 rounded-full">
              {(
                [
                  ['daily', '每天'],
                  ['weekly', '每周'],
                  ['monthly', '每月'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setCycleType(k)}
                  className={`py-1.5 text-xs font-semibold rounded-full transition ${
                    cycleType === k ? 'bg-[#ffd84d] text-black' : 'text-[#475569]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-[#475569] block mb-1.5">目标次数</label>
            <div className="flex items-center justify-between bg-[#f8fafc] border border-[#e2e8f0] rounded-full p-1">
              <button
                type="button"
                onClick={() => setTargetCount((n) => Math.max(1, n - 1))}
                className="w-8 h-8 rounded-full bg-white border border-[#e2e8f0] text-[#0f172a] flex items-center justify-center active:scale-90 transition"
                aria-label="减少次数"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="text-sm font-bold text-[#0f172a] tabular-nums">{targetCount} 次</span>
              <button
                type="button"
                onClick={() => setTargetCount((n) => Math.min(99, n + 1))}
                className="w-8 h-8 rounded-full bg-[#ffd84d] text-black flex items-center justify-center active:scale-90 transition"
                aria-label="增加次数"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={handleDelete}
            className={`px-3.5 py-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 transition ${
              confirmDel ? 'bg-[#ef4444] text-white' : 'bg-[#fef2f2] text-[#dc2626]'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            {confirmDel ? '确认删除？' : '删除'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleToggleArchive}
            className="px-3.5 py-2.5 rounded-full bg-[#f1f5f9] text-[#475569] text-xs font-semibold inline-flex items-center gap-1"
          >
            {card.status === 'active' ? <Archive className="w-3.5 h-3.5" /> : <RotateCcw className="w-3.5 h-3.5" />}
            {card.status === 'active' ? '归档' : '恢复'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="flex-1 py-2.5 rounded-full bg-[#ffd84d] hover:bg-[#d9b841] text-black text-sm font-semibold active:scale-[0.98] transition disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}
