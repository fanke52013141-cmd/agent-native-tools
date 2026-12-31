import * as XLSX from 'xlsx';
import { toShanghaiDateTimeStr } from '../utils/time';
import { getBillStats, getNoteStats, getTaskCardStats, getTodoStats } from './stats';

export type ExportDomain = 'all' | 'bill' | 'task' | 'todo' | 'note';
export type ExportContentType = 'both' | 'analysis' | 'detail';

export interface GeneratedExcelReport {
  filename: string;
  bytes: Uint8Array;
  base64: string;
  sizeBytes: number;
  summaryText: string;
  sheets: string[];
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function cycleLabel(cycleType: string): string {
  if (cycleType === 'daily') return '每天';
  if (cycleType === 'weekly') return '每周';
  if (cycleType === 'monthly') return '每月';
  return cycleType;
}

/** 防 Excel 公式注入：文本以 = + - @ 开头时前置单引号 */
function safeText(v: string | null | undefined): string {
  const s = String(v ?? '').trim();
  if (/^[=+\-@]/.test(s)) return `'${s}`;
  return s;
}

/** 构造数值百分比单元格（0~1 浮点 + 0.00% 格式，支持 Excel 原生排序和图表，彻底消除绿色文本警告） */
function pctCell(percent0to100: number): XLSX.CellObject {
  return { t: 'n', v: Math.round(percent0to100 * 100) / 10000, z: '0.00%' };
}

/** 构造人民币金额数值单元格 */
function moneyCell(val: number): XLSX.CellObject {
  return { t: 'n', v: Math.round(val * 100) / 100, z: '#,##0.00' };
}

/** 按中文双倍字符宽自动估算最佳列宽 */
function autoColWidths(rows: Array<Array<unknown>>): Array<{ wch: number }> {
  const maxLens: number[] = [];
  for (const row of rows) {
    row.forEach((cell, idx) => {
      const val =
        cell && typeof cell === 'object' && 'v' in (cell as Record<string, unknown>)
          ? String((cell as { v: unknown }).v ?? '')
          : String(cell ?? '');
      let width = 0;
      for (const ch of val) {
        width += ch.charCodeAt(0) > 255 ? 2.1 : 1.1;
      }
      maxLens[idx] = Math.min(44, Math.max(maxLens[idx] || 10, Math.ceil(width) + 3));
    });
  }
  return maxLens.map((wch) => ({ wch }));
}

function appendDetailSheet(wb: XLSX.WorkBook, name: string, headers: string[], bodyRows: Array<Array<unknown>>, sheets: string[]) {
  const allRows: Array<Array<unknown>> = [headers, ...bodyRows];
  const ws = XLSX.utils.aoa_to_sheet(allRows);
  ws['!cols'] = autoColWidths(allRows);
  if (headers.length > 0) {
    const endCol = XLSX.utils.encode_col(headers.length - 1);
    ws['!autofilter'] = { ref: `A1:${endCol}${Math.max(1, allRows.length)}` };
  }
  XLSX.utils.book_append_sheet(wb, ws, name);
  sheets.push(name);
}

/**
 * 纯数据 Excel 报表生成器（V3.1 终审升级版，不经大模型直出）：
 * - 金额与占比全部写为真实 Excel 数值 + 格式（#,##0.00 / 0.00%），原生支持排序/透视/画图
 * - 所有时间统一转为东八区 YYYY-MM-DD HH:mm
 * - 单板块导出保持经典双 Sheet（分类汇总 + 原始明细）；全板块综合导出按模块分表（开启首行筛选）
 */
export async function generateDualSheetExcel(params: {
  db: D1Database;
  domain: ExportDomain;
  contentType: ExportContentType;
  start: string;
  end: string;
  periodLabel: string;
  today: string;
}): Promise<GeneratedExcelReport> {
  const { db, domain, contentType, start, end, periodLabel, today } = params;

  const includeBill = domain === 'all' || domain === 'bill';
  const includeTask = domain === 'all' || domain === 'task';
  const includeTodo = domain === 'all' || domain === 'todo';
  const includeNote = domain === 'all' || domain === 'note';

  const [expenseStats, incomeStats, taskStats, todoStats, noteStats] = await Promise.all([
    includeBill ? getBillStats(db, start, end, 'expense', today) : Promise.resolve(null),
    includeBill ? getBillStats(db, start, end, 'income', today) : Promise.resolve(null),
    includeTask ? getTaskCardStats(db, start, end, today) : Promise.resolve(null),
    includeTodo ? getTodoStats(db, start, end) : Promise.resolve(null),
    includeNote ? getNoteStats(db, start, end) : Promise.resolve(null),
  ]);

  const wb = XLSX.utils.book_new();
  const sheets: string[] = [];

  // ============ Sheet 1: 分类汇总（纯数值） ============
  if (contentType === 'both' || contentType === 'analysis') {
    const rows: Array<Array<unknown>> = [];
    rows.push(['统计周期', periodLabel, '起止日期', `${start} ~ ${end}`]);
    rows.push([]);

    if (expenseStats && incomeStats) {
      rows.push(['', '总支出', '有效笔数', '日均支出', '待补金额笔数']);
      rows.push([
        '支出分类统计',
        moneyCell(expenseStats.totalAmount),
        expenseStats.totalCount,
        moneyCell(expenseStats.dailyAverage),
        expenseStats.pendingAmountCount,
      ]);
      rows.push(['分组名称', '总支出', '占比', '笔数']);
      for (const m of expenseStats.majors) {
        rows.push([m.majorCategory, moneyCell(m.amount), pctCell(m.ratio), m.count]);
      }
      rows.push([]);

      rows.push(['支出大类', '小类名称', '小类支出', '占大类比例', '占总支出比例', '笔数']);
      for (const m of expenseStats.majors) {
        for (const sub of m.minors) {
          rows.push([
            m.majorCategory,
            sub.minorCategory,
            moneyCell(sub.amount),
            pctCell(sub.ratioOfMajor),
            pctCell(sub.ratioOfTotal),
            sub.count,
          ]);
        }
      }
      rows.push([]);

      rows.push(['', '总收入', '收入笔数', '净结余']);
      rows.push([
        '收入分类统计',
        moneyCell(incomeStats.totalAmount),
        incomeStats.totalCount,
        moneyCell(incomeStats.totalAmount - expenseStats.totalAmount),
      ]);
      rows.push(['分组名称', '总收入', '占比', '笔数']);
      for (const m of incomeStats.majors) {
        rows.push([m.majorCategory, moneyCell(m.amount), pctCell(m.ratio), m.count]);
      }
      if (incomeStats.majors.some((m) => m.minors.length > 0)) {
        rows.push(['收入大类', '小类名称', '小类收入', '占大类比例', '笔数']);
        for (const m of incomeStats.majors) {
          for (const sub of m.minors) {
            rows.push([m.majorCategory, sub.minorCategory, moneyCell(sub.amount), pctCell(sub.ratioOfMajor), sub.count]);
          }
        }
      }
      rows.push([]);
    }

    if (taskStats) {
      rows.push(['习惯统计汇总', '进行中习惯数', '周期打卡次数', '综合完成率']);
      rows.push(['合计', taskStats.activeCount, taskStats.totalPeriodCheckins, pctCell(taskStats.overallCompletionRate)]);
      rows.push(['习惯名称', '习惯周期', '周期打卡', '周期目标', '完成率', '状态']);
      for (const c of taskStats.cards) {
        rows.push([
          safeText(c.name),
          `${cycleLabel(c.cycleType)}${c.targetCount}次`,
          c.periodCheckins,
          c.periodTarget,
          pctCell(c.completionRate),
          c.status === 'active' ? '进行中' : '已归档',
        ]);
      }
      rows.push([]);
    }

    if (todoStats) {
      rows.push(['待办统计汇总', '总数', '已完成', '未完成', '完成率']);
      rows.push(['合计', todoStats.totalCount, todoStats.completedCount, todoStats.pendingCount, pctCell(todoStats.completionRate)]);
      rows.push(['日期', '总数', '已完成', '未完成', '完成率']);
      for (const d of todoStats.dailyBreakdown) {
        rows.push([d.date, d.total, d.completed, d.pending, pctCell(d.completionRate)]);
      }
      rows.push([]);
    }

    if (noteStats) {
      rows.push(['记事提醒汇总', '总条数', '纯记事', '提醒数', '已提醒', '提醒完成率']);
      rows.push([
        '合计',
        noteStats.totalCount,
        noteStats.pureNoteCount,
        noteStats.reminderCount,
        noteStats.reminderDoneCount,
        pctCell(noteStats.reminderDoneRate),
      ]);
    }

    const wsSummary = XLSX.utils.aoa_to_sheet(rows);
    wsSummary['!cols'] = autoColWidths(rows);
    XLSX.utils.book_append_sheet(wb, wsSummary, '分类汇总');
    sheets.push('分类汇总');
  }

  // ============ 明细工作表（全板块按模块独立分表可筛选；单板块为「原始明细」） ============
  if (contentType === 'both' || contentType === 'detail') {
    const isMultiDomain = domain === 'all';

    if (expenseStats && incomeStats) {
      const allBills = [...expenseStats.items, ...incomeStats.items].sort((a, b) =>
        a.bill_date === b.bill_date ? b.id - a.id : a.bill_date < b.bill_date ? 1 : -1,
      );
      const body = allBills.map((b) => [
        `B${b.id}`,
        b.bill_date,
        b.flow_type === 'expense' ? '支出' : '收入',
        b.major_category,
        b.minor_category,
        b.amount === null ? '' : moneyCell(b.amount),
        b.status === 'confirmed' ? '已确认' : '待补金额',
        safeText(b.tags || ''),
        safeText(b.note),
      ]);
      appendDetailSheet(
        wb,
        isMultiDomain ? '账单明细' : '原始明细',
        ['编号', '日期', '收支', '大类', '小类', '金额', '状态', '标签', '备注'],
        body,
        sheets,
      );
    }

    if (taskStats) {
      const body = taskStats.checkinDetails.map((c) => [
        `C${c.id}`,
        safeText(c.taskName),
        cycleLabel(c.cycleType),
        c.checkinDate,
        safeText(c.note),
        toShanghaiDateTimeStr(c.createdAt),
      ]);
      appendDetailSheet(
        wb,
        isMultiDomain ? '任务打卡明细' : '原始明细',
        ['编号', '习惯名称', '周期', '打卡日期', '备注', '记录时间(东八区)'],
        body,
        sheets,
      );
    }

    if (todoStats) {
      const body = todoStats.items.map((t) => [
        `D${t.id}`,
        t.todo_date,
        safeText(t.title),
        safeText(t.tags || ''),
        t.status === 'completed' ? '已完成' : '未完成',
        toShanghaiDateTimeStr(t.completed_at),
      ]);
      appendDetailSheet(
        wb,
        isMultiDomain ? '每日待办明细' : '原始明细',
        ['编号', '日期', '待办事项', '标签', '状态', '完成时间(东八区)'],
        body,
        sheets,
      );
    }

    if (noteStats) {
      const body = noteStats.items.map((n) => [
        `N${n.id}`,
        n.target_date,
        n.note_type === 'reminder' ? '提醒' : '记事',
        n.remind_at || '',
        n.note_type === 'reminder' ? (n.reminder_status === 'done' ? '已提醒' : '待提醒') : '',
        safeText(n.tags || ''),
        safeText(n.content),
      ]);
      appendDetailSheet(
        wb,
        isMultiDomain ? '记事提醒明细' : '原始明细',
        ['编号', '日期', '类型', '提醒时刻', '状态', '标签', '内容'],
        body,
        sheets,
      );
    }
  }

  const outArray = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array;
  const bytes = outArray instanceof Uint8Array ? outArray : new Uint8Array(outArray);
  const base64 = uint8ToBase64(bytes);

  const domainZh: Record<ExportDomain, string> = {
    all: '综合报表',
    bill: '账单报表',
    task: '任务报表',
    todo: '待办报表',
    note: '记事报表',
  };
  const filename = `AI随手记_${domainZh[domain]}_${start}_${end}.xlsx`;

  return {
    filename,
    bytes,
    base64,
    sizeBytes: bytes.byteLength,
    summaryText: `${periodLabel} · ${sheets.join(' / ')}`,
    sheets,
  };
}
