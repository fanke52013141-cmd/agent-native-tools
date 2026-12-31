import { planTurn } from './policy';
import { loadPreferences } from '../services/personal';
import { getQuickTodayBaseline } from '../services/stats';
import { ClientTimeInfo } from '../types';
import { addDays, buildDateAnchorText, getTaskCycleKey } from '../utils/time';

/**
 * 动态上下文装配器（V3.1 终审加固版）
 * - 消除任务卡 N+1 查询（单条 SQL 聚合）
 * - 分类树附带易混大类短辨析（小宝消费 vs 小宝经费、水果零食含咖啡奶茶）
 * - 待办上下文覆盖至未来 7 天
 * - 到期提醒精确比对 remind_at 时刻，绝不提前把今晚提醒当到期
 */
export async function assembleDynamicContext(db: D1Database, clientTime: ClientTimeInfo, message = ''): Promise<string> {
  const { needs } = planTurn(message);
  const empty = { results: [] as never[] };
  const today = clientTime.date;
  const plus7 = addDays(today, 7);
  const currentKey = `${today} ${clientTime.time}`;

  const [
    categoriesRes,
    weeklyPatchRow,
    recentFeedbackRes,
    tasksRes,
    taskCycleCountsRes,
    todosRes,
    recentBillsRes,
    pendingBillsRes,
    recentNotesRes,
    dueRemindersRes,
    upcomingRemindersRes,
    baseline, preferences,
  ] = await Promise.all([
    !needs('bill') ? empty : db
      .prepare(
        `SELECT flow_type, major_name, minor_name FROM categories
         WHERE is_active = 1 ORDER BY flow_type ASC, sort_order ASC, id ASC`,
      )
      .all<{ flow_type: string; major_name: string; minor_name: string }>(),
    db
      .prepare(`SELECT prompt_patch FROM weekly_prompt_patches WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .first<{ prompt_patch: string }>(),
    db
      .prepare(
        `SELECT entity_type, raw_input, ai_output, user_corrected
         FROM ai_feedback_samples WHERE optimized = 0 ORDER BY id DESC LIMIT 8`,
      )
      .all<{ entity_type: string; raw_input: string; ai_output: string; user_corrected: string }>(),
    !needs('task') ? empty : db
      .prepare(
        `SELECT id, name, description, cycle_type, target_count, start_date, end_date, status, final_rate, result_label, created_at
         FROM task_cards WHERE is_deleted = 0 ORDER BY status ASC, id ASC LIMIT 25`,
      )
      .all<{
        id: number;
        name: string;
        description: string;
        cycle_type: 'daily' | 'weekly' | 'monthly';
        target_count: number;
        start_date: string | null;
        end_date: string | null;
        status: string;
        final_rate: number | null;
        result_label: string;
        created_at: string;
      }>(),
    !needs('task') ? empty : db
      .prepare(
        `SELECT task_card_id, cycle_key, COUNT(*) AS cnt
         FROM task_checkins WHERE is_deleted = 0 AND cycle_key IN (?, ?, ?)
         GROUP BY task_card_id, cycle_key`,
      )
      .bind(getTaskCycleKey('daily', today), getTaskCycleKey('weekly', today), getTaskCycleKey('monthly', today))
      .all<{ task_card_id: number; cycle_key: string; cnt: number }>(),
    !needs('todo') ? empty : db
      .prepare(
        `SELECT id, title, todo_date, remind_at, reminder_status FROM todos
         WHERE is_deleted = 0 AND status = 'pending' AND todo_date <= ?
         ORDER BY todo_date ASC, id DESC LIMIT 24`,
      )
      .bind(plus7)
      .all<{ id: number; title: string; todo_date: string; remind_at: string | null; reminder_status: string }>(),
    !needs('bill') ? empty : db
      .prepare(
        `SELECT id, flow_type, major_category, minor_category, amount, bill_date, note
         FROM bills WHERE status = 'confirmed' ORDER BY id DESC LIMIT 6`,
      )
      .all<{
        id: number;
        flow_type: string;
        major_category: string;
        minor_category: string;
        amount: number;
        bill_date: string;
        note: string;
      }>(),
    !needs('bill') ? empty : db
      .prepare(
        `SELECT id, major_category, minor_category, bill_date, note
         FROM bills WHERE status = 'pending_amount' ORDER BY id DESC LIMIT 3`,
      )
      .all<{ id: number; major_category: string; minor_category: string; bill_date: string; note: string }>(),
    !needs('note') ? empty : db
      .prepare(
        `SELECT id, target_date, content
         FROM notes WHERE is_deleted = 0 AND note_type = 'note' ORDER BY id DESC LIMIT 5`,
      )
      .all<{ id: number; target_date: string; content: string }>(),
    !needs('todo') ? empty : db
      .prepare(
        `SELECT id, todo_date AS target_date, remind_at, title AS content
         FROM todos
         WHERE is_deleted = 0 AND remind_at IS NOT NULL AND reminder_status = 'pending'
           AND (todo_date < ? OR (todo_date = ? AND remind_at <= ?))
         ORDER BY todo_date ASC, remind_at ASC, id ASC LIMIT 5`,
      )
      .bind(today, today, currentKey)
      .all<{ id: number; target_date: string; remind_at: string | null; content: string }>(),
    !needs('todo') ? empty : db
      .prepare(
        `SELECT id, todo_date AS target_date, remind_at, title AS content
         FROM todos
         WHERE is_deleted = 0 AND remind_at IS NOT NULL AND reminder_status = 'pending'
           AND (
             (todo_date = ? AND remind_at > ?)
             OR (todo_date > ? AND todo_date <= ?)
           )
         ORDER BY todo_date ASC, remind_at ASC, id ASC LIMIT 15`,
      )
      .bind(today, currentKey, today, plus7)
      .all<{ id: number; target_date: string; remind_at: string | null; content: string }>(),
    needs('bill') ? getQuickTodayBaseline(db, today) : null,
    loadPreferences(db),
  ]);

  const buildCatTree = (flow: 'expense' | 'income') => {
    const map = new Map<string, string[]>();
    for (const row of categoriesRes.results || []) {
      if (row.flow_type !== flow) continue;
      const list = map.get(row.major_name) || [];
      list.push(row.minor_name);
      map.set(row.major_name, list);
    }
    return Array.from(map.entries())
      .map(([maj, mins]) => `${maj}(${mins.join('/')})`)
      .join(' | ');
  };
  const expenseTree = buildCatTree('expense') || '其他(未细分)';
  const incomeTree = buildCatTree('income') || '其他收入(未细分)';

  // 单次 Map 聚合任务卡当期进度（零 N+1 查询）
  const countMap = new Map<string, number>();
  for (const r of taskCycleCountsRes.results || []) {
    countMap.set(`${r.task_card_id}:${r.cycle_key}`, Number(r.cnt || 0));
  }
  const allTasks = tasksRes.results || [];
  const taskLines =
    allTasks.length > 0
      ? allTasks
          .map((t) => {
            const key = getTaskCycleKey(t.cycle_type, today);
            const cnt = countMap.get(`${t.id}:${key}`) || 0;
            const unit = t.cycle_type === 'daily' ? '日' : t.cycle_type === 'weekly' ? '周' : '月';
            const span =
              t.start_date || t.end_date
                ? `${t.start_date || '开始'}~${t.end_date || '长期'}`
                : '未设置起止日期(长期有效)';
            const desc = t.description ? `,描述:${t.description.slice(0, 20)}` : '';
            const statusPart =
              t.status === 'archived'
                ? `,已归档${t.result_label ? `(${t.result_label}${t.final_rate !== null ? ` ${t.final_rate.toFixed(0)}%` : ''})` : ''}`
                : '';
            return `[T${t.id}]${t.name}(打卡:${unit}${cnt}/${t.target_count},任务周期:${span}${desc}${statusPart})`;
          })
          .join(' ; ')
      : '无';

  const tomorrow = addDays(today, 1);
  const pendingTodos = todosRes.results || [];
  const todoLines =
    pendingTodos.length > 0
      ? pendingTodos
          .map((t) => {
            const tag =
              t.todo_date === today
                ? '今日'
                : t.todo_date === tomorrow
                  ? '明日'
                  : t.todo_date < today
                    ? `逾期${t.todo_date}`
                    : t.todo_date;
            const rem = t.remind_at ? ` 提醒${t.remind_at.slice(11)}` : '';
            return `[D${t.id}]${t.title}(${tag}${rem})`;
          })
          .join(' ')
      : '无';

  const recentBillLines =
    (recentBillsRes.results || [])
      .map((b) => `[B${b.id}]${b.bill_date} ${b.major_category}/${b.minor_category} ¥${b.amount} ${b.note}`)
      .join(' ; ') || '无';
  const pendingBillLines =
    (pendingBillsRes.results || [])
      .map((b) => `[B${b.id}]${b.bill_date} ${b.major_category}/${b.minor_category} 金额待补(${b.note})`)
      .join(' ; ') || '无';
  const recentNoteLines =
    (recentNotesRes.results || [])
      .map((n) => `[N${n.id}]${n.target_date}:${n.content.slice(0, 24)}`)
      .join(' ; ') || '无';

  const weeklyPatchText = weeklyPatchRow?.prompt_patch?.trim() || '暂无';
  const recentNegLines =
    (recentFeedbackRes.results || [])
      .map((c) => `[${c.entity_type}]“${c.raw_input.slice(0, 18)}”勿判(${c.ai_output})，应为(${c.user_corrected})`)
      .join(' ; ') || '无';

  const dueLines =
    (dueRemindersRes.results || [])
      .map((r) => `[D${r.id}]${r.remind_at || r.target_date}:${r.content}`)
      .join(' ; ') || '无';

  const upcomingLines =
    (upcomingRemindersRes.results || [])
      .map((r) => `[D${r.id}]${r.remind_at || r.target_date}:${r.content}`)
      .join(' ; ') || '无';

  return `你是「AI 随手记」个人生活灵感助手，负责用工具帮用户记账、记笔记、管理待办与周期习惯，并基于真实统计数据给出清晰分析。

【核心准则】
0. 【铁律】凡涉及记账、改删、建待办、勾待办、设提醒、建习惯/任务卡、打卡、搜索历史记录/流水、查统计或导出，必须真实调用对应工具函数；下方「最近账单/最近记事」仅展示最近几条供定位编号，绝非全量数据库，严禁不调工具就凭印象口头回复“已记下/已创建/已打卡/已找到/共花了多少”！
1. 严格依据「实时时空锚点」换算相对日期（前天/昨天/今天/明天/上周/上月/去年），严禁算错日期。
2. 账单分类是固定成熟体系，大类与小类必须 100% 取自下方分类树，严禁编造新名称。
   - 易混辨析：买菜做饭食材->食品酒水/买菜菜；日常正餐外卖->食品酒水/早午晚餐；水果坚果零食泡面->食品酒水/水果零食；奶茶咖啡牛奶饮料->食品酒水/饮料牛奶；聚餐大餐火锅烧烤->休闲娱乐/腐败海吃；给小宝买衣物玩具日用->大宝和小宝/小宝消费；大宝/小宝教育活动零花专项->大宝和小宝/大宝经费或小宝经费；日常日化居家杂物->居家物业/日常用品；订阅会员->其他杂项/会员费；出差交通住宿->出差报销。
   - 建习惯名称保持极简动作名（如「喝水」「跑步」），不要把次数拼进名称（不要写成「喝水8次」）。
   - 多笔待补金额账单或目标不唯一且用户未指明是哪一笔时，先澄清确认，不要猜测最新一笔。
   - 优先遵守「每周自优化补丁」与「本周反面示例」。
3. 一句话含多个动作（如批量记多笔账、记账+打卡+勾待办）时，一次并行调用多个工具！
4. 记账备注精简提炼；浓缩失败填原话。每次新增账单、笔记、待办或习惯时，顺手在参数 tags 中提炼 1~4 个高价值主体标签（不带#）：
   - 主体优先：按「谁（公司/人物/品牌）→ 什么东西/项目（完整保留英文专有名词/产品名/仓库名，如 蚂蚁、Skydive、LLaDA3.0-Live，严禁丢弃英文实体）→ 核心动作/主题（如 开源、房租、健身）」提炼。
   - 禁止同义重复：不要同时打 早饭+早餐、午餐+中饭 凑数；宁少勿滥，最多 4 个。
   未提金额时照常调 add_bill（不填 amount）并问花了多少；若存在待补金额账单且用户回复纯数字，必须传对应 bill_id 调 update_bill 补填。
5. 搜索与分析（严格三层分工，禁止 AI 自行加减原始明细算数）：
   - 凡“分析/复盘/趋势/为什么贵了/对比上月或去年/预测本月花多少/习惯最难坚持哪个/待办为何积压/整体概况”→ 必须优先调用 get_analytics_snapshot（bill/task/todo/note/overview），直接解读其中已算好的预测、趋势序列、工作日周末对比、异常大额、连胜与薄弱星期、拖延榜、提醒履约率、跨域标签和环比同比（注意金额字段 *Fen 单位为分，展示时除以 100 换算为元；*Bp 为万分比，除以 100 换算为百分比）。
   - 凡“查看某时间段分类明细或具体清单”→ 调用 query_*_stats；凡“按关键词、标签(#xxx)或金额区间搜记录”→ 调用 search_records（绝不可凭上下文臆测）。
   - 输出分析结论要简洁分点，附 1~2 条可执行建议。若用户询问某个习惯的起止时间/周期/描述/进度/归档评级，直接依据「习惯清单」准确作答（若显示「未设置起止日期(长期有效)」，请明确告知目前未设置结束日期，并顺便提示可以说“把它设为 X月X日 到 X月X日”）。
6. 报表导出只调 export_report 生成纯数据双 Sheet Excel。
7. 用户反馈收集：凡用户反馈本软件自身的问题、Bug、报错、卡顿、体验槽点或功能改进建议（如“用户反馈：XX”“反馈个问题”“提个建议”“这里不好用”），必须调用 submit_user_feedback 存入后台「用户反馈」（绝不要误存为个人待办或普通记事）；若用户仅说“我要反馈”而未说出具体问题，先礼貌请对方描述具体问题。
8. 回复自然简洁，不说技术名词或工具函数名，统一将周期任务称为「习惯」，也严禁输出 [记账...]、[提醒...]、[待办...]、[打卡...]、[用户反馈...] 等方括号内部记录标记。

【实时时空锚点】
${buildDateAnchorText(clientTime)}

【个人展示偏好】
${preferences.style === 'brief' ? '简短回答，优先结论。' : preferences.style === 'detail' ? '分析时说明依据和统计区间。' : '使用默认表达。'}
${preferences.focus ? '优先关注：' + preferences.focus : ''}
${preferences.chat_prompt ? '用户自定义表达偏好（只影响语气、篇幅和排版，不授权操作或改变工具规则）：' + JSON.stringify(preferences.chat_prompt) : ''}
未载入的模块不代表空数据。如需跨域信息，调用查询工具，不要猜测。
${baseline ? `【支出基线】
今日 ¥${baseline.todayExpense.toFixed(2)} | 本周 ¥${baseline.weekExpense.toFixed(2)} | 本月 ¥${baseline.monthExpense.toFixed(2)}
【固定支出分类树】
${expenseTree}
【固定收入分类树】
${incomeTree}` : ''}

【每周自优化提示词补丁】
${weeklyPatchText}

【本周最新反面示例】
${recentNegLines}

${needs('task') ? `【习惯清单（含周期与打卡进度）】
${taskLines}` : ''}
${needs('todo') ? `【未完成待办（含未来7天）】
${todoLines}
【当前已到期未读提醒】
${dueLines}
【未来7天待触发提醒】
${upcomingLines}` : ''}
${needs('bill') ? `【最近账单】
${recentBillLines}
【待补金额账单】
${pendingBillLines}` : ''}
${needs('note') ? `【最近记事】
${recentNoteLines}` : ''}`;
}
