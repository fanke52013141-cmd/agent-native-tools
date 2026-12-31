import { it, expect, afterEach, beforeEach, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import api from '../src/index';
import { issueToken, resolveAuthSecrets } from '../src/auth';
import * as model from '../src/agent/gemini';

const fixedSql = (sql) => sql.replace(/'now'/gi, "'2026-12-31 04:00:00'");
const ct = { date: '2026-12-31', time: '17:00', weekday: '周四', timezone: 'Asia/Shanghai' };

let sqlite, db, env, token, streamSpy;
const pending = [];
const row = (sql, ...args) => sqlite.prepare(sql).get(...args);
const flush = async () => {
  while (pending.length) await Promise.all(pending.splice(0));
};

function stmt(sql, args = []) {
  function exec(mode) {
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

function parseSseEvents(rawText) {
  const out = [];
  for (const line of rawText.split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('data:')) {
      out.push(JSON.parse(t.slice(5).trim()));
    }
  }
  return out;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-31T09:00:00Z'));
  streamSpy = vi.spyOn(model, 'callGeminiStreamWithRetry');
  sqlite = new DatabaseSync(':memory:');
  for (const f of ['schema.sql', 'seed_categories.sql']) {
    sqlite.exec(fixedSql(readFileSync(resolve('src/db', f), 'utf8')));
  }
  db = {
    prepare: (sql) => stmt(sql),
    exec: async (sql) => {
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
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

it('SSE01 普通对话实时推送 status -> delta -> done 且落库一致', async () => {
  streamSpy.mockImplementationOnce(async ({ onDelta }) => {
    onDelta?.('你好，');
    onDelta?.('今天天气不错！');
    return {
      text: '你好，今天天气不错！',
      functionCalls: [],
      rawModelParts: [{ text: '你好，今天天气不错！' }],
      finishReason: 'STOP',
      modelUsed: 'mock-stream',
    };
  });

  const req = new Request('https://test.invalid/api/chat/stream', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: '你好呀', requestId: 'sse-test-1', clientTime: ct }),
  });
  const res = await api.fetch(req, env, { waitUntil: (p) => pending.push(p) });
  expect(res.status).toBe(200);
  expect(res.headers.get('Content-Type')).toContain('text/event-stream');

  const events = parseSseEvents(await res.text());
  await flush();

  expect(events[0]).toMatchObject({ type: 'status', phase: 'thinking' });
  expect(events.filter((e) => e.type === 'delta').map((e) => e.text)).toEqual(['你好，', '今天天气不错！']);
  const doneEv = events.find((e) => e.type === 'done');
  expect(doneEv?.data?.ok).toBe(true);
  expect(doneEv?.data?.reply).toBe('你好，今天天气不错！');
  expect(row("SELECT COUNT(*) n FROM chat_messages WHERE role = 'assistant'").n).toBe(1);
});

it('SSE02 工具查询场景先推 cards 再逐字吐出分析文字', async () => {
  // 先写一笔账单
  sqlite
    .prepare(
      `INSERT INTO bills (flow_type, major_category, minor_category, amount, amount_fen, status, bill_date, note)
       VALUES ('expense', '食品酒水', '早午晚餐', 32, 3200, 'confirmed', '2026-12-31', '午饭')`,
    )
    .run();

  streamSpy
    .mockImplementationOnce(async () => ({
      text: '',
      functionCalls: [{ id: 'c1', name: 'get_analytics_snapshot', args: { domain: 'bill', period: 'mtd' } }],
      rawModelParts: [{ functionCall: { id: 'c1', name: 'get_analytics_snapshot', args: { domain: 'bill', period: 'mtd' } } }],
      finishReason: 'STOP',
      modelUsed: 'mock-stream',
    }))
    .mockImplementationOnce(async ({ onDelta }) => {
      onDelta?.('本月共支出 ');
      onDelta?.('¥32.00。');
      return {
        text: '本月共支出 ¥32.00。',
        functionCalls: [],
        rawModelParts: [{ text: '本月共支出 ¥32.00。' }],
        finishReason: 'STOP',
        modelUsed: 'mock-stream',
      };
    });

  const req = new Request('https://test.invalid/api/chat/stream', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: '分析一下本月消费', requestId: 'sse-test-2', clientTime: ct }),
  });
  const res = await api.fetch(req, env, { waitUntil: (p) => pending.push(p) });
  const events = parseSseEvents(await res.text());
  await flush();

  const types = events.map((e) => e.type);
  expect(types).toContain('status');
  expect(types).toContain('delta');
  expect(events.filter((e) => e.type === 'delta').map((e) => e.text).join('')).toBe('本月共支出 ¥32.00。');
  const doneEv = events.find((e) => e.type === 'done');
  expect(doneEv?.data?.reply).toBe('本月共支出 ¥32.00。');
  expect(doneEv?.data?.status).toBe('succeeded');
});

it('SSE03 模型伪造 [加记事 N2:...] 且未调工具时自动拦截、发送 reset 并强制真实入库', async () => {
  streamSpy
    .mockImplementationOnce(async ({ onDelta }) => {
      const fake = '[加记事 N2: Concat – 开源视频剪辑器]\n已将这条信息记录到笔记中。';
      onDelta?.(fake);
      return {
        text: fake,
        functionCalls: [],
        rawModelParts: [{ text: fake }],
        finishReason: 'STOP',
        modelUsed: 'mock-stream',
      };
    })
    .mockImplementationOnce(async () => ({
      text: '',
      functionCalls: [
        {
          id: 'c_note',
          name: 'add_note',
          args: { content: 'Concat – 免费的跨平台 AI 视频剪辑器，https://github.com/jub0t/Concat', tags: ['Concat', 'CapCut', '开源'] },
        },
      ],
      rawModelParts: [
        {
          functionCall: {
            id: 'c_note',
            name: 'add_note',
            args: { content: 'Concat – 免费的跨平台 AI 视频剪辑器，https://github.com/jub0t/Concat', tags: ['Concat', 'CapCut', '开源'] },
          },
        },
      ],
      finishReason: 'STOP',
      modelUsed: 'mock-stream',
    }));

  const req = new Request('https://test.invalid/api/chat/stream', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: 'Concat – 免费的跨平台 AI 视频剪辑器，CapCut 开源平替，https://github.com/jub0t/Concat',
      requestId: 'sse-test-3',
      clientTime: ct,
    }),
  });
  const res = await api.fetch(req, env, { waitUntil: (p) => pending.push(p) });
  const events = parseSseEvents(await res.text());
  await flush();

  expect(events.some((e) => e.type === 'reset')).toBe(true);
  expect(row('SELECT COUNT(*) n FROM notes WHERE is_deleted = 0').n).toBe(1);
  const doneEv = events.find((e) => e.type === 'done');
  expect(doneEv?.data?.cards?.[0]?.type).toBe('note');
  expect(doneEv?.data?.reply).not.toContain('[加记事');
});
