import { useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Circle,
  Download,
  FileSpreadsheet,
  MessageSquareWarning,
  Pencil,
  Receipt,
  Sparkles,
  StickyNote,
  Target,
} from 'lucide-react';
import { AgentCard, ApiClient } from '../lib/api';
import { downloadExcelFile } from '../lib/download';
import { CategoryBadge } from './CategoryIcon';
import { WaterWaveOrb } from './Charts';
import { EditableBill, EditableNote, EditableTaskCard, EditableTodo } from './EditDrawers';

function CardIcon({ type, isIncome }: { type: AgentCard['type']; isIncome?: boolean }) {
  const cls = 'w-[18px] h-[18px] shrink-0';
  switch (type) {
    case 'bill':
      return <Receipt className={`${cls} ${isIncome ? 'text-[#10b981]' : 'text-[#f59e0b]'}`} />;
    case 'reminder':
      return <Bell className={`${cls} text-[#f59e0b]`} />;
    case 'note':
      return <StickyNote className={`${cls} text-[#475569]`} />;
    case 'todo':
      return <CheckCircle2 className={`${cls} text-[#10b981]`} />;
    case 'task_card':
    case 'checkin':
      return <Target className={`${cls} text-[#d97706] stroke-[2.2]`} />;
    case 'export':
      return <FileSpreadsheet className={`${cls} text-[#10b981]`} />;
    case 'feedback':
      return <MessageSquareWarning className={`${cls} text-[#ea580c] stroke-[2.2]`} />;
    default:
      return <Sparkles className={`${cls} text-[#f59e0b]`} />;
  }
}

function parseCheckinRatio(card: AgentCard): { done: number; target: number } | null {
  if (typeof card.data.done === 'number' && typeof card.data.target === 'number' && card.data.target > 0) {
    return { done: card.data.done, target: card.data.target };
  }
  const m = (card.statusTag || '').match(/(\d+)\s*\/\s*(\d+)/);
  if (m) return { done: Number(m[1]), target: Number(m[2]) };
  return null;
}

/** 严格对齐 Stitch 优化版助手主页的极简无色条纯白卡片 */
export function AgentCardView({
  card,
  api,
  onEditBill,
  onEditTodo,
  onEditNote,
  onEditTaskCard,
  onToggleTodo,
  onUnauthorized,
  onToast,
}: {
  card: AgentCard;
  api: ApiClient;
  onEditBill?: (bill: EditableBill) => void;
  onEditTodo?: (todo: EditableTodo) => void;
  onEditNote?: (note: EditableNote) => void;
  onEditTaskCard?: (card: EditableTaskCard) => void;
  onToggleTodo?: (todoId: number) => Promise<void>;
  onUnauthorized?: () => void;
  onToast: (msg: string) => void;
}) {
  const [downloading, setDownloading] = useState(false);
  const [toggledMap, setToggledMap] = useState<Record<number, boolean>>({});
  const isDeleted = Boolean(card.data.deleted);

  const handleDownload = async () => {
    const exportId = String(card.data.exportId || '');
    const filename = String(card.data.filename || 'AI随手记报表.xlsx');
    if (!exportId || downloading) return;
    setDownloading(true);
    try {
      const msg = await downloadExcelFile(api, exportId, filename, onUnauthorized);
      if (msg) onToast(msg);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '下载失败');
    } finally {
      setDownloading(false);
    }
  };

  const canEditBill = card.type === 'bill' && !isDeleted && Number(card.data.id) > 0 && Boolean(onEditBill);
  const canEditNote = (card.type === 'note' || card.type === 'reminder') && !isDeleted && Number(card.data.id) > 0 && Boolean(onEditNote);
  const canEditTask = card.type === 'task_card' && !isDeleted && Number(card.data.id) > 0 && Boolean(onEditTaskCard);
  const isEditable = canEditBill || canEditNote || canEditTask;

  const cardTags: string[] = Array.isArray(card.data.tags)
    ? (card.data.tags as unknown[]).map((t) => String(t).trim()).filter(Boolean)
    : typeof card.data.tags === 'string'
      ? card.data.tags.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean)
      : [];

  const triggerCardEdit = () => {
    if (canEditBill && onEditBill) {
      onEditBill({
        id: Number(card.data.id),
        version: typeof card.data.version === 'number' ? card.data.version : undefined,
        flow_type: card.data.flowType === 'income' ? 'income' : 'expense',
        major_category: String(card.data.majorCategory || '其他'),
        minor_category: String(card.data.minorCategory || '未细分'),
        amount: card.data.amount !== undefined && card.data.amount !== null ? Number(card.data.amount) : null,
        bill_date: String(card.data.billDate || ''),
        note: String(card.data.note || ''),
        tags: cardTags.join(','),
      });
    } else if (canEditNote && onEditNote) {
      onEditNote({
        id: Number(card.data.id),
        note_type: card.data.noteType === 'reminder' || card.type === 'reminder' ? 'reminder' : 'note',
        target_date: String(card.data.targetDate || ''),
        remind_at: card.data.remindAt ? String(card.data.remindAt) : null,
        content: String(card.data.content || card.title),
        tags: cardTags.join(','),
        reminder_status:
          card.data.reminderStatus === 'done'
            ? 'done'
            : card.type === 'reminder'
              ? 'pending'
              : 'none',
      });
    } else if (canEditTask && onEditTaskCard) {
      onEditTaskCard({
        id: Number(card.data.id),
        name: String(card.data.name || card.title),
        description: String(card.data.description || ''),
        cycle_type:
          card.data.cycleType === 'daily' || card.data.cycleType === 'monthly' ? card.data.cycleType : 'weekly',
        target_count: Number(card.data.targetCount || 1),
        status: card.data.status === 'archived' ? 'archived' : 'active',
        tags: cardTags.join(','),
      });
    }
  };

  const todoItems =
    card.type === 'todo' && Array.isArray(card.data.items)
      ? (card.data.items as Array<{ id: number; title: string; todoDate?: string; status?: string; tags?: string[] | string }>)
      : [];

  return (
    <article
      onClick={isEditable ? triggerCardEdit : undefined}
      className={`mt-2 bg-white border border-[#f1f5f9] rounded-xl px-3.5 py-2.5 shadow-sm ${
        isEditable ? 'cursor-pointer active:scale-[0.99] transition' : ''
      } ${isDeleted ? 'opacity-55' : ''}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {card.type === 'bill' ? (
            <CategoryBadge
              majorCategory={String(card.data.majorCategory || '')}
              minorCategory={String(card.data.minorCategory || '')}
              flowType={card.data.flowType === 'income' ? 'income' : 'expense'}
              size={36}
              rounded="full"
            />
          ) : (
            <span
              className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                card.type === 'task_card' || card.type === 'checkin'
                  ? 'bg-[#fef3c7]'
                  : card.type === 'feedback'
                    ? 'bg-[#fff7ed]'
                    : 'bg-[#f8fafc]'
              }`}
            >
              <CardIcon type={card.type} isIncome={card.data.flowType === 'income'} />
            </span>
          )}
          <div className="min-w-0">
            <div
              className={`text-sm font-semibold text-[#0f172a] leading-tight ${
                card.type === 'note' || card.type === 'reminder' || card.type === 'feedback' ? 'line-clamp-3 leading-snug' : 'truncate'
              }`}
            >
              {card.title}
            </div>
            {card.subtitle && card.type !== 'feedback' && (
              <div className="text-xs text-[#475569] mt-0.5 truncate leading-tight">{card.subtitle}</div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {card.type === 'feedback' ? (
            <span
              className="w-7 h-7 rounded-full bg-[#ecfdf5] text-[#059669] flex items-center justify-center shrink-0"
              aria-label="已收集"
              title="已收集"
            >
              <CheckCircle2 className="w-4 h-4 stroke-[2.2]" />
            </span>
          ) : card.type === 'checkin' && !isDeleted ? (
            (() => {
              const ratio = parseCheckinRatio(card);
              if (ratio) {
                return <WaterWaveOrb done={ratio.done} target={ratio.target} size={42} />;
              }
              return (
                <div className="flex items-center gap-1.5">
                  {card.statusTag && <span className="text-xs font-semibold text-[#475569] tabular-nums">{card.statusTag}</span>}
                  <span className="w-8 h-8 rounded-full bg-[#ecfdf5] flex items-center justify-center text-[#10b981]">
                    <CheckCircle2 className="w-5 h-5" />
                  </span>
                </div>
              );
            })()
          ) : (
            <>
              {card.statusTag && (
                <span
                  className={`text-sm font-semibold tabular-nums ${
                    isDeleted
                      ? 'text-[#94a3b8] line-through'
                      : card.data.flowType === 'income'
                        ? 'text-[#10b981]'
                        : card.statusTag.includes('待补')
                          ? 'text-[#f59e0b]'
                          : 'text-[#0f172a]'
                  }`}
                >
                  {card.statusTag}
                </span>
              )}
              {isEditable && (
                <span className="w-8 h-8 rounded-full hover:bg-[#f8fafc] flex items-center justify-center text-[#475569]">
                  <Pencil className="w-4 h-4" />
                </span>
              )}
            </>
          )}
        </div>
      </div>

      {todoItems.length > 0 && (
        <div className="mt-3 pt-3 border-t border-[#f1f5f9] space-y-2">
          {todoItems.map((item) => {
            const done = toggledMap[item.id] ?? (item.status === 'completed' || card.data.completed === true);
            return (
              <div key={item.id} className="flex items-center gap-2.5 text-sm">
                <button
                  type="button"
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (!onToggleTodo) return;
                    setToggledMap((prev) => ({ ...prev, [item.id]: !done }));
                    try {
                      await onToggleTodo(item.id);
                    } catch {
                      setToggledMap((prev) => ({ ...prev, [item.id]: done }));
                    }
                  }}
                  className="shrink-0"
                >
                  {done ? <CheckCircle2 className="w-4.5 h-4.5 text-[#10b981]" /> : <Circle className="w-4.5 h-4.5 text-[#cbd5e1]" />}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditTodo?.({
                      id: item.id,
                      title: item.title,
                      todo_date: item.todoDate || String(card.data.todoDate || ''),
                      tags: Array.isArray(item.tags) ? item.tags.join(',') : item.tags || '',
                    });
                  }}
                  className={`flex-1 text-left truncate ${done ? 'line-through text-[#94a3b8]' : 'text-[#0f172a] font-medium'}`}
                >
                  {item.title}
                </button>
                <Pencil className="w-3.5 h-3.5 text-[#94a3b8] shrink-0" />
              </div>
            );
          })}
        </div>
      )}

      {card.type === 'export' && (
        <div className="mt-3 pt-3 border-t border-[#f1f5f9] flex items-center justify-between gap-2">
          <span className="text-xs text-[#475569]">分类汇总 + 原始明细</span>
          <button
            type="button"
            disabled={downloading}
            onClick={(e) => {
              e.stopPropagation();
              handleDownload();
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#ffd84d] hover:bg-[#d9b841] text-black text-xs font-semibold px-3.5 py-1.5 active:scale-95 transition disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            {downloading ? '下载中…' : '下载 Excel'}
          </button>
        </div>
      )}
    </article>
  );
}
