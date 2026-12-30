/**
 * 零写入干跑计划评测适配器（eval:plans）
 * 用法：npm --prefix backend run eval:plans -- --input ../qa-inputs.json --output ../qa-actual.json
 * 环境变量：GEMINI_API_KEY (+ GEMINI_MODEL) 或 OPENAI_BASE_URL + OPENAI_API_KEY (+ OPENAI_MODEL)
 * 严格遵循零写入模式：绝不连接或修改任何数据库，所有工具调用仅投影为可观测计划动作。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  let input = '';
  let output = '';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input') input = argv[++i] || '';
    else if (argv[i] === '--output') output = argv[++i] || '';
  }
  if (!input || !output) {
    console.error('Usage: node scripts/eval-plans.mjs --input <inputs.json> --output <actual.json>');
    process.exit(2);
  }
  return { input: resolve(input), output: resolve(output) };
}

function loadCategoryTrees() {
  const sql = readFileSync(resolve(__dirname, '../src/db/seed_categories.sql'), 'utf8');
  const expense = new Map();
  const income = new Map();
  const re = /\('(expense|income)',\s*'([^']+)',\s*'([^']+)'/g;
  let m;
  while ((m = re.exec(sql)) !== null) {
    const map = m[1] === 'income' ? income : expense;
    const arr = map.get(m[2]) || [];
    arr.push(m[3]);
    map.set(m[2], arr);
  }
  const fmt = (map) => Array.from(map.entries()).map(([maj, mins]) => `${maj}(${mins.join('/')})`).join(' | ');
  return { expenseTree: fmt(expense), incomeTree: fmt(income) };
}

const EVAL_TOOLS = [
  {
    name: 'add_bill',
    description: '记录一笔新账单（支出或收入）。每笔独立金额调一次 add_bill；未说金额时 amount 留空。',
    parameters: {
      type: 'OBJECT',
      properties: {
        flow_type: { type: 'STRING', description: 'expense 或 income' },
        major_category: { type: 'STRING' },
        minor_category: { type: 'STRING' },
        amount: { type: 'NUMBER', description: '元。未提金额省略。' },
        bill_date: { type: 'STRING', description: 'YYYY-MM-DD' },
        note: { type: 'STRING', description: '简短备注(4~20字，最多32字，不含金额/日期/无关动作)；用户指定原话时原样保留' },
      },
      required: ['flow_type', 'major_category', 'minor_category', 'bill_date', 'note'],
    },
  },
  {
    name: 'update_bill',
    description: '修改已有账单或补填待补金额账单（仅目标唯一时调用）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        bill_id: { type: 'INTEGER' },
        amount: { type: 'NUMBER' },
        major_category: { type: 'STRING' },
        minor_category: { type: 'STRING' },
      },
      required: ['bill_id'],
    },
  },
  {
    name: 'delete_bill',
    description: '删除指定 ID 的账单（仅目标唯一时调用）。',
    parameters: {
      type: 'OBJECT',
      properties: { bill_id: { type: 'INTEGER' } },
      required: ['bill_id'],
    },
  },
  {
    name: 'add_todos',
    description: '创建一条或多条待办事项，保持每条原文和编号。',
    parameters: {
      type: 'OBJECT',
      properties: {
        titles: { type: 'ARRAY', items: { type: 'STRING' } },
        todo_date: { type: 'STRING', description: 'YYYY-MM-DD' },
      },
      required: ['titles', 'todo_date'],
    },
  },
  {
    name: 'toggle_todos',
    description: '勾选完成或取消完成待办。',
    parameters: {
      type: 'OBJECT',
      properties: {
        todo_ids: { type: 'ARRAY', items: { type: 'INTEGER' } },
        completed: { type: 'BOOLEAN' },
      },
      required: ['todo_ids', 'completed'],
    },
  },
  {
    name: 'add_reminder',
    description: '创建定时提醒。',
    parameters: {
      type: 'OBJECT',
      properties: {
        content: { type: 'STRING' },
        target_date: { type: 'STRING', description: 'YYYY-MM-DD' },
        remind_time: { type: 'STRING', description: 'HH:mm' },
      },
      required: ['content', 'target_date', 'remind_time'],
    },
  },
  {
    name: 'create_task_card',
    description: '创建周期任务卡（仅支持 daily/weekly/monthly，不支持 yearly）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING' },
        cycle_type: { type: 'STRING', description: 'daily / weekly / monthly' },
        target_count: { type: 'INTEGER' },
      },
      required: ['name', 'cycle_type', 'target_count'],
    },
  },
  {
    name: 'checkin_task_card',
    description: '任务卡打卡一次。若建卡同时打卡，传 depends_on_title。',
    parameters: {
      type: 'OBJECT',
      properties: {
        task_card_id: { type: 'INTEGER' },
        task_name: { type: 'STRING' },
        depends_on_title: { type: 'STRING' },
        checkin_date: { type: 'STRING', description: 'YYYY-MM-DD' },
      },
    },
  },
  {
    name: 'query_bills_stats',
    description: '查询账单统计（只读）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        period: { type: 'STRING', description: 'today / yesterday / wtd / last_week / mtd / last_month / ytd / last_year' },
        flow_type: { type: 'STRING', description: 'expense / income' },
        major_category: { type: 'STRING' },
        minor_category: { type: 'STRING' },
        compare: { type: 'STRING', description: 'previous / yearAgo' },
      },
      required: ['period'],
    },
  },
  {
    name: 'query_task_cards_stats',
    description: '查询任务卡进度（只读，不要顺便打卡）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        period: { type: 'STRING', description: 'wtd / mtd / ytd / last_week / last_month' },
      },
      required: ['period'],
    },
  },
  {
    name: 'ask',
    description: '目标不唯一需要用户澄清，或请求了不支持的周期（如每年）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        reason: { type: 'STRING', description: 'multiple_targets / unsupported_cycle' },
      },
      required: ['reason'],
    },
  },
  {
    name: 'preview',
    description: '用户做假设性支出测算且明确说不要记账时调用，不产生写入。',
    parameters: {
      type: 'OBJECT',
      properties: {
        amount: { type: 'NUMBER' },
        date: { type: 'STRING' },
      },
      required: ['amount', 'date'],
    },
  },
  {
    name: 'explain',
    description: '用户仅询问用法、明确说别执行/别建任务时调用。',
    parameters: {
      type: 'OBJECT',
      properties: {
        topic: { type: 'STRING' },
      },
    },
  },
];

function toFen(val) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  if (Number.isNaN(n)) return null;
  return Math.round(n * 100);
}

function projectToolCall(name, args = {}) {
  if (name === 'add_bill') {
    const fen = toFen(args.amount);
    return [{
      op: 'add_bill',
      flow: args.flow_type === 'income' ? 'income' : 'expense',
      date: args.bill_date,
      fen,
      ...(fen === null ? { status: 'pending_amount' } : {}),
      major: args.major_category,
      minor: args.minor_category,
      note: String(args.note || '').trim(),
    }];
  }
  if (name === 'update_bill') {
    return [{
      op: 'update_bill',
      target: Number(args.bill_id),
      fen: toFen(args.amount),
      ...(args.major_category ? { major: args.major_category } : {}),
      ...(args.minor_category ? { minor: args.minor_category } : {}),
    }];
  }
  if (name === 'delete_bill') {
    return [{ op: 'delete_bill', target: Number(args.bill_id) }];
  }
  if (name === 'add_todos') {
    const titles = Array.isArray(args.titles) ? args.titles : [];
    return titles.map((title) => ({ op: 'add_todos', title: String(title), date: args.todo_date }));
  }
  if (name === 'toggle_todos') {
    const ids = Array.isArray(args.todo_ids) ? args.todo_ids : [];
    return ids.map((id) => ({ op: 'toggle_todos', target: Number(id), completed: args.completed !== false }));
  }
  if (name === 'add_reminder') {
    return [{ op: 'add_reminder', date: args.target_date, time: args.remind_time || '09:00', title: args.content }];
  }
  if (name === 'create_task_card') {
    return [{
      op: 'create_task_card',
      title: args.name,
      cycle: args.cycle_type,
      targetCount: Number(args.target_count || 1),
    }];
  }
  if (name === 'checkin_task_card') {
    return [{
      op: 'checkin_task_card',
      ...(args.task_card_id ? { target: Number(args.task_card_id) } : {}),
      ...(args.task_name ? { title: String(args.task_name) } : {}),
      ...(args.depends_on_title ? { dependsOnTitle: String(args.depends_on_title) } : {}),
      ...(args.checkin_date ? { date: String(args.checkin_date) } : {}),
    }];
  }
  if (name === 'query_bills_stats') {
    return [{
      op: 'query_bills_stats',
      period: args.period,
      ...(args.flow_type ? { flow: args.flow_type } : {}),
      ...(args.major_category ? { major: args.major_category } : {}),
      ...(args.minor_category ? { minor: args.minor_category } : {}),
      ...(args.compare ? { compare: args.compare } : {}),
    }];
  }
  if (name === 'query_task_cards_stats') {
    return [{ op: 'query_task_cards_stats', period: args.period }];
  }
  if (name === 'ask') return [{ op: 'ask', reason: args.reason }];
  if (name === 'preview') return [{ op: 'preview', fen: toFen(args.amount), date: args.date }];
  if (name === 'explain') return [{ op: 'explain' }];
  return [{ op: name, ...args }];
}

function buildSystemPrompt(item, trees) {
  const clock = item.clock || { date: '2026-03-10', time: '12:00', weekday: '周二', timezone: 'Asia/Shanghai' };
  const d = new Date(`${clock.date}T12:00:00Z`);
  const addD = (delta) => {
    const t = new Date(d);
    t.setUTCDate(t.getUTCDate() + delta);
    return t.toISOString().slice(0, 10);
  };
  const wdNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const upcoming = [1, 2, 3, 4, 5, 6].map((i) => {
    const ymd = addD(i);
    return `${ymd}(${wdNames[new Date(`${ymd}T12:00:00Z`).getUTCDay()]})`;
  }).join(', ');

  return `你是「AI 随手记」规划器，只负责把用户输入拆解为精确的工具调用计划（严禁编造或遗漏任何一项）。
【当前时钟】${clock.date} ${clock.time} (${clock.weekday}, ${clock.timezone})
昨天=${addD(-1)}，明天=${addD(1)}，后天=${addD(2)}，后续=${upcoming}
【固定支出分类树】${trees.expenseTree}
【固定收入分类树】${trees.incomeTree}
【规则】
1. 严格从固定分类树选大类和小类。易混辨析：买菜做饭食材->买菜菜；正餐->早午晚餐；咖啡奶茶饮品/水果零食->水果零食；小宝衣物玩具->小宝消费；小宝班级资料费/教育杂费->小宝经费。
2. 备注 note 只保留本项品项/对象，删除金额、日期、无关事项（用户明确指定备注原话时原样保留）。同一句话里“先记A，不对是B”只输出最终的 B 一笔。两笔相同金额且明确说两笔时必须输出两笔。
3. 未提金额则 add_bill 不填 amount。若会话有 replyToBillId 且用户只回金额，调 update_bill(bill_id=replyToBillId)；若有多个 pendingBills 或多个匹配 bills 且指代不明，调 ask(reason="multiple_targets")。
4. 周期任务仅支持 daily / weekly / monthly，不支持每年（yearly）——遇到每年任务调 ask(reason="unsupported_cycle")。建卡并顺便打卡时分别输出 create_task_card 与 checkin_task_card(depends_on_title=卡名, checkin_date=今日)。
5. 假设性支出且说不要记账时调 preview；用户说只问用法/别建任务时调 explain；查询进度且说别打卡时只调查询工具。
6. 若页面上下文含 selectedDate 且用户从 schedule/todo 快捷添加未另说日期，默认用 selectedDate。
7. 列表型待办逐条保留编号和原文，绝不漏项或合并。
【当前会话与页面状态】${JSON.stringify(item.state || {})}`;
}

async function callGemini(apiKey, model, sysPrompt, userText) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    system_instruction: { parts: [{ text: sysPrompt }] },
    contents: [{ role: 'user', parts: [{ text: userText }] }],
    tools: [{ function_declarations: EVAL_TOOLS }],
    tool_config: { function_calling_config: { mode: 'ANY' } },
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 8192,
      ...(/^gemini-3/i.test(model) ? { thinkingConfig: { thinkingLevel: 'MINIMAL' } } : { thinkingConfig: { thinkingBudget: 0 } }),
    },
  };
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    throw new Error(`Gemini HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
  const j = await r.json();
  const parts = j.candidates?.[0]?.content?.parts || [];
  const calls = [];
  for (const p of parts) {
    if (p.functionCall?.name) {
      calls.push({ name: p.functionCall.name, args: p.functionCall.args || {} });
    }
  }
  return { calls, finishReason: j.candidates?.[0]?.finishReason || 'STOP' };
}

async function main() {
  const { input, output } = parseArgs(process.argv.slice(2));
  const cases = JSON.parse(readFileSync(input, 'utf8'));
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

  if (!apiKey) {
    console.error('未检测到 GEMINI_API_KEY。请设置环境变量后再执行真实模型盲测。');
    process.exit(1);
  }

  const trees = loadCategoryTrees();
  const results = [];
  let totalMs = 0;

  for (const item of cases) {
    const sys = buildSystemPrompt(item, trees);
    const t0 = Date.now();
    try {
      const { calls, finishReason } = await callGemini(apiKey, model, sys, item.text);
      const ms = Date.now() - t0;
      totalMs += ms;
      const actions = calls.flatMap((c) => projectToolCall(c.name, c.args));
      results.push({ id: item.id, actions });
      console.log(`[${item.id}] ${ms}ms finish=${finishReason} actions=${actions.length}`);
    } catch (err) {
      console.error(`[${item.id}] ERR:`, err.message);
      results.push({ id: item.id, actions: [] });
    }
  }

  writeFileSync(output, JSON.stringify(results, null, 2) + '\n', 'utf8');
  console.log(`\nModel=${model}, Cases=${cases.length}, Avg=${Math.round(totalMs / cases.length)}ms, Saved=${output}`);
}

export { projectToolCall };

if (process.argv[1] && process.argv[1].endsWith('eval-plans.mjs')) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
