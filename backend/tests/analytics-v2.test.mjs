import { it, expect, afterEach, beforeEach, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import api from '../src/index';
import { issueToken, resolveAuthSecrets } from '../src/auth';
import { executeAgentTool } from '../src/agent/tools/index';
import { processPendingBiJobs, refreshAnalytics } from '../src/analytics/build';
import { readAnalyticsSnapshot } from '../src/analytics/reader';

const fixedSql = (sql) => sql.replace(/'now'/gi, "'2026-12-15 04:00:00'");
const NOW = '2026-12-15';
const ct = { date: NOW, time: '12:00', weekday: '周二', timezone: 'Asia/Shanghai' };

let sqlite, db, env, token, queries;
const pending = [];
const row = (sql, ...args) => sqlite.prepare(sql).get(...args);
const flush = async () => {
  while (pending.length) await Promise.all(pending.splice(0));
};

function stmt(sql, args = []) {
  function exec(mode) {
    queries.push(sql);
    const ps = sqlite.prepare(fixedSql(sql));
    if (mode === 'run') {
      const info = ps.run(...args);
      return { success: true, results: [], meta: { last_row_id: Number(info.lastInsertRowid), changes: Number(info.changes) } };
    }
    if (mode === 'first') return ps.get(...args) ?? null;
    if (mode === 'raw') {
      ps.setReturnArrays(true);
      return ps.all(...args);
    }
    const results = ps.all(...args);
    const meta = row('SELECT last_insert_rowid() last_row_id, changes() changes');
    return { success: true, results, meta };
  }
  return {
    bind: (...values) => stmt(sql, values),
    run: async () => exec('run'),
    all: async () => exec('all'),
    first: async (key) => {
      const value = exec('first');
      return key === undefined ? value : value?.[key] ?? null;
    },
    raw: async () => exec('raw'),
    _exec: () => exec('all'),
  };
}

async function request(path, method = 'GET', body) {
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const req = new Request('https://test.invalid/api/' + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await api.fetch(req, env, { waitUntil: (p) => pending.push(p) });
  return { status: res.status, data: await res.json() };
}

const tool = (name, args, raw = '测试') => executeAgentTool(name, args, env, ct, raw);

beforeEach(async () => {
  queries = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T04:00:00Z'));
  sqlite = new DatabaseSync(':memory:');
  for (const f of ['schema.sql', 'seed_categories.sql']) {
    sqlite.exec(fixedSql(readFileSync(resolve('src/db', f), 'utf8')));
  }
  db = {
    prepare: (sql) => stmt(sql),
    exec: async (sql) => {
      queries.push(sql);
      sqlite.exec(fixedSql(sql));
      return { count: 1, duration: 0 };
    },
    batch: async (statements) => {
      sqlite.exec('BEGIN');
      try {
        const out = statements.map((s) => s._exec());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
  env = { DB: db, ALLOW_DEV_DEFAULTS: 'true', TIMEZONE: 'Asia/Shanghai' };
  const cfg = resolveAuthSecrets(env);
  token = await issueToken(cfg.username, cfg.signingKey);
});

afterEach(async () => {
  try {
    await flush();
  } finally {
    sqlite.close();
    vi.useRealTimers();
  }
});

it('GC01 水位短路、仅活跃分类物化、重复强制刷新零旧版本堆积、删空归零', async () => {
  await tool('add_bill', {
    flow_type: 'expense',
    major_category: '食品酒水',
    minor_category: '早午晚餐',
    amount: 32,
    bill_date: '2026-12-15',
    note: '午饭',
    tags: ['大米先生'],
  });
  await tool('add_bill', {
    flow_type: 'expense',
    major_category: '行车交通',
    minor_category: '公共交通',
    amount: 6,
    bill_date: '2026-12-15',
    note: '地铁',
    tags: ['地铁'],
  });

  const r1 = await refreshAnalytics(env, { asOf: NOW, mode: 'rebuild' });
  expect(r1.snapshotsWritten).toBeGreaterThan(0);
  // 相比全笛卡尔积 55 分类 × 10+ 窗口（> 1700 行），活跃物化应远小于 250 行
  expect(row('SELECT COUNT(*) n FROM bi_snapshot').n).toBeLessThan(250);
  expect(row('SELECT COUNT(*) n FROM bi_snapshot').n).toBe(row('SELECT COUNT(*) n FROM bi_manifest').n);

  // 未产生新变更时 incremental 必须短路
  const skip = await refreshAnalytics(env, { asOf: NOW, mode: 'incremental' });
  expect(skip.skipped).toBe(true);
  expect(skip.snapshotsWritten).toBe(0);

  // 连续强制刷新 5 次后，bi_snapshot 绝不能膨胀
  for (let i = 0; i < 5; i++) {
    await refreshAnalytics(env, { asOf: NOW, mode: 'incremental', force: true });
  }
  expect(row('SELECT COUNT(*) n FROM bi_snapshot').n).toBe(row('SELECT COUNT(*) n FROM bi_manifest').n);

  // 删除唯一一笔交通账单：验证手动 DELETE 写 change_log + 后台刷新将旧分类快照覆盖为 0
  const delRes = await request('bills/2', 'DELETE');
  expect(delRes.status).toBe(200);
  await flush();

  const q = await request('analytics/query', 'POST', {
    domain: 'bill',
    period: 'mtd',
    asOf: NOW,
    flowType: 'expense',
    majorCategory: '行车交通',
    minorCategory: '公共交通',
  });
  expect(q.status).toBe(200);
  expect(q.data.current.amountFen).toBe(0);
  expect(q.data.current.confirmedCount).toBe(0);

  // 推进日期超过 2 天后，过期 as_of 快照自动清理
  await refreshAnalytics(env, { asOf: '2026-12-18', mode: 'incremental' });
  expect(row("SELECT COUNT(*) n FROM bi_snapshot WHERE as_of = '2026-12-15'").n).toBe(0);
});

it('JOB01 读隔离返回 202 后后台自动消费 bi_job，且 AI 工具首轮直出 ready', async () => {
  await tool('add_bill', {
    flow_type: 'expense',
    major_category: '食品酒水',
    minor_category: '早午晚餐',
    amount: 45,
    bill_date: '2026-12-03',
    note: '晚饭',
  });
  await refreshAnalytics(env, { asOf: NOW, mode: 'rebuild' });

  // 1a. reader.ts 严格只读隔离：缺快照返回 202 pending 且零原表聚合
  queries.length = 0;
  const pureRead = await readAnalyticsSnapshot(env.DB, {
    domain: 'bill',
    period: 'custom',
    startDate: '2026-12-01',
    endDate: '2026-12-05',
    asOf: NOW,
    flowType: 'expense',
  });
  expect(pureRead.httpStatus).toBe(202);
  expect(queries.join(' ')).not.toMatch(/\bbills\b|\bgroup\s+by\b/i);

  // 1b. /api/analytics/query 触发 waitUntil 消费 bi_job，完成后复读立刻 200 ready
  const first = await request('analytics/query', 'POST', {
    domain: 'bill',
    period: 'custom',
    startDate: '2026-12-01',
    endDate: '2026-12-05',
    asOf: NOW,
    flowType: 'expense',
  });
  expect(first.status).toBe(202);

  // waitUntil 执行后台 processPendingBiJobs 后再次读取应立刻 200 ready
  await flush();
  const second = await request('analytics/query', 'POST', {
    domain: 'bill',
    period: 'custom',
    startDate: '2026-12-01',
    endDate: '2026-12-05',
    asOf: NOW,
    flowType: 'expense',
  });
  expect(second.status).toBe(200);
  expect(second.data.current.amountFen).toBe(4500);
  expect(row("SELECT COUNT(*) n FROM bi_job WHERE status = 'pending'").n).toBe(0);

  // 2. AI 工具调用另一个未物化区间，应首轮直接返回 ready
  const aiRes = await tool('get_analytics_snapshot', {
    domain: 'bill',
    period: 'custom',
    start_date: '2026-12-02',
    end_date: '2026-12-06',
    flow_type: 'expense',
  });
  expect(aiRes.success).toBe(true);
  expect(aiRes.llmPayload.status).toBe('ready');
  expect(aiRes.llmPayload.current.amountFen).toBe(4500);
  expect(row("SELECT COUNT(*) n FROM bi_job WHERE status = 'pending'").n).toBe(0);

  // 验证 processPendingBiJobs 无任务时不报错
  expect(await processPendingBiJobs(env, 5)).toEqual({ processed: 0, failed: 0 });
});

it('MET01 账单二阶指标：预测、趋势、工作日周末对比、异常大额、标签与 Top 交易', async () => {
  // 历史基线：同小类均值约 30 元
  await tool('add_bill', { flow_type: 'expense', major_category: '食品酒水', minor_category: '早午晚餐', amount: 30, bill_date: '2026-11-05', note: '上月午饭1', tags: ['工作餐'] });
  await tool('add_bill', { flow_type: 'expense', major_category: '食品酒水', minor_category: '早午晚餐', amount: 30, bill_date: '2026-11-12', note: '上月午饭2', tags: ['工作餐'] });
  // 本月：含一笔异常大额 300 元（周末）+ 一笔常规 30 元（工作日）
  await tool('add_bill', { flow_type: 'expense', major_category: '食品酒水', minor_category: '早午晚餐', amount: 30, bill_date: '2026-12-10', note: '普通午饭', tags: ['工作餐'] });
  await tool('add_bill', { flow_type: 'expense', major_category: '食品酒水', minor_category: '早午晚餐', amount: 300, bill_date: '2026-12-12', note: '朋友聚餐', tags: ['聚餐', '周末'] });

  await refreshAnalytics(env, { asOf: NOW, mode: 'rebuild' });
  const r = await request('analytics/query', 'POST', { domain: 'bill', period: 'mtd', asOf: NOW, flowType: 'expense' });
  expect(r.status).toBe(200);
  const { current, comparisons, breakdown } = r.data;

  // 本月 15/31 天花了 330 元，预测全月 330 / 15 * 31 = 682 元 = 68200 分
  expect(current.amountFen).toBe(33000);
  expect(current.projection.isProjected).toBe(true);
  expect(current.projection.projectedAmountFen).toBe(68200);
  expect(current.structure.weekdayVsWeekend.weekdayAmountFen).toBe(3000);
  expect(current.structure.weekdayVsWeekend.weekendAmountFen).toBe(30000);
  expect(current.structure.concentration.top1RatioBp).toBe(10000);

  expect(comparisons.previous.amountFen).toBe(6000);
  expect(breakdown.risingCategories[0].majorCategory).toBe('食品酒水');
  expect(breakdown.trends.dailySeries).toHaveLength(15);
  expect(breakdown.trends.weeklySeries).toHaveLength(4);
  expect(breakdown.trends.monthlySeries).toHaveLength(6);
  expect(breakdown.anomalies.outliers).toHaveLength(1);
  expect(breakdown.anomalies.outliers[0].triggerReason).toBe('over_2x_category_avg');
  expect(breakdown.topTags[0]).toEqual({ tag: '聚餐', amountFen: 30000, count: 1 });
  expect(breakdown.topTransactions[0].amountFen).toBe(30000);
});

it('MET02 习惯连胜/薄弱星期/起止期截断 + 待办顺延与提醒履约 + 笔记 + 跨域总览', async () => {
  // 习惯：12-12 起每日 1 次，12-12/12-13/12-14 连续三天达标 → currentStreak = 3，不计算 12-12 之前的周期
  await tool('create_task_card', {
    name: '喝水',
    cycle_type: 'daily',
    target_count: 1,
    start_date: '2026-12-12',
    tags: ['健康'],
  });
  for (const d of ['2026-12-12', '2026-12-13', '2026-12-14']) {
    await tool('checkin_task_card', { task_card_id: 1, checkin_date: d });
  }
  // 已归档习惯（优秀）
  sqlite.prepare(
    `INSERT INTO task_cards (name, description, cycle_type, target_count, status, start_date, end_date, final_rate, result_label, tags, raw_input)
     VALUES ('阅读', '', 'daily', 1, 'archived', '2026-12-01', '2026-12-10', 100, '优秀', '阅读', '阅读')`,
  ).run();

  // 待办：一条逾期未完成（12-13）并手动顺延到今天 + 一条带提醒的今日待办并完成
  await tool('add_todos', { titles: ['报销单'], todo_date: '2026-12-13', tags: ['工作'] });
  await request('todos/postpone-overdue', 'POST', { today: NOW });
  await flush();
  await tool('add_reminder', { content: '交房租', target_date: NOW, remind_time: '09:00', tags: ['房租'] });
  await request('reminders/2/action', 'POST', { action: 'done', today: NOW });
  await flush();

  // 笔记
  await tool('add_note', { content: '测试灵感笔记内容', target_date: NOW, tags: ['健康', '灵感'] });
  await tool('add_bill', {
    flow_type: 'expense',
    major_category: '食品酒水',
    minor_category: '早午晚餐',
    amount: 50,
    bill_date: NOW,
    note: '健康沙拉',
    tags: ['健康'],
  });

  await refreshAnalytics(env, { asOf: NOW, mode: 'rebuild' });

  // 习惯域
  const taskRes = await request('analytics/query', 'POST', { domain: 'task', period: 'mtd', asOf: NOW });
  expect(taskRes.status).toBe(200);
  const drink = taskRes.data.breakdown.tasks.find((t) => t.name === '喝水');
  expect(drink.currentStreak).toBe(3);
  expect(drink.bestStreak).toBe(3);
  expect(taskRes.data.current.archivedSummary).toMatchObject({ total: 1, excellent: 1, completed: 0, failed: 0 });
  expect(taskRes.data.breakdown.weekdayDistribution).toHaveLength(7);

  // 待办域（含提醒履约与顺延榜）
  const todoRes = await request('analytics/query', 'POST', { domain: 'todo', period: 'mtd', asOf: NOW });
  expect(todoRes.status).toBe(200);
  expect(todoRes.data.current.postponeCount).toBe(1);
  expect(todoRes.data.current.reminderStats).toMatchObject({ total: 1, doneCount: 1, pendingCount: 0, onTimeRateBp: 10000 });
  expect(todoRes.data.breakdown.chronicPostponed[0].title).toBe('报销单');

  // 笔记域
  const noteRes = await request('analytics/query', 'POST', { domain: 'note', period: 'mtd', asOf: NOW });
  expect(noteRes.status).toBe(200);
  expect(noteRes.data.current.pureNoteCount).toBe(1);
  expect(noteRes.data.current.totalChars).toBe(8);
  expect(noteRes.data.breakdown.topTags[0].tag).toBe('健康');

  // 跨域总览
  const ovRes = await request('analytics/query', 'POST', { domain: 'overview', period: 'mtd', asOf: NOW });
  expect(ovRes.status).toBe(200);
  expect(ovRes.data.comparisons.previous).toBeDefined();
  expect(ovRes.data.breakdown.crossDomainTags[0].tag).toBe('健康');
  expect(ovRes.data.breakdown.crossDomainTags[0].totalHits).toBe(3);
  expect(ovRes.data.breakdown.highlights.some((h) => h.type === 'task_streak')).toBe(true);
});
