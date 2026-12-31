import { GeminiFunctionDeclaration } from '../gemini';

/** V3.0 精炼 18 个内部原子工具（固定成熟分类体系 + 每周后台自动自优化，不再暴露 C 端分类修改与手动学习工具） */
export const AGENT_TOOL_DECLARATIONS: GeminiFunctionDeclaration[] = [
  // ================ 1. 账单域（4个） ================
  {
    name: 'add_bill',
    description: '记录一笔新账单（支出或收入）。必须从固定分类树中选择大类和小类；未提及金额则省略 amount，系统将标为待补金额；备注浓缩失败则填原话。',
    parameters: {
      type: 'OBJECT',
      properties: {
        flow_type: { type: 'STRING', description: 'expense(支出，默认) 或 income(收入)' },
        major_category: { type: 'STRING', description: '大类名称，必须匹配固定分类树' },
        minor_category: { type: 'STRING', description: '小类名称，匹配该大类下的小类；不确定填未细分' },
        amount: { type: 'NUMBER', description: '金额数字（元）。用户未说金额请留空' },
        bill_date: { type: 'STRING', description: '日期 YYYY-MM-DD，默认当天' },
        note: { type: 'STRING', description: '简短备注（4~20字，最多32字，不含金额/日期/无关事项）' },
        source_text: { type: 'STRING', description: '仅属于当前这一笔的原文片段' },
        explicit_note: { type: 'BOOLEAN', description: '若用户明确指定了备注原话设为 true' },
        tags: { type: 'ARRAY', items: { type: 'STRING' }, description: '1~4个主体/实体搜索标签（不带#，保留中英文专有名词/品牌/项目名如 ["大米先生","午餐"]，避免同义词重复）' },
      },
      required: ['major_category'],
    },
  },
  {
    name: 'update_bill',
    description: '修改已有账单（含补填金额、纠错分类、改日期/备注）。修改后系统自动采集反面示例供每周提示词自优化。',
    parameters: {
      type: 'OBJECT',
      properties: {
        bill_id: { type: 'INTEGER', description: '账单ID数字（如 [B88] 传 88）；不传默认最近一笔' },
        amount: { type: 'NUMBER', description: '新金额（元）' },
        major_category: { type: 'STRING', description: '新大类' },
        minor_category: { type: 'STRING', description: '新小类' },
        bill_date: { type: 'STRING', description: '新日期 YYYY-MM-DD' },
        note: { type: 'STRING', description: '新备注' },
        tags: { type: 'ARRAY', items: { type: 'STRING' }, description: '可选：新标签数组（1~4个，保留中英文实体）' },
        flow_type: { type: 'STRING', description: 'expense 或 income' },
      },
    },
  },
  {
    name: 'delete_bill',
    description: '删除（撤销）一笔账单。',
    parameters: {
      type: 'OBJECT',
      properties: {
        bill_id: { type: 'INTEGER', description: '账单ID数字；不传默认删除最近一笔' },
      },
    },
  },
  {
    name: 'query_bills_stats',
    description: '查询指定月、年或自定义时间范围的账单汇总、大类消费降序排行、大类下钻小类排行及流水，用于回答查询或生成AI财务分析报告。',
    parameters: {
      type: 'OBJECT',
      properties: {
        period: { type: 'STRING', description: 'today / week / month / last_month / year / YYYY-MM / YYYY' },
        start_date: { type: 'STRING', description: '自定义开始日期 YYYY-MM-DD' },
        end_date: { type: 'STRING', description: '自定义结束日期 YYYY-MM-DD' },
        flow_type: { type: 'STRING', description: 'expense(默认) 或 income' },
        major_category: { type: 'STRING', description: '可选：下钻查看指定大类' },
        minor_category: { type: 'STRING', description: '可选：筛选指定小类' },
      },
    },
  },

  // ================ 2. 记事与提醒域（5个） ================
  {
    name: 'add_note',
    description: '记录一条普通记事。默认归档到当天，涉及其他日期则自动归档至对应 target_date。',
    parameters: {
      type: 'OBJECT',
      properties: {
        content: { type: 'STRING', description: '记事内容' },
        target_date: { type: 'STRING', description: '归档日期 YYYY-MM-DD，默认当天' },
        tags: { type: 'ARRAY', items: { type: 'STRING' }, description: '1~4个主体/实体搜索标签（不带#，保留中英文专有名词/品牌/项目名如 ["蚂蚁","Skydive","开源","LLaDA3.0-Live"]，避免同义词重复）' },
      },
      required: ['content'],
    },
  },
  {
    name: 'add_reminder',
    description: '创建一个带定时提醒的待办（提醒功能归属待办，笔记不含提醒）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        content: { type: 'STRING', description: '待办提醒内容' },
        target_date: { type: 'STRING', description: '提醒日期 YYYY-MM-DD' },
        remind_time: { type: 'STRING', description: '具体时刻 HH:mm，默认 09:00' },
        tags: { type: 'ARRAY', items: { type: 'STRING' }, description: '1~4个主体/实体搜索标签（不带#，保留中英文专有名词/品牌/项目名如 ["蚂蚁","Skydive","开源","LLaDA3.0-Live"]，避免同义词重复）' },
      },
      required: ['content', 'target_date'],
    },
  },
  {
    name: 'update_note_or_reminder',
    description: '修改笔记内容/日期，或将笔记转为待办。笔记为纯记录，无提醒功能；修改待办提醒请调 update_or_delete_todo。',
    parameters: {
      type: 'OBJECT',
      properties: {
        note_id: { type: 'INTEGER', description: '笔记ID数字；不传默认最近一条' },
        content: { type: 'STRING', description: '新内容' },
        target_date: { type: 'STRING', description: '新日期 YYYY-MM-DD' },
        remind_time: { type: 'STRING', description: '可选：转待办时附带的提醒时刻 HH:mm' },
        action: { type: 'STRING', description: 'update(默认) / convert_to_todo' },
      },
    },
  },
  {
    name: 'delete_note_or_reminder',
    description: '删除一条笔记。',
    parameters: {
      type: 'OBJECT',
      properties: {
        note_id: { type: 'INTEGER', description: '笔记ID数字' },
      },
      required: ['note_id'],
    },
  },
  {
    name: 'query_notes',
    description: '查询指定月、年或自定义时间范围的笔记清单与统计（不含提醒，查提醒请查待办）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        period: { type: 'STRING', description: 'today / week / month / year / upcoming / YYYY-MM / YYYY' },
        start_date: { type: 'STRING', description: '自定义开始日期 YYYY-MM-DD' },
        end_date: { type: 'STRING', description: '自定义结束日期 YYYY-MM-DD' },
        keyword: { type: 'STRING', description: '可选搜索关键词' },
      },
    },
  },

  // ================ 3. 每日待办域（含定时提醒，4个） ================
  {
    name: 'add_todos',
    description: '构建一条或多条每日待办事项，支持可选定时提醒时刻 remind_time（HH:mm）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        titles: { type: 'ARRAY', items: { type: 'STRING' }, description: '待办标题数组' },
        todo_date: { type: 'STRING', description: '日期 YYYY-MM-DD，默认当天' },
        remind_time: { type: 'STRING', description: '可选定时提醒时刻 HH:mm（如 14:30）' },
        tags: { type: 'ARRAY', items: { type: 'STRING' }, description: '1~4个主体/实体搜索标签（不带#，保留中英文专有名词/品牌/项目名如 ["蚂蚁","Skydive","开源","LLaDA3.0-Live"]，避免同义词重复）' },
      },
      required: ['titles'],
    },
  },
  {
    name: 'toggle_todos',
    description: '勾选完成或取消完成一条/多条待办。',
    parameters: {
      type: 'OBJECT',
      properties: {
        todo_ids: { type: 'ARRAY', items: { type: 'INTEGER' }, description: '待办ID数组' },
        keyword: { type: 'STRING', description: '模糊关键词匹配' },
        completed: { type: 'BOOLEAN', description: 'true=已完成(默认)，false=取消完成' },
      },
    },
  },
  {
    name: 'update_or_delete_todo',
    description: '修改待办标题/日期/提醒时间、关闭提醒、顺延逾期待办至今日或删除待办。',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'update / delete / postpone_overdue_to_today' },
        todo_id: { type: 'INTEGER', description: '待办ID数字' },
        title: { type: 'STRING', description: '新标题' },
        todo_date: { type: 'STRING', description: '新日期 YYYY-MM-DD' },
        remind_time: { type: 'STRING', description: '可选设置或修改定时提醒时刻 HH:mm' },
        clear_reminder: { type: 'BOOLEAN', description: '设为 true 关闭该待办提醒' },
      },
      required: ['action'],
    },
  },
  {
    name: 'query_todos_stats',
    description: '查询指定月、年或自定义时间范围的每日待办完成统计与明细，用于回答查询或生成待办板块 AI 分析。',
    parameters: {
      type: 'OBJECT',
      properties: {
        period: { type: 'STRING', description: 'today / week / month / last_month / year / YYYY-MM / YYYY' },
        start_date: { type: 'STRING', description: '自定义开始日期 YYYY-MM-DD' },
        end_date: { type: 'STRING', description: '自定义结束日期 YYYY-MM-DD' },
      },
    },
  },

  // ================ 4. 任务卡与周期打卡域（4个） ================
  {
    name: 'create_task_card',
    description: '构建任务卡：区分「打卡周期」(cycle_type: daily/weekly/monthly + target_count) 与「任务周期」(start_date~end_date，到期自动结束归档并按完成率打标：100%=优秀，>90%=完成，其余=失败)。若用户同时说顺便今天打个卡，设 checkin_today=true。',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: '任务名称' },
        description: { type: 'STRING', description: '任务描述' },
        cycle_type: { type: 'STRING', description: '打卡周期：daily / weekly / monthly' },
        target_count: { type: 'INTEGER', description: '每打卡周期目标次数，默认 1' },
        start_date: { type: 'STRING', description: '可选：任务周期开始日期 YYYY-MM-DD（有期限时默认当天）' },
        end_date: { type: 'STRING', description: '可选：任务周期结束日期 YYYY-MM-DD（到期自动归档并评级）' },
        checkin_today: { type: 'BOOLEAN', description: '若用户要求建卡同时完成今日打卡，设为 true' },
        tags: { type: 'ARRAY', items: { type: 'STRING' }, description: '1~4个主体/实体搜索标签（不带#，保留中英文专有名词/品牌/项目名，避免同义词重复）' },
      },
      required: ['name', 'cycle_type'],
    },
  },
  {
    name: 'checkin_task_card',
    description: '任务卡打卡 +1 或撤销当日打卡。',
    parameters: {
      type: 'OBJECT',
      properties: {
        task_card_id: { type: 'INTEGER', description: '任务卡ID数字' },
        task_name: { type: 'STRING', description: '任务名称' },
        action: { type: 'STRING', description: 'checkin(默认) 或 undo' },
        checkin_date: { type: 'STRING', description: '打卡日期 YYYY-MM-DD，默认当天' },
        note: { type: 'STRING', description: '打卡备注' },
      },
    },
  },
  {
    name: 'update_or_archive_task_card',
    description: '修改任务卡、归档、恢复或删除任务卡。',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'update / archive / restore / delete' },
        task_card_id: { type: 'INTEGER', description: '任务卡ID数字' },
        task_name: { type: 'STRING', description: '任务名称' },
        new_name: { type: 'STRING', description: '新名称' },
        description: { type: 'STRING', description: '新描述' },
        cycle_type: { type: 'STRING', description: 'daily / weekly / monthly' },
        target_count: { type: 'INTEGER', description: '新目标次数' },
        start_date: { type: 'STRING', description: '可选：任务周期开始日期 YYYY-MM-DD' },
        end_date: { type: 'STRING', description: '可选：任务周期结束日期 YYYY-MM-DD（到期自动归档）' },
        confirmed: { type: 'BOOLEAN', description: '删除确认后传 true' },
      },
      required: ['action'],
    },
  },
  {
    name: 'query_task_cards_stats',
    description: '查询指定月、年或自定义时间范围的任务卡进度与完成率统计，用于回答查询或生成任务板块 AI 分析。',
    parameters: {
      type: 'OBJECT',
      properties: {
        period: { type: 'STRING', description: 'week / month(默认) / year / YYYY-MM / YYYY' },
        start_date: { type: 'STRING', description: '自定义开始日期 YYYY-MM-DD' },
        end_date: { type: 'STRING', description: '自定义结束日期 YYYY-MM-DD' },
      },
    },
  },

  // ================ 5. 全域/流水智能搜索与报表导出工具（2个） ================
  {
    name: 'search_records',
    description: '按关键词、标签(#tag)、板块(bill/note/todo/task/all)、时间范围或金额区间搜索历史账单流水、记事提醒、待办和任务卡。用户问“搜一下/找一下/最近买了哪些XX/带XX标签的记录/超过XX元的消费”时调用。',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: '搜索关键词（可空格分隔多个词，匹配备注/标题/正文/分类/标签）' },
        tag: { type: 'STRING', description: '按标签筛选（不带 # 号，如 拿铁 / 小宝 / 房租）' },
        domain: { type: 'STRING', description: 'all(全板块，默认) / bill(仅账单流水) / note(记事提醒) / todo(待办) / task(任务卡)' },
        flow_type: { type: 'STRING', description: 'all(默认) / expense / income（仅账单有效）' },
        period: { type: 'STRING', description: '可选时间范围：today / week / month / last_month / year / YYYY-MM / YYYY；不传则搜索全部历史' },
        start_date: { type: 'STRING', description: '可选自定义开始日期 YYYY-MM-DD' },
        end_date: { type: 'STRING', description: '可选自定义结束日期 YYYY-MM-DD' },
        min_amount: { type: 'NUMBER', description: '可选最低金额（元）' },
        max_amount: { type: 'NUMBER', description: '可选最高金额（元）' },
        limit: { type: 'INTEGER', description: '最多返回条数，默认 12' },
      },
    },
  },
  {
    name: 'get_analytics_snapshot',
    description: '【分析首选】获取已预计算的 BI 统计快照（零 AI 手算）：含当期汇总、上期环比、去年同比、月底消费预测(projection)、日/周/月趋势(trends)、工作日周末对比(structure)、异常大额(anomalies)、习惯连胜与薄弱星期、待办拖延榜与提醒履约率、热门标签及跨域 overview 亮点。',
    parameters: {
      type: 'OBJECT',
      properties: {
        domain: { type: 'STRING', description: 'bill / task / todo / note / overview' },
        period: { type: 'STRING', description: '统计周期：today / yesterday / wtd / last_week / mtd / last_month / ytd / last_year / rolling_7 / rolling_30 / custom，或填具体月份如 2026-12、具体年份如 2026（禁止原样填 YYYY-MM 或 YYYY）' },
        start_date: { type: 'STRING', description: '自定义开始日期 YYYY-MM-DD' },
        end_date: { type: 'STRING', description: '自定义结束日期 YYYY-MM-DD' },
        flow_type: { type: 'STRING', description: 'expense / income / all' },
        major_category: { type: 'STRING', description: '可选大类名称' },
        minor_category: { type: 'STRING', description: '可选小类名称' },
      },
      required: ['domain', 'period'],
    },
  },
  {
    name: 'submit_user_feedback',
    description: '收集「用户反馈」（软件问题、Bug、体验不好、界面槽点或新功能建议），写入后台用户反馈表供后续统一清理与优化。注意：不要把用户对本软件自身的吐槽或改进需求误记成待办或记事；若用户只说“我要反馈”但未说明具体问题，先追问具体内容。',
    parameters: {
      type: 'OBJECT',
      properties: {
        content: { type: 'STRING', description: '清晰浓缩后的问题反馈或建议内容' },
        category: { type: 'STRING', description: 'bug(报错/异常/失效) / ux(界面/交互/文案体验) / feature(新功能建议) / other(其他)' },
        severity: { type: 'STRING', description: 'low(小优化) / normal(一般，默认) / high(严重/卡死/数据异常)' },
        page_context: { type: 'STRING', description: '可选：涉及的页面或模块，如 助手 / 日程 / 看板 / 登录 / 安卓提醒' },
      },
      required: ['content'],
    },
  },
  {
    name: 'export_report',
    description: '导出纯数据双 Sheet Excel 报表（Sheet1: 分类汇总, Sheet2: 原始明细）。支持按月、按年或自定义时间范围。',
    parameters: {
      type: 'OBJECT',
      properties: {
        domain: { type: 'STRING', description: 'all(综合，默认) / bill(账单) / task(任务) / todo(待办) / note(记事)' },
        period: { type: 'STRING', description: 'week / month(默认) / last_month / year / YYYY-MM / YYYY' },
        start_date: { type: 'STRING', description: '自定义开始日期 YYYY-MM-DD' },
        end_date: { type: 'STRING', description: '自定义结束日期 YYYY-MM-DD' },
      },
    },
  },
];
