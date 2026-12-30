/**
 * 当 D1 数据库刚初始化完成但尚未手动执行 seed 脚本时，自动灌入用户上传的《分类》表预设二级分类，
 * 降低非技术用户首次部署门槛。
 */
const DEFAULT_CATEGORIES: Array<[string, string, string, string, number]> = [
  ['expense', '买菜菜', '蔬菜豆制品', '买青菜、根茎、豆制品等做饭食材', 10],
  ['expense', '买菜菜', '肉蛋奶水产', '猪肉、牛肉、鸡鸭、鸡蛋、牛奶、鱼虾等', 11],
  ['expense', '买菜菜', '粮油调料', '米面粮油、盐酱醋、葱姜蒜等厨房调味', 12],
  ['expense', '买菜菜', '其他生鲜', '其他菜市场或买菜平台采购', 13],
  ['expense', '早午晚餐', '早餐', '包子、豆浆、油条、粉面、面包等日常早饭', 20],
  ['expense', '早午晚餐', '午餐', '日常工作餐、快餐、外卖午饭', 21],
  ['expense', '早午晚餐', '晚餐', '日常正餐晚饭、外卖晚餐', 22],
  ['expense', '早午晚餐', '夜宵简餐', '加班餐、夜宵等日常简餐', 23],
  ['expense', '小宝消费', '吃穿玩具', '给小宝买的零食衣物、玩具绘本等', 30],
  ['expense', '小宝消费', '日用耗材', '小宝日常洗护、纸尿裤、日用品等', 31],
  ['expense', '小宝消费', '其他小宝消费', '其他直接用于小宝的日常消费', 32],
  ['expense', '公共交通', '地铁公交', '地铁、公交卡充值、城轨等', 40],
  ['expense', '公共交通', '打车网约车', '滴滴、高德打车、出租车', 41],
  ['expense', '公共交通', '共享单车', '单车、电单车骑行', 42],
  ['expense', '公共交通', '长途出行', '高铁、火车、机票、长途大巴', 43],
  ['expense', '日常用品', '日化洗护', '洗发水、沐浴露、纸巾、洗衣液等', 50],
  ['expense', '日常用品', '居家消耗', '垃圾袋、电池、厨房纸、清洁耗材等', 51],
  ['expense', '日常用品', '生活杂物', '一般居家日用百货、小配件', 52],
  ['expense', '学习用品', '书籍资料', '纸质书、电子书、打印资料等', 60],
  ['expense', '学习用品', '文具耗材', '笔、本子、文件夹等文具', 61],
  ['expense', '学习用品', '课程培训', '网课、考试报名、学习软件等', 62],
  ['expense', '水果零食', '水果', '苹果、香蕉、西瓜、草莓等各类水果', 70],
  ['expense', '水果零食', '零食', '坚果、饼干、薯片、糖果等小零食', 71],
  ['expense', '水果零食', '奶茶饮品', '奶茶、咖啡、矿泉水、饮料等', 72],
  ['expense', '腐败海吃', '聚餐大餐', '朋友家庭聚餐、下馆子改善伙食', 80],
  ['expense', '腐败海吃', '火锅烧烤', '火锅、烤肉、烧烤、小龙虾等', 81],
  ['expense', '腐败海吃', '甜品下午茶', '蛋糕、精致甜品、网红餐厅打卡', 82],
  ['expense', '小宝经费', '活动经费', '小宝出游、游乐场、兴趣活动等专项经费', 90],
  ['expense', '小宝经费', '零花补贴', '小宝零花钱、奖励金等', 91],
  ['expense', '小宝经费', '教育杂费', '班级费用、园校杂费、资料经费等', 92],
  ['expense', '会员费', '影音娱乐会员', '视频、音乐、游戏等订阅会员', 100],
  ['expense', '会员费', '效率工具会员', '网盘、AI、笔记软件、云服务会员', 101],
  ['expense', '会员费', '购物外卖会员', '88VIP、京东Plus、美团/饿了么会员等', 102],
  ['expense', '其他', '未细分', '无法归入上述分类的零星支出', 110],
  ['income', '礼金收入', '红包礼金', '亲友红包、节日礼金、随礼回礼', 200],
  ['income', '工资收入', '基本工资', '每月薪资、兼职劳务收入', 210],
  ['income', '工资收入', '奖金补贴', '绩效奖金、年终奖、餐补交补等', 211],
  ['income', '中奖收入', '抽奖返现', '抽奖中奖、彩票、平台返现红包', 220],
  ['income', '其他收入', '未细分', '退款、二手出闲置、其他杂项收入', 230],
];

let seededChecked = false;

/** 幂等增量建表/加列迁移：保证老库升级后无需手动删库也能无缝兼容 V4.0 新字段与数仓表 */
async function ensureSchemaMigrated(db: D1Database): Promise<void> {
  const migrations = [
    `ALTER TABLE bills ADD COLUMN category_id INTEGER`,
    `ALTER TABLE bills ADD COLUMN amount_fen INTEGER`,
    `ALTER TABLE bills ADD COLUMN classification_status TEXT NOT NULL DEFAULT 'classified'`,
    `ALTER TABLE bills ADD COLUMN note_source TEXT NOT NULL DEFAULT 'auto'`,
    `ALTER TABLE bills ADD COLUMN tags TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE bills ADD COLUMN source_text TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE bills ADD COLUMN version INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE notes ADD COLUMN tags TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE notes ADD COLUMN version INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE todos ADD COLUMN raw_input TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE todos ADD COLUMN original_date TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE todos ADD COLUMN postpone_count INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE todos ADD COLUMN reopen_count INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE todos ADD COLUMN tags TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE todos ADD COLUMN version INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE task_cards ADD COLUMN raw_input TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE task_cards ADD COLUMN tags TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE task_cards ADD COLUMN delete_batch_id TEXT`,
    `ALTER TABLE task_cards ADD COLUMN version INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE task_checkins ADD COLUMN rule_version INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE task_checkins ADD COLUMN action_id TEXT`,
    `ALTER TABLE task_checkins ADD COLUMN delete_batch_id TEXT`,
    `ALTER TABLE chat_messages ADD COLUMN request_id TEXT`,
    `UPDATE bills SET amount_fen = CAST(ROUND(amount * 100) AS INTEGER) WHERE amount IS NOT NULL AND amount_fen IS NULL`,
    `UPDATE todos SET original_date = todo_date WHERE original_date = ''`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_checkins_action_id ON task_checkins(action_id) WHERE action_id IS NOT NULL`,
    `CREATE TABLE IF NOT EXISTS task_rule_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_card_id INTEGER NOT NULL,
      version INTEGER NOT NULL,
      effective_from TEXT NOT NULL,
      effective_to TEXT,
      cycle_type TEXT NOT NULL,
      target_count INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      source TEXT NOT NULL DEFAULT 'user',
      quality TEXT NOT NULL DEFAULT 'exact',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(task_card_id, version)
    )`,
    `CREATE TABLE IF NOT EXISTS pending_confirmations (
      action_key TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS login_rate_limits (
      client_key TEXT PRIMARY KEY,
      fail_count INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS agent_requests (
      request_id TEXT PRIMARY KEY,
      request_fingerprint TEXT NOT NULL,
      raw_message TEXT NOT NULL,
      client_time_json TEXT NOT NULL,
      context_json TEXT NOT NULL DEFAULT '{}',
      plan_version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'processing',
      cursor INTEGER NOT NULL DEFAULT 0,
      lease_until TEXT,
      result_json TEXT,
      message_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS agent_actions (
      action_id TEXT PRIMARY KEY,
      request_id TEXT,
      ordinal INTEGER NOT NULL DEFAULT 1,
      source_span TEXT NOT NULL DEFAULT '',
      tool_name TEXT NOT NULL,
      args_json TEXT NOT NULL DEFAULT '{}',
      depends_on_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'pending',
      entity_type TEXT,
      entity_id INTEGER,
      before_version INTEGER,
      after_version INTEGER,
      result_json TEXT,
      error_code TEXT,
      error_message TEXT,
      retryable INTEGER NOT NULL DEFAULT 0,
      retry_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_actions_req_ord ON agent_actions(request_id, ordinal) WHERE request_id IS NOT NULL`,
    `CREATE TABLE IF NOT EXISTS change_log (
      revision INTEGER PRIMARY KEY AUTOINCREMENT,
      action_id TEXT,
      domain TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      op TEXT NOT NULL,
      affected_dates_json TEXT NOT NULL DEFAULT '[]',
      affected_dims_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS todo_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      todo_id INTEGER NOT NULL,
      action_id TEXT,
      event_type TEXT NOT NULL,
      from_date TEXT,
      to_date TEXT,
      event_date TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS reminder_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      note_id INTEGER NOT NULL,
      action_id TEXT,
      event_type TEXT NOT NULL,
      event_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS bi_day (
      domain TEXT NOT NULL,
      business_date TEXT NOT NULL,
      dimension_key TEXT NOT NULL,
      metric_version TEXT NOT NULL DEFAULT 'v1',
      payload_json TEXT NOT NULL,
      source_revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (domain, business_date, dimension_key, metric_version)
    )`,
    `CREATE TABLE IF NOT EXISTS bi_cycle (
      task_id INTEGER NOT NULL,
      rule_version INTEGER NOT NULL,
      cycle_start TEXT NOT NULL,
      cycle_end TEXT NOT NULL,
      cycle_type TEXT NOT NULL,
      target_count INTEGER NOT NULL,
      actual_count INTEGER NOT NULL,
      effective_count INTEGER NOT NULL,
      achieved INTEGER NOT NULL,
      settled INTEGER NOT NULL,
      quality TEXT NOT NULL DEFAULT 'exact',
      source_revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (task_id, rule_version, cycle_start)
    )`,
    `CREATE TABLE IF NOT EXISTS bi_snapshot (
      snapshot_id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      metric_version TEXT NOT NULL DEFAULT 'v1',
      generation INTEGER NOT NULL,
      domain TEXT NOT NULL,
      period_type TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      as_of TEXT NOT NULL,
      source_revision INTEGER NOT NULL DEFAULT 0,
      current_json TEXT NOT NULL,
      comparisons_json TEXT NOT NULL,
      breakdown_json TEXT NOT NULL DEFAULT '{}',
      quality_json TEXT NOT NULL DEFAULT '{}',
      generated_at TEXT NOT NULL,
      UNIQUE(scope_key, metric_version, generation)
    )`,
    `CREATE TABLE IF NOT EXISTS bi_manifest (
      scope_key TEXT NOT NULL,
      metric_version TEXT NOT NULL DEFAULT 'v1',
      snapshot_id TEXT NOT NULL,
      generation INTEGER NOT NULL,
      source_revision INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ready',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (scope_key, metric_version)
    )`,
    `CREATE TABLE IF NOT EXISTS bi_dirty (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope_key TEXT,
      domain TEXT NOT NULL,
      affected_date TEXT,
      dimension_key TEXT,
      revision INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT 'write',
      status TEXT NOT NULL DEFAULT 'pending',
      retry_count INTEGER NOT NULL DEFAULT 0,
      next_retry_at TEXT,
      lease_until TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS bi_job (
      job_id TEXT PRIMARY KEY,
      scope_key TEXT,
      mode TEXT NOT NULL,
      as_of TEXT NOT NULL,
      params_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      cursor TEXT,
      source_revision INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS bi_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS user_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'bug',
      severity TEXT NOT NULL DEFAULT 'normal',
      page_context TEXT NOT NULL DEFAULT '',
      raw_input TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      resolution_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      cleaned_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_user_feedback_status ON user_feedback(status, id DESC)`,
  ];
  for (const sql of migrations) {
    try {
      await db.prepare(sql).run();
    } catch {
      // 列或索引已存在时 SQLite 会报 duplicate column，安全跳过
    }
  }
}

export function resetSeedCheckForTest(): void {
  seededChecked = false;
}

export async function ensureCategoriesSeeded(db: D1Database): Promise<void> {
  if (seededChecked) return;
  try {
    await ensureSchemaMigrated(db);
    const row = await db.prepare(`SELECT COUNT(*) AS cnt FROM categories`).first<{ cnt: number }>();
    if ((row?.cnt || 0) === 0) {
      const stmts = DEFAULT_CATEGORIES.map(([flow, major, minor, desc, sort]) =>
        db
          .prepare(
            `INSERT OR IGNORE INTO categories (flow_type, major_name, minor_name, description, sort_order)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(flow, major, minor, desc, sort),
      );
      await db.batch(stmts);
    }
    seededChecked = true;
  } catch {
    // 忽略未建表前异常，交由正常接口报错提示
  }
}
