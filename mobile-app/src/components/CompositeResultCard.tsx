import { useState } from 'react';
import { Bell, CheckCircle2, ChevronDown, ChevronUp, Circle, StickyNote } from 'lucide-react';
import { AgentCard } from '../lib/api';
import { CategoryBadge } from './CategoryIcon';
import { WaterWaveOrb } from './Charts';
import { EditableBill, EditableNote, EditableTaskCard, EditableTodo } from './EditDrawers';

interface CompositeProps {
  cards: AgentCard[];
  onEditBill?: (bill: EditableBill) => void;
  onEditTodo?: (todo: EditableTodo) => void;
  onEditNote?: (note: EditableNote) => void;
  onEditTaskCard?: (card: EditableTaskCard) => void;
  onToggleTodo?: (todoId: number) => Promise<void>;
}

const DEFAULT_VISIBLE = 6;

/** 对齐 Stitch v2 05 · 灵感综合结果卡片：已记 N 项 · 点击可修改 + 粉彩圆底条目 */
export function CompositeResultCard({
  cards,
  onEditBill,
  onEditTodo,
  onEditNote,
  onEditTaskCard,
  onToggleTodo,
}: CompositeProps) {
  const [expanded, setExpanded] = useState(false);
  const [toggledMap, setToggledMap] = useState<Record<number, boolean>>({});

  type Entry =
    | { kind: 'bill'; card: AgentCard; key: string }
    | { kind: 'todo'; card: AgentCard; item: { id: number; title: string; todoDate?: string; status?: string; tags?: string[] | string }; key: string }
    | { kind: 'note'; card: AgentCard; key: string }
    | { kind: 'task'; card: AgentCard; key: string };

  const entries: Entry[] = [];
  cards.forEach((card, cIdx) => {
    if (card.type === 'bill') {
      entries.push({ kind: 'bill', card, key: `b-${cIdx}-${String(card.data.id || cIdx)}` });
    } else if (card.type === 'todo' && Array.isArray(card.data.items)) {
      const items = card.data.items as Array<{ id: number; title: string; todoDate?: string; status?: string; tags?: string[] | string }>;
      items.forEach((it) => {
        entries.push({ kind: 'todo', card, item: it, key: `d-${it.id}` });
      });
    } else if (card.type === 'note' || card.type === 'reminder') {
      entries.push({ kind: 'note', card, key: `n-${cIdx}-${String(card.data.id || cIdx)}` });
    } else if (card.type === 'task_card' || card.type === 'checkin') {
      entries.push({ kind: 'task', card, key: `t-${cIdx}-${String(card.data.id || cIdx)}` });
    }
  });

  const totalCount = entries.length;
  const hiddenCount = !expanded && totalCount > DEFAULT_VISIBLE ? totalCount - DEFAULT_VISIBLE : 0;
  const visibleEntries = hiddenCount > 0 ? entries.slice(0, DEFAULT_VISIBLE) : entries;

  const bills = visibleEntries.filter((e): e is Extract<Entry, { kind: 'bill' }> => e.kind === 'bill');
  const todos = visibleEntries.filter((e): e is Extract<Entry, { kind: 'todo' }> => e.kind === 'todo');
  const notes = visibleEntries.filter((e): e is Extract<Entry, { kind: 'note' }> => e.kind === 'note');
  const tasks = visibleEntries.filter((e): e is Extract<Entry, { kind: 'task' }> => e.kind === 'task');

  const openBill = (c: AgentCard) => {
    if (!onEditBill || !Number(c.data.id)) return;
    const tags = Array.isArray(c.data.tags) ? (c.data.tags as string[]).join(',') : typeof c.data.tags === 'string' ? c.data.tags : '';
    onEditBill({
      id: Number(c.data.id),
      version: typeof c.data.version === 'number' ? c.data.version : undefined,
      flow_type: c.data.flowType === 'income' ? 'income' : 'expense',
      major_category: String(c.data.majorCategory || '其他'),
      minor_category: String(c.data.minorCategory || '未细分'),
      amount: c.data.amount !== undefined && c.data.amount !== null ? Number(c.data.amount) : null,
      bill_date: String(c.data.billDate || ''),
      note: String(c.data.note || ''),
      tags,
    });
  };

  const openNote = (c: AgentCard) => {
    if (!onEditNote || !Number(c.data.id)) return;
    const tags = Array.isArray(c.data.tags) ? (c.data.tags as string[]).join(',') : typeof c.data.tags === 'string' ? c.data.tags : '';
    onEditNote({
      id: Number(c.data.id),
      note_type: c.data.noteType === 'reminder' || c.type === 'reminder' ? 'reminder' : 'note',
      target_date: String(c.data.targetDate || ''),
      remind_at: c.data.remindAt ? String(c.data.remindAt) : null,
      content: String(c.data.content || c.title),
      tags,
      reminder_status: c.data.reminderStatus === 'done' ? 'done' : c.type === 'reminder' ? 'pending' : 'none',
    });
  };

  const openTask = (c: AgentCard) => {
    if (!onEditTaskCard || !Number(c.data.id)) return;
    onEditTaskCard({
      id: Number(c.data.id),
      name: String(c.data.name || c.title),
      description: String(c.data.description || ''),
      cycle_type: c.data.cycleType === 'daily' || c.data.cycleType === 'monthly' ? c.data.cycleType : 'weekly',
      target_count: Number(c.data.targetCount || 1),
      status: c.data.status === 'archived' ? 'archived' : 'active',
    });
  };

  const formatBillAmt = (card: AgentCard) => {
    const raw = card.data.amount;
    if (raw === null || raw === undefined) return card.statusTag || '待补金额';
    const n = Number(raw);
    if (!Number.isFinite(n)) return card.statusTag || '';
    return `${card.data.flowType === 'income' ? '+' : '-'}¥${n.toFixed(2)}`;
  };

  return (
    <article className="bg-white border border-[#E8ECF2] rounded-2xl shadow-xs overflow-hidden p-4 space-y-3">
      <header className="flex items-center justify-between">
        <span className="text-[13px] font-bold text-[#1E293B]">已记 {totalCount} 项</span>
        <span className="text-[11px] text-[#5B677B]">点击可修改</span>
      </header>

      <div className="space-y-3">
        {bills.length > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-[#5B677B] px-0.5">账单</div>
            <div className="space-y-1.5">
              {bills.map(({ card, key }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => openBill(card)}
                  className="w-full min-h-[48px] px-3 py-2 rounded-2xl bg-[#F8F9FB] hover:bg-[#F1F4F9] flex items-center justify-between gap-2.5 text-left active:scale-[0.99] transition"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CategoryBadge
                      majorCategory={String(card.data.majorCategory || '')}
                      minorCategory={String(card.data.minorCategory || '')}
                      flowType={card.data.flowType === 'income' ? 'income' : 'expense'}
                      size={34}
                      rounded="full"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#1E293B] truncate">{String(card.data.note || card.title)}</div>
                      <div className="text-[11px] text-[#5B677B] truncate">
                        {String(card.data.minorCategory || card.data.majorCategory || '')}
                        {card.data.billDate ? ` · ${String(card.data.billDate).slice(5)}` : ''}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`text-sm font-bold tabular-nums shrink-0 ${
                      card.data.flowType === 'income'
                        ? 'text-[#0C875E]'
                        : card.statusTag?.includes('待补')
                          ? 'text-[#A56A07]'
                          : 'text-[#1E293B]'
                    }`}
                  >
                    {formatBillAmt(card)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {todos.length > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-[#5B677B] px-0.5">待办</div>
            <div className="space-y-1.5">
              {todos.map(({ card, item, key }) => {
                const done = toggledMap[item.id] ?? (item.status === 'completed' || card.data.completed === true);
                return (
                  <div
                    key={key}
                    className="min-h-[48px] px-3 py-2 rounded-2xl bg-[#F8F9FB] flex items-center gap-2.5"
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        if (!onToggleTodo) return;
                        setToggledMap((p) => ({ ...p, [item.id]: !done }));
                        try {
                          await onToggleTodo(item.id);
                        } catch {
                          setToggledMap((p) => ({ ...p, [item.id]: done }));
                        }
                      }}
                      className="w-8 h-8 -ml-1 rounded-full bg-[#EEF2FF] flex items-center justify-center shrink-0"
                      aria-label="切换完成"
                    >
                      {done ? (
                        <CheckCircle2 className="w-4.5 h-4.5 text-[#0C875E]" />
                      ) : (
                        <Circle className="w-4.5 h-4.5 text-[#6366F1]" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onEditTodo?.({
                          id: item.id,
                          title: item.title,
                          todo_date: item.todoDate || String(card.data.todoDate || ''),
                          tags: Array.isArray(item.tags) ? item.tags.join(',') : item.tags || '',
                        })
                      }
                      className="flex-1 min-w-0 text-left flex items-center justify-between gap-2"
                    >
                      <span className={`text-sm font-semibold truncate ${done ? 'line-through text-[#94A3B8]' : 'text-[#1E293B]'}`}>
                        {item.title}
                      </span>
                      <span className="text-[11px] font-medium text-[#5B677B] tabular-nums shrink-0">
                        {(item.todoDate || String(card.data.todoDate || '')).slice(5)}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {notes.length > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-[#5B677B] px-0.5">笔记</div>
            <div className="space-y-1.5">
              {notes.map(({ card, key }) => {
                const isRem = card.type === 'reminder';
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => openNote(card)}
                    className="w-full min-h-[48px] px-3 py-2 rounded-2xl bg-[#F8F9FB] hover:bg-[#F1F4F9] flex items-center justify-between gap-2 text-left active:scale-[0.99] transition"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${isRem ? 'bg-[#FEF7DC] text-[#A56A07]' : 'bg-[#EEF2FF] text-[#6366F1]'}`}>
                        {isRem ? <Bell className="w-4 h-4" /> : <StickyNote className="w-4 h-4" />}
                      </span>
                      <span className="text-sm font-semibold text-[#1E293B] truncate">{card.title}</span>
                    </div>
                    <span className="text-[11px] font-medium text-[#A56A07] tabular-nums shrink-0">
                      {(card.subtitle || '').replace(/^20\d{2}-/, '')}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {tasks.length > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-[#5B677B] px-0.5">习惯</div>
            <div className="space-y-1.5">
              {tasks.map(({ card, key }) => {
                const m = (card.statusTag || '').match(/(\d+)\s*\/\s*(\d+)/);
                const orbDone = typeof card.data.done === 'number' ? card.data.done : m ? Number(m[1]) : null;
                const orbTarget = typeof card.data.target === 'number' ? card.data.target : m ? Number(m[2]) : null;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => openTask(card)}
                    className="w-full min-h-[48px] px-3 py-2 rounded-2xl bg-[#F8F9FB] hover:bg-[#F1F4F9] flex items-center justify-between gap-2 text-left active:scale-[0.99] transition"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#1E293B] truncate">{card.title}</div>
                      {card.subtitle && <div className="text-[11px] text-[#5B677B] truncate">{card.subtitle}</div>}
                    </div>
                    {card.type === 'checkin' && orbDone !== null && orbTarget && orbTarget > 0 ? (
                      <WaterWaveOrb done={orbDone} target={orbTarget} size={34} />
                    ) : (
                      card.statusTag && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#FEF7DC] text-[#713F12] text-xs font-bold tabular-nums shrink-0">
                          {card.statusTag}
                        </span>
                      )
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {totalCount > DEFAULT_VISIBLE && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full py-2 rounded-full bg-[#F1F4F9] text-xs font-semibold text-[#5B677B] flex items-center justify-center gap-1 hover:text-[#1E293B] transition"
        >
          {expanded ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              收起明细
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              展开其余 {hiddenCount} 项
            </>
          )}
        </button>
      )}
    </article>
  );
}
