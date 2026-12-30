import { useState } from 'react';
import { Bell, CheckCircle2, ChevronDown, ChevronUp, Circle, Receipt, StickyNote, Target } from 'lucide-react';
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

/**
 * 综合结果卡片：一次输入多个任务时合并为一张按业务分组的紧凑白卡片。
 * - 支持内联勾选待办、整行点击编辑（去掉重复铅笔图标）
 * - 超过 6 条时默认折叠其余明细，保留完整处理数量
 */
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

  // 展平所有条目供计数与折叠控制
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

  return (
    <article className="bg-white border border-[#f1f5f9] rounded-2xl shadow-sm overflow-hidden">
      {/* 顶部汇总头 */}
      <header className="px-4 py-3 bg-[#f8fafc] border-b border-[#f1f5f9] flex items-center justify-between">
        <span className="text-xs font-bold text-[#0f172a]">已处理 {totalCount} 项</span>
        <span className="text-[11px] text-[#64748b]">轻触条目可直接修改</span>
      </header>

      <div className="divide-y divide-[#f1f5f9]">
        {/* 账单分组 */}
        {bills.length > 0 && (
          <div className="px-4 py-2.5 space-y-1">
            <div className="text-[11px] font-semibold text-[#64748b] flex items-center gap-1 pb-0.5">
              <Receipt className="w-3.5 h-3.5 text-[#f59e0b]" />
              <span>账单</span>
            </div>
            {bills.map(({ card, key }) => (
              <button
                key={key}
                type="button"
                onClick={() => openBill(card)}
                className="w-full min-h-[44px] py-1.5 flex items-center justify-between gap-2.5 text-left active:opacity-70 transition"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <CategoryBadge
                    majorCategory={String(card.data.majorCategory || '')}
                    minorCategory={String(card.data.minorCategory || '')}
                    flowType={card.data.flowType === 'income' ? 'income' : 'expense'}
                    size={32}
                    rounded="lg"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#0f172a] truncate">{String(card.data.note || card.title)}</div>
                    <div className="text-[11px] text-[#64748b] truncate">
                      {String(card.data.majorCategory || '')} · {String(card.data.minorCategory || '')}
                      {card.data.billDate ? ` · ${String(card.data.billDate).slice(5)}` : ''}
                    </div>
                  </div>
                </div>
                <span
                  className={`text-sm font-semibold tabular-nums shrink-0 ${
                    card.data.flowType === 'income'
                      ? 'text-[#10b981]'
                      : card.statusTag?.includes('待补')
                        ? 'text-[#f59e0b]'
                        : 'text-[#0f172a]'
                  }`}
                >
                  {card.statusTag}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* 待办分组 */}
        {todos.length > 0 && (
          <div className="px-4 py-2.5 space-y-1">
            <div className="text-[11px] font-semibold text-[#64748b] flex items-center gap-1 pb-0.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#10b981]" />
              <span>待办</span>
            </div>
            {todos.map(({ card, item, key }) => {
              const done = toggledMap[item.id] ?? (item.status === 'completed' || card.data.completed === true);
              return (
                <div key={key} className="min-h-[44px] py-1 flex items-center gap-2.5">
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
                    className="w-8 h-8 -ml-1.5 flex items-center justify-center shrink-0"
                    aria-label="切换完成"
                  >
                    {done ? (
                      <CheckCircle2 className="w-5 h-5 text-[#10b981]" />
                    ) : (
                      <Circle className="w-5 h-5 text-[#cbd5e1]" />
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
                    <span className={`text-sm truncate ${done ? 'line-through text-[#94a3b8]' : 'text-[#0f172a]'}`}>
                      {item.title}
                    </span>
                    <span className="text-[11px] text-[#94a3b8] tabular-nums shrink-0">
                      {(item.todoDate || String(card.data.todoDate || '')).slice(5)}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* 提醒与记事分组 */}
        {notes.length > 0 && (
          <div className="px-4 py-2.5 space-y-1">
            <div className="text-[11px] font-semibold text-[#64748b] flex items-center gap-1 pb-0.5">
              <Bell className="w-3.5 h-3.5 text-[#f59e0b]" />
              <span>提醒与记事</span>
            </div>
            {notes.map(({ card, key }) => {
              const isRem = card.type === 'reminder';
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => openNote(card)}
                  className="w-full min-h-[44px] py-1.5 flex items-center justify-between gap-2 text-left active:opacity-70 transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isRem ? (
                      <Bell className="w-4 h-4 text-[#f59e0b] shrink-0" />
                    ) : (
                      <StickyNote className="w-4 h-4 text-[#64748b] shrink-0" />
                    )}
                    <span className="text-sm text-[#0f172a] truncate">{card.title}</span>
                  </div>
                  <span className="text-[11px] font-medium text-[#f59e0b] tabular-nums shrink-0">
                    {(card.subtitle || '').replace(/^20\d{2}-/, '')}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* 任务卡与打卡分组 */}
        {tasks.length > 0 && (
          <div className="px-4 py-2.5 space-y-1">
            <div className="text-[11px] font-semibold text-[#64748b] flex items-center gap-1 pb-0.5">
              <Target className="w-3.5 h-3.5 text-[#d97706]" />
              <span>任务与打卡</span>
            </div>
            {tasks.map(({ card, key }) => {
              const m = (card.statusTag || '').match(/(\d+)\s*\/\s*(\d+)/);
              const orbDone = typeof card.data.done === 'number' ? card.data.done : m ? Number(m[1]) : null;
              const orbTarget = typeof card.data.target === 'number' ? card.data.target : m ? Number(m[2]) : null;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => openTask(card)}
                  className="w-full min-h-[44px] py-1.5 flex items-center justify-between gap-2 text-left active:opacity-70 transition"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#0f172a] truncate">{card.title}</div>
                    {card.subtitle && <div className="text-[11px] text-[#64748b] truncate">{card.subtitle}</div>}
                  </div>
                  {card.type === 'checkin' && orbDone !== null && orbTarget && orbTarget > 0 ? (
                    <WaterWaveOrb done={orbDone} target={orbTarget} size={36} />
                  ) : (
                    card.statusTag && (
                      <span className="text-xs font-semibold text-[#0f172a] tabular-nums shrink-0">{card.statusTag}</span>
                    )
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 超出 6 条时的折叠按钮 */}
      {totalCount > DEFAULT_VISIBLE && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full py-2.5 border-t border-[#f1f5f9] bg-[#f8fafc] text-xs font-medium text-[#475569] flex items-center justify-center gap-1 hover:text-[#0f172a] transition"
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
