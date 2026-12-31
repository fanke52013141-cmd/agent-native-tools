import { CategoryBadge } from './CategoryIcon';
import { ReactNode, useEffect, useState } from 'react';
import { ClayChevronLeft, ClayMinus, ClayPlus } from './ClayGlyph';
import { ApiClient, ApiConflictError, CategoryMeta } from '../lib/api';
import { ClayIcon, DatePillInput, TimePillInput, ToggleSwitch } from './Pickers';

type UndoableDelete = (entity: 'bill' | 'todo' | 'note' | 'task', id: number, label: string) => void;

/** 原生线性子页面容器：z-[70] 确保永远位于习惯详情页（z-50）之上 */
function SubpageShell({
  title,
  onClose,
  rightSlot,
  footer,
  children,
}: {
  title: string;
  onClose: () => void;
  rightSlot?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[70] bg-[#F8F9FB] lg:bg-[#1E293B]/35 lg:backdrop-blur-[2px] flex lg:items-center lg:justify-center lg:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="subpage-slide-in w-full h-full lg:h-auto lg:max-w-lg lg:max-h-[86vh] bg-[#F8F9FB] lg:rounded-3xl flex flex-col lg:border lg:border-[#E8ECF2] lg:shadow-2xl overflow-hidden"
      >
        <header className="shrink-0 bg-[#F8F9FB] px-4 py-3 safe-pt flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white border border-[#E8ECF2] hover:bg-[#F1F4F9] flex items-center justify-center text-[#1E293B] shrink-0 active:scale-95 transition"
            aria-label="返回"
          >
            <ClayChevronLeft className="w-4 h-4" />
          </button>
          <span className="flex-1 text-center text-[17px] font-bold text-[#1E293B] truncate">{title}</span>
          <div className="min-w-[36px] flex items-center justify-end shrink-0">{rightSlot}</div>
        </header>
        <div className="flex-1 overflow-y-auto px-4 py-2 pb-6 space-y-4">
          <div className="bg-white rounded-2xl border border-[#E8ECF2] shadow-xs p-5 space-y-4">
            {children}
          </div>
        </div>
        {footer && (
          <footer className="shrink-0 bg-[#F8F9FB] px-4 py-3 safe-pb flex items-center gap-2.5">
            {footer}
          </footer>
        )}
      </div>
    </div>
  );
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
    <SubpageShell
      title="修改账单"
      onClose={onClose}
      rightSlot={
        <div className="flex gap-0.5 bg-[#F1F4F9] p-0.5 rounded-full">
          <button
            type="button"
            onClick={() => handleSwitchFlow('expense')}
            className={`px-3 py-1 text-[11px] font-bold rounded-full transition ${
              flowType === 'expense' ? 'bg-[#F5C431] text-[#1E293B] shadow-xs' : 'text-[#5B677B]'
            }`}
          >
            支出
          </button>
          <button
            type="button"
            onClick={() => handleSwitchFlow('income')}
            className={`px-3 py-1 text-[11px] font-bold rounded-full transition ${
              flowType === 'income' ? 'bg-[#0C875E] text-white shadow-xs' : 'text-[#5B677B]'
            }`}
          >
            收入
          </button>
        </div>
      }
      footer={
        <>
          <button
            type="button"
            disabled={saving}
            onClick={handleDelete}
            className={`px-4 py-3 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition ${
              confirmDel ? 'bg-[#D83D3D] text-white' : 'bg-[#FEF2F2] text-[#D83D3D]'
            }`}
          >
            <ClayIcon name="ui_trash" size={16} />
            {confirmDel ? '确认删除？' : '删除'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="flex-1 py-3 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] text-sm font-bold shadow-xs active:scale-[0.98] transition disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </>
      }
    >

      <div className="flex items-center gap-2 pb-1">
          <ClayIcon name="ledger" size={24} />
          <span className="text-xs font-bold text-[#5B677B]">账单明细</span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">金额</label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#94A3B8]">¥</span>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                value={amount}
                placeholder="待补金额"
                onChange={(e) => setAmount(e.target.value)}
                className="w-full pl-8 pr-3.5 py-2.5 rounded-full border border-transparent bg-[#F1F4F9] text-base font-bold text-[#1E293B] tabular-nums focus:outline-none focus:border-[#F5C431] focus:bg-white"
              />
            </div>
          </div>
          <div>
            <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">日期</label>
            <DatePillInput
              value={billDate}
              onChange={setBillDate}
              className="w-full py-2.5 px-3.5 rounded-full bg-[#F1F4F9] text-sm"
            />
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">大类</label>
          <div className="grid grid-cols-3 min-[360px]:grid-cols-4 gap-2">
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
                  aria-pressed={active} className={`min-w-0 min-h-[68px] flex flex-col items-center justify-center gap-1 rounded-[14px] text-xs font-semibold transition active:scale-95 ${
                    active
                      ? 'bg-[#FFF7D6] ring-1 ring-inset ring-[#EDBC25] text-[#1E293B] shadow-xs'
                      : 'bg-[#F1F4F9] text-[#5B677B] hover:text-[#1E293B]'
                  }`}
                >
                  <CategoryBadge majorCategory={m} flowType={flowType} size={32} />
                  <span className="max-w-full break-all">{m}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">小类</label>
          <div className="flex flex-wrap gap-2">
            {minorOptions.map((m) => {
              const active = m === minor;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMinor(m)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold transition active:scale-95 ${
                    active
                      ? 'bg-[#F5C431] text-[#1E293B] shadow-xs'
                      : 'bg-[#F1F4F9] text-[#5B677B] hover:text-[#1E293B]'
                  }`}
                >
                  {m}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">备注</label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full px-4 py-2.5 rounded-full border border-transparent bg-[#F1F4F9] text-[15px] text-[#1E293B] focus:outline-none focus:border-[#F5C431] focus:bg-white"
          />
        </div>

        <div>
          <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">标签</label>
          <input
            type="text"
            value={tags}
            placeholder="逗号或空格分隔"
            onChange={(e) => setTags(e.target.value)}
            className="w-full px-4 py-2.5 rounded-full border border-transparent bg-[#F1F4F9] text-sm text-[#1E293B] focus:outline-none focus:border-[#F5C431] focus:bg-white"
          />
        </div>
    </SubpageShell>
  );
}

/* ==================== 2. 待办编辑页（含可选定时提醒） ==================== */
export interface EditableTodo {
  id: number;
  title: string;
  todo_date: string;
  remind_at?: string | null;
  reminder_status?: 'none' | 'pending' | 'done';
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
  const [hasReminder, setHasReminder] = useState(false);
  const [remindTime, setRemindTime] = useState('09:00');
  const [remDone, setRemDone] = useState(false);
  const [tags, setTags] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);

  useEffect(() => {
    if (!todo) return;
    setTitle(todo.title);
    setTodoDate(todo.todo_date);
    setHasReminder(Boolean(todo.remind_at));
    setRemindTime(todo.remind_at?.split(' ')[1] || '09:00');
    setRemDone(todo.reminder_status === 'done');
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
      const nextRemStatus: 'none' | 'pending' | 'done' = hasReminder ? (remDone ? 'done' : 'pending') : 'none';
      const res = await api.updateTodo(todo.id, {
        title: title.trim(),
        todoDate,
        remindTime: hasReminder ? remindTime : null,
        reminderStatus: nextRemStatus,
        tags: tags.trim(),
      });
      onToast('已保存');
      onSaved({
        id: todo.id,
        title: title.trim(),
        todo_date: todoDate,
        remind_at: res.remindAt ?? (hasReminder ? `${todoDate} ${remindTime}` : null),
        reminder_status: res.reminderStatus ?? nextRemStatus,
        tags: res.tags ?? tags.trim(),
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
    <SubpageShell
      title="修改待办"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            disabled={saving}
            onClick={handleDelete}
            className={`px-4 py-3 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition ${
              confirmDel ? 'bg-[#D83D3D] text-white' : 'bg-[#FEF2F2] text-[#D83D3D]'
            }`}
          >
            <ClayIcon name="ui_trash" size={16} />
            {confirmDel ? '确认删除？' : '删除'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="flex-1 py-3 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] text-sm font-bold shadow-xs active:scale-[0.98] transition disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </>
      }
    >

        <div>
          <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">内容</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full px-4 py-2.5 rounded-2xl border border-transparent bg-[#F1F4F9] text-[15px] text-[#1E293B] focus:outline-none focus:border-[#F5C431] focus:bg-white"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">日期</label>
            <DatePillInput
              value={todoDate}
              onChange={(v) => {
                setTodoDate(v);
                setRemDone(false);
              }}
              className="w-full py-2.5 px-3.5 rounded-full bg-[#F1F4F9] text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">提醒时刻</label>
            <TimePillInput
              value={remindTime}
              disabled={!hasReminder}
              onChange={(v) => {
                setRemindTime(v);
                setRemDone(false);
              }}
              className="w-full py-2.5 px-3.5 rounded-full bg-[#F1F4F9] text-sm"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <ToggleSwitch checked={hasReminder} onChange={setHasReminder} label="开启定时提醒" />
          {hasReminder && <ToggleSwitch checked={remDone} onChange={setRemDone} label="已提醒" activeColor="bg-[#0C875E]" />}
        </div>

        <div>
          <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">标签</label>
          <input
            type="text"
            value={tags}
            placeholder="如：工作, 客户"
            onChange={(e) => setTags(e.target.value)}
            className="w-full px-4 py-2.5 rounded-full border border-transparent bg-[#F1F4F9] text-sm text-[#1E293B] focus:outline-none focus:border-[#F5C431] focus:bg-white"
          />
        </div>
    </SubpageShell>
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
  const [tags, setTags] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);

  useEffect(() => {
    if (!note) return;
    setContent(note.content);
    setTargetDate(note.target_date);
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
      onToast('笔记内容不能为空');
      return;
    }
    setSaving(true);
    try {
      const res = await api.updateNote(note.id, {
        content: content.trim(),
        targetDate,
        noteType: 'note',
        reminderStatus: 'none',
        tags: tags.trim(),
      });
      onToast('已保存');
      onSaved({
        id: note.id,
        note_type: 'note',
        target_date: targetDate,
        remind_at: null,
        content: content.trim(),
        tags: res.tags ?? tags.trim(),
        reminder_status: 'none',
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
    <SubpageShell
      title="修改笔记"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            disabled={saving}
            onClick={handleDelete}
            className={`px-4 py-3 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition ${
              confirmDel ? 'bg-[#D83D3D] text-white' : 'bg-[#FEF2F2] text-[#D83D3D]'
            }`}
          >
            <ClayIcon name="ui_trash" size={16} />
            {confirmDel ? '确认删除？' : '删除'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="flex-1 py-3 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] text-sm font-bold shadow-xs active:scale-[0.98] transition disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </>
      }
    >

        <div>
          <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">内容</label>
          <textarea
            rows={5}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="w-full px-4 py-3 rounded-2xl border border-transparent bg-[#F1F4F9] text-[15px] text-[#1E293B] leading-relaxed focus:outline-none focus:border-[#F5C431] focus:bg-white"
          />
        </div>

        <div>
          <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">记录日期</label>
          <DatePillInput
            value={targetDate}
            onChange={setTargetDate}
            className="w-full py-2.5 px-3.5 rounded-full bg-[#F1F4F9] text-sm"
          />
        </div>

        <div>
          <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">标签</label>
          <input
            type="text"
            value={tags}
            placeholder="如：产品思考, Agent"
            onChange={(e) => setTags(e.target.value)}
            className="w-full px-4 py-2.5 rounded-full border border-transparent bg-[#F1F4F9] text-sm text-[#1E293B] focus:outline-none focus:border-[#F5C431] focus:bg-white"
          />
        </div>
    </SubpageShell>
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
      onToast('习惯名称不能为空');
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
      onDeleted?.('task', card.id, '已删除习惯');
      onSaved();
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SubpageShell
      title="修改习惯"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            disabled={saving}
            onClick={handleDelete}
            className={`px-3.5 py-3 rounded-full text-xs font-bold inline-flex items-center gap-1 transition ${
              confirmDel ? 'bg-[#D83D3D] text-white' : 'bg-[#FEF2F2] text-[#D83D3D]'
            }`}
          >
            <ClayIcon name="ui_trash" size={16} />
            {confirmDel ? '确认删除？' : '删除'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleToggleArchive}
            className="px-3.5 py-3 rounded-full bg-[#F1F4F9] text-[#5B677B] text-xs font-bold inline-flex items-center gap-1"
          >
            {card.status === 'active' ? <ClayIcon name="ui_archive" size={16} /> : <ClayIcon name="ui_undo" size={16} />}
            {card.status === 'active' ? '归档' : '恢复'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="flex-1 py-3 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] text-sm font-bold shadow-xs active:scale-[0.98] transition disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </>
      }
    >

        <div className="flex items-center gap-2 pb-1">
          <ClayIcon name="habit" size={24} />
          <span className="text-xs font-bold text-[#5B677B]">习惯设置</span>
        </div>

        <div>
          <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">名称</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-4 py-2.5 rounded-full border border-transparent bg-[#F1F4F9] text-[15px] text-[#1E293B] focus:outline-none focus:border-[#F5C431] focus:bg-white"
          />
        </div>

        <div>
          <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">描述</label>
          <input
            type="text"
            value={description}
            placeholder="可选，如每次 30 分钟"
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-4 py-2.5 rounded-full border border-transparent bg-[#F1F4F9] text-[15px] text-[#1E293B] focus:outline-none focus:border-[#F5C431] focus:bg-white"
          />
        </div>

        <div>
          <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">标签</label>
          <input
            type="text"
            value={tags}
            placeholder="如：运动, 健身"
            onChange={(e) => setTags(e.target.value)}
            className="w-full px-4 py-2.5 rounded-full border border-transparent bg-[#F1F4F9] text-sm text-[#1E293B] focus:outline-none focus:border-[#F5C431] focus:bg-white"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-[#5B677B]">周期（可选，到期自动归档并评级）</label>
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                }}
                className="text-[11px] font-medium text-[#94A3B8] hover:text-[#1E293B]"
              >
                清除
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <span className="block text-[11px] text-[#94A3B8] mb-1">开始日期</span>
              <DatePillInput
                value={startDate}
                onChange={setStartDate}
                className="w-full py-2.5 px-3 rounded-full bg-[#F1F4F9] text-xs"
              />
            </div>
            <div>
              <span className="block text-[11px] text-[#94A3B8] mb-1">结束日期</span>
              <DatePillInput
                value={endDate}
                onChange={setEndDate}
                className="w-full py-2.5 px-3 rounded-full bg-[#F1F4F9] text-xs"
              />
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">频率</label>
            <div className="grid grid-cols-3 gap-1 bg-[#F1F4F9] p-1 rounded-full">
              {(
                [
                  ['daily', '每日'],
                  ['weekly', '每周'],
                  ['monthly', '每月'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setCycleType(k)}
                  className={`py-2 text-xs font-bold rounded-full transition ${
                    cycleType === k ? 'bg-[#F5C431] text-[#1E293B] shadow-xs' : 'text-[#5B677B]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-[#5B677B] block mb-1.5">目标次数</label>
            <div className="flex items-center justify-between bg-[#F1F4F9] rounded-full p-1">
              <button
                type="button"
                onClick={() => setTargetCount((n) => Math.max(1, n - 1))}
                className="w-9 h-9 rounded-full bg-white text-[#1E293B] flex items-center justify-center shadow-xs active:scale-90 transition"
                aria-label="减少次数"
              >
                <ClayMinus className="w-4 h-4" />
              </button>
              <span className="text-sm font-bold text-[#1E293B] tabular-nums">{targetCount} 次</span>
              <button
                type="button"
                onClick={() => setTargetCount((n) => Math.min(99, n + 1))}
                className="w-9 h-9 rounded-full bg-[#F5C431] text-[#1E293B] flex items-center justify-center shadow-xs active:scale-90 transition"
                aria-label="增加次数"
              >
                <ClayPlus className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
    </SubpageShell>
  );
}
