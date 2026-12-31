import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildDateAnchorText, getMonthBounds, getTaskCycleKey, resolvePeriodRange, toShanghaiDateTimeStr } from '../src/utils/time';
import { normalizeTags, parseTags } from '../src/utils/tags';
import { issueToken, resolveAuthSecrets, verifyToken } from '../src/auth';
import { generateDualSheetExcel } from '../src/services/excel';
import { getNoteStats, getTaskCardStats } from '../src/services/stats';
import { executeAgentTool } from '../src/agent/tools/index';
import { resolveValidCategory } from '../src/agent/tools/bills';
import { assembleDynamicContext } from '../src/agent/context';
import { loadCompressedHistory, normalizeGeminiContents } from '../src/agent/compressor';
import { recordNegativeFeedback, runWeeklyPromptOptimization } from '../src/agent/optimizer';
import { ClientTimeInfo, Env } from '../src/types';

function createInMemoryD1(): D1Database {
  const sqlite = new DatabaseSync(':memory:');
  const schema = readFileSync(resolve(__dirname, '../src/db/schema.sql'), 'utf-8');
  const seed = readFileSync(resolve(__dirname, '../src/db/seed_categories.sql'), 'utf-8');
  sqlite.exec(schema);
  sqlite.exec(seed);

  const makeStmt = (sql: string, bound: unknown[] = []) => ({
    bind(...params: unknown[]) {
      return makeStmt(sql, params);
    },
    async all<T = Record<string, unknown>>() {
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as T[];
      return { results: rows, success: true, meta: {} };
    },
    async first<T = Record<string, unknown>>() {
      const row = sqlite.prepare(sql).get(...(bound as never[])) as T | undefined;
      return row ?? null;
    },
    async run() {
      const info = sqlite.prepare(sql).run(...(bound as never[]));
      return { success: true, meta: { last_row_id: Number(info.lastInsertRowid), changes: Number(info.changes) } };
    },
  });

  return {
    prepare(sql: string) {
      return makeStmt(sql);
    },
    async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  } as unknown as D1Database;
}

const TEST_TIME: ClientTimeInfo = {
  date: '2026-12-29',
  time: '13:15',
  weekday: '周二',
  timezone: 'Asia/Shanghai',
};

function makeEnv(db: D1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: db,
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'strong_password_2026',
    JWT_SECRET: 'super_long_random_jwt_secret_key_32chars',
    GEMINI_API_KEY: '',
    ...overrides,
  };
}

describe('AI 随手记 V3.1 终审回归测试套件', () => {
  it('安全鉴权：生产禁用默认弱密码，改密码后旧 Token 立即作废', async () => {
    const db = createInMemoryD1();
    const unconfigured = resolveAuthSecrets({ DB: db });
    expect(unconfigured.ok).toBe(false);

    const env1 = makeEnv(db);
    const s1 = resolveAuthSecrets(env1);
    expect(s1.ok).toBe(true);
    if (!s1.ok) return;

    const tk = await issueToken('admin', s1.signingKey);
    expect((await verifyToken(tk, s1.signingKey))?.sub).toBe('admin');

    // 修改密码后派生签名密钥变化，旧 Token 立即失效
    const s2 = resolveAuthSecrets(makeEnv(db, { ADMIN_PASSWORD: 'brand_new_password' }));
    expect(s2.ok).toBe(true);
    if (s2.ok) {
      expect(await verifyToken(tk, s2.signingKey)).toBeNull();
    }
  });

  it('时间与口径：倒序区间自动交换、2月全勤 100% 无 -31 溢出、单周期封顶防刷卡抵消漏打', async () => {
    const db = createInMemoryD1();

    expect(resolvePeriodRange('custom', '2026-12-29', '2026-12-20', '2026-12-05')).toEqual({
      start: '2026-12-05',
      end: '2026-12-20',
      label: '2026-12-05 至 2026-12-20',
    });
    expect(resolvePeriodRange('last_year', '2026-12-29').start).toBe('2025-01-01');
    expect(toShanghaiDateTimeStr('2026-12-29 16:30:00')).toBe('2026-12-30 00:30');
    expect(buildDateAnchorText(TEST_TIME)).toContain('前天=2026-12-27');

    // 验证 2026年2月（28天）全勤每日打卡 = 100%
    await db
      .prepare(`INSERT INTO task_cards (id, name, cycle_type, target_count, status, created_at) VALUES (1, '每日阅读', 'daily', 1, 'active', '2026-02-01 00:00:00')`)
      .run();
    for (let d = 1; d <= 28; d++) {
      const ymd = `2026-02-${String(d).padStart(2, '0')}`;
      await db
        .prepare(`INSERT INTO task_checkins (task_card_id, checkin_date, cycle_key) VALUES (1, ?, ?)`)
        .bind(ymd, `D:${ymd}`)
        .run();
    }
    const feb = getMonthBounds('2026-02-28');
    expect(feb.end).toBe('2026-02-28');
    const febStats = await getTaskCardStats(db, feb.start, feb.end, '2026-02-28');
    expect(febStats.cards[0].completionRate).toBe(100);

    // 验证单周刷卡 6 次不能抵消第 2 周 0 次
    await db
      .prepare(`INSERT INTO task_cards (id, name, cycle_type, target_count, status, created_at) VALUES (2, '每周健身', 'weekly', 3, 'active', '2026-12-07 00:00:00')`)
      .run();
    for (let i = 0; i < 6; i++) {
      await db
        .prepare(`INSERT INTO task_checkins (task_card_id, checkin_date, cycle_key) VALUES (2, '2026-12-08', ?)`)
        .bind(getTaskCycleKey('weekly', '2026-12-08'))
        .run();
    }
    const decStats = await getTaskCardStats(db, '2026-12-07', '2026-12-20', '2026-12-20');
    const gym = decStats.cards.find((c) => c.id === 2)!;
    // 2周目标6次，但第1周封顶3次 + 第2周0次 = 3/6 = 50%
    expect(gym.completionRate).toBe(50);
  });

  it('严禁编造小类、模糊查账「买菜」命中「买菜菜」、不把补金额当反面示例、优化失败不消费样本', async () => {
    const db = createInMemoryD1();
    const env = makeEnv(db);

    // 严禁放行 AI 编造的非法小类
    const valid = await resolveValidCategory(db, 'expense', '买菜', '模型胡编小类');
    expect(valid).toMatchObject({major: '食品酒水', minor: '买菜菜'});
    expect(valid.minor).not.toBe('模型胡编小类');

    // 新增缺金额账单并补填金额 -> 不应产生反面示例！
    await executeAgentTool('add_bill', { major_category: '买菜菜', minor_category: '蔬菜豆制品', note: '买青菜' }, env, TEST_TIME, '刚买了青菜');
    await executeAgentTool('update_bill', { bill_id: 1, amount: 18.5 }, env, TEST_TIME, '18.5');
    const afterAmt = await db.prepare(`SELECT COUNT(*) AS cnt FROM ai_feedback_samples`).first<{ cnt: number }>();
    expect(afterAmt?.cnt).toBe(0);

    // 改分类 -> 产生 1 条反面示例
    await executeAgentTool('update_bill', { bill_id: 1, major_category: '水果零食', minor_category: '水果' }, env, TEST_TIME, '改水果');
    const afterCat = await db.prepare(`SELECT COUNT(*) AS cnt FROM ai_feedback_samples WHERE optimized = 0`).first<{ cnt: number }>();
    expect(afterCat?.cnt).toBe(1);

    // 无 API Key 默认执行每周优化 -> 绝不消费样本！
    const skipped = await runWeeklyPromptOptimization(env, { todayOverride: '2026-12-29' });
    expect(skipped.optimizedCount).toBe(0);
    const stillPending = await db.prepare(`SELECT COUNT(*) AS cnt FROM ai_feedback_samples WHERE optimized = 0`).first<{ cnt: number }>();
    expect(stillPending?.cnt).toBe(1);

    // 离线测试兜底模式执行 -> 正常消费并注入上下文
    const opted = await runWeeklyPromptOptimization(env, { todayOverride: '2026-12-29', allowOfflineFallback: true });
    expect(opted.optimizedCount).toBe(1);

    // 口语模糊查账“水果”命中“水果零食”返回 18.50 而非 0
    const q = await executeAgentTool('query_bills_stats', { period: 'month', major_category: '水果' }, env, TEST_TIME, '这个月水果花了多少');
    expect(q.success).toBe(true);
    expect((q.llmPayload as { totalAmount: number }).totalAmount).toBe(18.5);
  });

  it('对话压缩凭证优先防截断 + 角色序列严格 user/model 交替', async () => {
    const db = createInMemoryD1();
    const longText = '这是一段超过四百字的详尽财务分析报告。'.repeat(25);
    for (let i = 1; i <= 6; i++) {
      await db.prepare(`INSERT INTO chat_messages (session_date, role, content, compact_context) VALUES ('2026-12-29', 'user', ?, ?)`).bind(`u${i}`, `u${i}`).run();
      await db.prepare(`INSERT INTO chat_messages (session_date, role, content, compact_context) VALUES ('2026-12-29', 'assistant', ?, ?)`).bind(longText, `[关键凭证 B${i}]`).run();
    }
    const hist = await loadCompressedHistory(db, '2026-12-29');
    expect(hist.contents[0].role).toBe('user');
    expect(hist.contents[hist.contents.length - 1].role).toBe('model');
    // 验证关键凭证排在前面未被截断！
    expect(hist.contents[1].parts[0].text).toContain('[关键凭证');

    const normalized = normalizeGeminiContents([
      { role: 'model', parts: [{ text: 'orphan' }] },
      { role: 'user', parts: [{ text: 'u1' }] },
      { role: 'user', parts: [{ text: 'u2' }] },
      { role: 'model', parts: [{ text: 'm1' }] },
      { role: 'model', parts: [{ text: 'm2' }] },
    ]);
    expect(normalized.map((x) => x.role)).toEqual(['user', 'model']);
  });

  it('纯数据 Excel 报表：数值百分比格式 + 东八区时间 + 全板块独立分表', async () => {
    const db = createInMemoryD1();
    const env = makeEnv(db);

    await executeAgentTool('add_bill', { major_category: '买菜菜', minor_category: '蔬菜豆制品', amount: 42.5, note: '青菜' }, env, TEST_TIME, '青菜42.5');
    await executeAgentTool('add_note', { content: '体检报告', target_date: '2026-12-29' }, env, TEST_TIME, '体检报告');
    await executeAgentTool('add_todos', { titles: ['交周报'] }, env, TEST_TIME, '交周报');
    await executeAgentTool('toggle_todos', { todo_ids: [1], completed: true }, env, TEST_TIME, '勾周报');
    await executeAgentTool('create_task_card', { name: '健身', cycle_type: 'weekly', target_count: 3 }, env, TEST_TIME, '健身');
    await executeAgentTool('checkin_task_card', { task_card_id: 1, note: '夜跑' }, env, TEST_TIME, '打卡');

    const noteStats = await getNoteStats(db, '2026-12-01', '2026-12-31');
    expect(noteStats.totalCount).toBe(1);

    const allReport = await generateDualSheetExcel({
      db,
      domain: 'all',
      contentType: 'both',
      start: '2026-12-01',
      end: '2026-12-31',
      periodLabel: '2026-12',
      today: '2026-12-29',
    });
    expect(allReport.sheets).toEqual(['分类汇总', '账单明细', '任务打卡明细', '每日待办明细', '记事提醒明细']);

    const singleBill = await generateDualSheetExcel({
      db,
      domain: 'bill',
      contentType: 'both',
      start: '2026-12-01',
      end: '2026-12-31',
      periodLabel: '2026-12',
      today: '2026-12-29',
    });
    expect(singleBill.sheets).toEqual(['分类汇总', '原始明细']);
    const wb = XLSX.read(Buffer.from(singleBill.bytes), { type: 'buffer' });
    const summaryWs = wb.Sheets['分类汇总'];
    // 验证占比是真实数值型 'n'（而非文本字符串）
    expect(summaryWs['C6']?.t).toBe('n');
    expect(summaryWs['B6']?.t).toBe('n');
  });

  it('超过 48 小时的历史计划修改不污染反面示例 & 上下文包含未来 7 天待办', async () => {
    const db = createInMemoryD1();
    const skippedOld = await recordNegativeFeedback({
      db,
      entityType: 'todo',
      entityId: 99,
      rawInput: '开会',
      aiOutput: '2026-12-20 开会',
      userCorrected: '2026-12-25 开会',
      createdAtUtc: '2026-12-20 08:00:00',
    });
    expect(skippedOld).toBe(false);

    await db.prepare(`INSERT INTO todos (title, todo_date, status) VALUES ('元旦买礼物', '2027-01-01', 'pending')`).run();
    const ctx = await assembleDynamicContext(db, TEST_TIME);
    expect(ctx).toContain('元旦买礼物');
  });

  it('自动标签归一化与全域/流水搜索工具 search_records 精准检索与汇总', async () => {
    const db = createInMemoryD1();
    const env = makeEnv(db);

    expect(normalizeTags(['#拿铁', ' 咖啡 ', '拿铁', '瑞幸', '下午茶'])).toBe('拿铁,咖啡,瑞幸,下午茶');
    expect(parseTags('拿铁,咖啡')).toEqual(['拿铁', '咖啡']);

    await executeAgentTool(
      'add_bill',
      { major_category: '三餐', minor_category: '早餐', amount: 5, note: '吃了一个包子', tags: ['包子', '早餐'] },
      env,
      TEST_TIME,
      '我早上吃了一个包子花了5块',
    );
    await executeAgentTool(
      'add_bill',
      { major_category: '水果零食', minor_category: '饮品', amount: 22, note: '瑞幸拿铁', tags: ['拿铁', '咖啡', '瑞幸'] },
      env,
      TEST_TIME,
      '中午买了杯瑞幸拿铁22块',
    );
    await executeAgentTool(
      'add_reminder',
      { content: '给小宝交元旦汇演费', target_date: '2026-12-30', remind_time: '09:00', tags: ['小宝', '汇演'] },
      env,
      TEST_TIME,
      '明天上午9点提醒我给小宝交元旦汇演费',
    );

    // 1. 按关键词搜索拿铁账单并自动汇总金额
    const latteRes = await executeAgentTool('search_records', { query: '拿铁', domain: 'bill' }, env, TEST_TIME, '搜拿铁');
    expect(latteRes.success).toBe(true);
    expect(latteRes.directReply).toContain('22.00');
    expect(latteRes.cards?.length).toBe(1);
    expect(latteRes.cards?.[0].data.tags).toEqual(['拿铁', '咖啡', '瑞幸']);

    // 2. 按标签全域搜索 #小宝
    const tagRes = await executeAgentTool('search_records', { tag: '#小宝', domain: 'all' }, env, TEST_TIME, '搜带小宝标签的记录');
    expect(tagRes.success).toBe(true);
    expect(tagRes.directReply).toContain('元旦汇演费');
    expect(tagRes.cards?.[0].type).toBe('todo');

    // 3. 按金额区间搜索 > 10 元的账单流水
    const amtRes = await executeAgentTool('search_records', { domain: 'bill', min_amount: 10 }, env, TEST_TIME, '找超过10块的支出');
    expect(amtRes.success).toBe(true);
    expect((amtRes.llmPayload as { bills: { count: number; expenseSum: number } }).bills).toMatchObject({
      count: 1,
      expenseSum: 22,
      incomeSum: 0,
      pendingCnt: 0,
    });
  });
});
