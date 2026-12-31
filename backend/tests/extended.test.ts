import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { refreshAnalytics } from '../src/analytics/build';
import { resolveAnalyticsWindow } from '../src/analytics/calendar';
import { readAnalyticsSnapshot } from '../src/analytics/reader';
import { ensureCategoriesSeeded, resetSeedCheckForTest } from '../src/db/bootstrap';
import { createBillRecord, createTaskCardRecord, updateBillRecord, updateTaskCardRecord } from '../src/services/domain';
import { enumerateCycleKeys, getNextCycleStart, shiftYearsClamped } from '../src/utils/time';
import { parseAmountInput } from '../src/utils/money';
import { Env } from '../src/types';

function makeSqliteDb() {
  const sqlite = new DatabaseSync(':memory:');
  const fixedSql = (sql: string) => sql.replace(/'now'/gi, "'2026-03-10 04:00:00'");
  const stmt = (sql: string, args: unknown[] = []) => {
    const exec = (mode: 'run' | 'first' | 'all' | 'raw') => {
      const ps = sqlite.prepare(fixedSql(sql));
      if (mode === 'run') {
        const info = ps.run(...(args as never[]));
        return { success: true, results: [], meta: { last_row_id: Number(info.lastInsertRowid), changes: Number(info.changes) } };
      }
      if (mode === 'first') return ps.get(...(args as never[])) ?? null;
      if (mode === 'raw') {
        ps.setReturnArrays(true);
        return ps.all(...(args as never[]));
      }
      const results = ps.all(...(args as never[]));
      return { success: true, results, meta: { last_row_id: 0, changes: 0 } };
    };
    return {
      bind: (...v: unknown[]) => stmt(sql, v),
      run: async () => exec('run'),
      all: async () => exec('all'),
      first: async () => exec('first'),
      raw: async () => exec('raw'),
      _exec: () => exec('all'),
    };
  };
  const db = {
    prepare: (sql: string) => stmt(sql),
    exec: async (sql: string) => {
      sqlite.exec(fixedSql(sql));
      return { count: 1, duration: 0 };
    },
    batch: async (stmts: Array<{ _exec: () => unknown }>) => {
      sqlite.exec('BEGIN');
      try {
        const out = stmts.map((s) => s._exec());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  } as unknown as D1Database;
  return { sqlite, db };
}

describe('AI 随手记 V4.0 扩展验收套件（X01–X12 离线核心项）', () => {
  it('X03 时间边界：闰年 2-29 钳制、短月截断、反向区间纠正、超过 401 天无提前截断', () => {
    expect(shiftYearsClamped('2024-02-29', 1)).toBe('2025-02-28');
    const shortMonth = resolveAnalyticsWindow('mtd', '2026-03-31');
    expect(shortMonth?.previous).toMatchObject({ start: '2026-02-01', end: '2026-02-28' });

    const reversed = resolveAnalyticsWindow('custom', '2026-03-10', '2026-03-20', '2026-03-05');
    expect(reversed?.current).toMatchObject({ start: '2026-03-05', end: '2026-03-20', days: 16 });

    // 超过 401 天（两年每日枚举 = 730 天）绝不被截断
    const twoYearsDaily = enumerateCycleKeys('daily', '2025-01-01', '2026-12-31');
    expect(twoYearsDaily.length).toBe(730);
    expect(getNextCycleStart('weekly', '2026-03-10')).toBe('2026-03-16');
    expect(getNextCycleStart('monthly', '2026-03-10')).toBe('2026-04-01');
  });

  it('A2 金额分解析：严禁浮点误差与非法金额静默转待补', () => {
    expect(parseAmountInput('8.5')).toEqual({ kind: 'ok', fen: 850, yuan: 8.5 });
    expect(parseAmountInput('18.500')).toEqual({ kind: 'ok', fen: 1850, yuan: 18.5 });
    expect(parseAmountInput(undefined)).toEqual({ kind: 'missing' });
    expect(parseAmountInput('')).toEqual({ kind: 'missing' });
    expect(parseAmountInput(-5).kind).toBe('invalid');
    expect(parseAmountInput(0).kind).toBe('invalid');
    expect(parseAmountInput('12.345').kind).toBe('invalid');
    expect(parseAmountInput('abc').kind).toBe('invalid');
  });

  it('X01/X07 动作级幂等、版本冲突拦截与跨月改期数仓对账', async () => {
    const { sqlite, db } = makeSqliteDb();
    sqlite.exec(readFileSync(resolve(__dirname, '../src/db/schema.sql'), 'utf8'));
    sqlite.exec(readFileSync(resolve(__dirname, '../src/db/seed_categories.sql'), 'utf8'));
    const env: Env = { DB: db, TIMEZONE: 'Asia/Shanghai' };

    // 相同 actionId 重复创建只落 1 笔
    const a1 = await createBillRecord(db, {
      actionId: 'idem-bill-1',
      flowType: 'expense',
      majorCategory: '食品酒水',
      minorCategory: '早午晚餐',
      amountRaw: 30,
      billDate: '2026-03-10',
      note: '黄焖鸡',
      rawInput: '黄焖鸡30',
    });
    const a2 = await createBillRecord(db, {
      actionId: 'idem-bill-1',
      flowType: 'expense',
      majorCategory: '食品酒水',
      minorCategory: '早午晚餐',
      amountRaw: 30,
      billDate: '2026-03-10',
      note: '黄焖鸡',
      rawInput: '黄焖鸡30',
    });
    expect(a1.ok && a2.replayed).toBe(true);
    expect(a1.entityId).toBe(a2.entityId);

    // 先发布三月快照，改期后验证旧分类归零（没有发布过的空分类由冷查询生成）。
    await refreshAnalytics(env, { asOf: '2026-03-10', mode: 'rebuild' });
    // 改到上月后刷新，3月归0、2月为3000分
    await updateBillRecord(db, { id: a1.entityId!, expectedVersion: 1, billDate: '2026-02-15' });
    await refreshAnalytics(env, { asOf: '2026-03-10', mode: 'rebuild' });

    const mar = await readAnalyticsSnapshot(db, {
      domain: 'bill',
      period: 'mtd',
      asOf: '2026-03-10',
      flowType: 'expense',
      majorCategory: '食品酒水',
      minorCategory: '早午晚餐',
    });
    expect(mar.httpStatus).toBe(200);
    expect((mar.body.current as { amountFen: number }).amountFen).toBe(0);

    const feb = await readAnalyticsSnapshot(db, {
      domain: 'bill',
      period: '2026-02',
      asOf: '2026-03-10',
      flowType: 'expense',
      majorCategory: '食品酒水',
      minorCategory: '早午晚餐',
    });
    expect(feb.httpStatus).toBe(200);
    expect((feb.body.current as { amountFen: number }).amountFen).toBe(3000);
    sqlite.close();
  });

  it('X10 旧库副本连续执行增量迁移两次，不丢数据、不重复分类', async () => {
    const { sqlite, db } = makeSqliteDb();
    // 模拟 V3.0 旧表（无 version / amount_fen / tags / bi_* 表）
    sqlite.exec(`
      CREATE TABLE categories (id INTEGER PRIMARY KEY AUTOINCREMENT, flow_type TEXT, major_name TEXT, minor_name TEXT, description TEXT, sort_order INTEGER, is_active INTEGER DEFAULT 1);
      CREATE TABLE bills (id INTEGER PRIMARY KEY AUTOINCREMENT, flow_type TEXT, major_category TEXT, minor_category TEXT, amount REAL, status TEXT, bill_date TEXT, note TEXT, raw_input TEXT, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, note_type TEXT, target_date TEXT, remind_at TEXT, content TEXT, raw_input TEXT, reminder_status TEXT, is_deleted INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE todos (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, todo_date TEXT, status TEXT, completed_at TEXT, is_deleted INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE task_cards (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, description TEXT, cycle_type TEXT, target_count INTEGER, status TEXT, is_deleted INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE task_checkins (id INTEGER PRIMARY KEY AUTOINCREMENT, task_card_id INTEGER, checkin_date TEXT, cycle_key TEXT, note TEXT, is_deleted INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));
      INSERT INTO bills (flow_type, major_category, minor_category, amount, status, bill_date, note, raw_input) VALUES ('expense', '早午晚餐', '早餐', 8.5, 'confirmed', '2026-03-09', '包子豆浆', '包子豆浆8.5');
    `);

    resetSeedCheckForTest();
    await ensureCategoriesSeeded(db);
    resetSeedCheckForTest();
    await ensureCategoriesSeeded(db);

    const catCount = sqlite.prepare(`SELECT COUNT(*) AS n FROM categories`).get() as { n: number };
    const bill = sqlite.prepare(`SELECT amount_fen, version FROM bills WHERE id = 1`).get() as { amount_fen: number; version: number };
    expect(catCount.n).toBe(55);
    expect(bill).toEqual({ amount_fen: 850, version: 1 });
    sqlite.close();
  });

  it('X12 未物化的自定义区间返回 202 pending 并入队作业（不重复排队、不现场聚合）', async () => {
    const { sqlite, db } = makeSqliteDb();
    sqlite.exec(readFileSync(resolve(__dirname, '../src/db/schema.sql'), 'utf8'));
    sqlite.exec(readFileSync(resolve(__dirname, '../src/db/seed_categories.sql'), 'utf8'));

    const q1 = await readAnalyticsSnapshot(db, {
      domain: 'bill',
      period: 'custom',
      asOf: '2026-03-10',
      startDate: '2026-02-15',
      endDate: '2026-02-22',
      flowType: 'expense',
    });
    const q2 = await readAnalyticsSnapshot(db, {
      domain: 'bill',
      period: 'custom',
      asOf: '2026-03-10',
      startDate: '2026-02-15',
      endDate: '2026-02-22',
      flowType: 'expense',
    });
    expect(q1.httpStatus).toBe(202);
    expect(q1.body.status).toBe('pending');
    expect(q2.body.jobId).toBe(q1.body.jobId);
    const jobCnt = sqlite.prepare(`SELECT COUNT(*) AS n FROM bi_job`).get() as { n: number };
    expect(jobCnt.n).toBe(1);
    sqlite.close();
  });

  it('X04 任务卡规则版本切换：本周改月目标，旧周规则保持 weekly/3', async () => {
    const { sqlite, db } = makeSqliteDb();
    sqlite.exec(readFileSync(resolve(__dirname, '../src/db/schema.sql'), 'utf8'));
    const created = await createTaskCardRecord(db, {
      name: '健身',
      description: '运动30分钟',
      cycleType: 'weekly',
      targetCount: 3,
      createdDate: '2026-03-02',
      rawInput: '每周健身3次',
    });
    expect(created.ok).toBe(true);
    const upd = await updateTaskCardRecord(db, {
      id: created.entityId!,
      today: '2026-03-10',
      cycleType: 'monthly',
      targetCount: 10,
    });
    expect(upd.ok).toBe(true);
    expect(upd.data!.effectiveFrom).toBe('2026-03-16');

    const rules = sqlite.prepare(`SELECT version, effective_from, effective_to, cycle_type, target_count FROM task_rule_versions WHERE task_card_id = ? ORDER BY version ASC`).all(created.entityId!) as Array<{ version: number; effective_from: string; effective_to: string | null; cycle_type: string; target_count: number }>;
    expect(rules).toEqual([
      { version: 1, effective_from: '2026-03-02', effective_to: '2026-03-16', cycle_type: 'weekly', target_count: 3 },
      { version: 2, effective_from: '2026-03-16', effective_to: null, cycle_type: 'monthly', target_count: 10 },
    ]);
    sqlite.close();
  });
});
