/**
 * 当 D1 数据库刚初始化完成但尚未手动执行 seed 脚本时，自动灌入用户上传的《分类》表预设二级分类，
 * 降低非技术用户首次部署门槛。
 */
const DEFAULT_CATEGORIES: Array<[string, string, string, string, number]> = [
  // 1. 食品酒水
  ['expense', '食品酒水', '早午晚餐', '早餐、午餐、晚餐、夜宵、外卖及日常正餐', 10],
  ['expense', '食品酒水', '买菜菜', '买青菜、肉蛋奶、粮油调料等做饭生鲜食材', 11],
  ['expense', '食品酒水', '水果零食', '水果、坚果、饼干、泡面、小零食等', 12],
  ['expense', '食品酒水', '饮料牛奶', '奶茶、咖啡、纯牛奶、矿泉水、各类饮品', 13],
  // 2. 行车交通
  ['expense', '行车交通', '公共交通', '地铁、公交、共享单车、城轨、火车高铁等', 20],
  ['expense', '行车交通', '打车租车', '滴滴、高德打车、出租车、租车费用', 21],
  ['expense', '行车交通', '私家车费用', '加油充电、停车费、高速过路费、洗车保养', 22],
  // 3. 交流通讯
  ['expense', '交流通讯', '手机费', '手机话费充值、流量包、套餐月租', 30],
  ['expense', '交流通讯', '邮寄费', '日常寄信、文件邮寄费用', 31],
  ['expense', '交流通讯', '上网费', '宽带费、流量卡、Wi-Fi 相关费用', 32],
  // 4. 居家物业
  ['expense', '居家物业', '日常用品', '纸巾、洗发水、洗衣液、居家日用耗材杂物', 40],
  ['expense', '居家物业', '大件', '家电、家具等居家大件购置', 41],
  ['expense', '居家物业', '水电煤气', '水费、电费、燃气/煤气费', 42],
  ['expense', '居家物业', '房租', '每月房租支出', 43],
  ['expense', '居家物业', '物业管理', '物业费、垃圾清运费、管理费', 44],
  ['expense', '居家物业', '维修保养', '水电维修、家电维修、房屋修缮保养', 45],
  ['expense', '居家物业', '快递费', '网购退换货、日常寄快递费用', 46],
  // 5. 大宝和小宝
  ['expense', '大宝和小宝', '大宝经费', '大宝教育杂费、班级活动、零花补贴等专项经费', 50],
  ['expense', '大宝和小宝', '小宝经费', '小宝教育杂费、班级活动、零花补贴等专项经费', 51],
  ['expense', '大宝和小宝', '小宝消费', '小宝衣物、零食、玩具、绘本及日用耗材', 52],
  // 6. 人情往来
  ['expense', '人情往来', '孝敬父母', '给父母的生活费、礼物、红包等', 60],
  ['expense', '人情往来', '孝敬亲家', '给亲家/岳父母/公婆的红包、礼物等', 61],
  ['expense', '人情往来', '送礼请客', '随礼份子、节礼、请客吃饭等', 62],
  ['expense', '人情往来', '慈善捐助', '公益捐款、爱心捐助', 63],
  ['expense', '人情往来', '借钱', '借给亲友的钱款', 64],
  // 7. 衣服饰品
  ['expense', '衣服饰品', '衣服裤子', '日常服装、外套、裤子、内衣配饰', 70],
  ['expense', '衣服饰品', '鞋子', '运动鞋、皮鞋、拖鞋、靴子等', 71],
  // 8. 休闲娱乐
  ['expense', '休闲娱乐', '运动健身', '健身房、游泳、球类、跑步装备等', 80],
  ['expense', '休闲娱乐', '休闲玩乐', '电影、游戏、KTV、剧本杀、展览门票等', 81],
  ['expense', '休闲娱乐', '旅游度假', '出游景点门票、住宿、游玩消费', 82],
  ['expense', '休闲娱乐', '腐败海吃', '朋友家庭聚餐、火锅烧烤、下馆子改善伙食', 83],
  // 9. 学习进修
  ['expense', '学习进修', '书报杂志', '纸质书、电子书、杂志订阅等', 90],
  ['expense', '学习进修', '学习用品', '笔、本子、文具、打印资料等', 91],
  ['expense', '学习进修', '培训进修', '网课、考证、培训班、学习软件等', 92],
  // 10. 电子产品
  ['expense', '电子产品', '电子设备', '手机、电脑、平板、耳机、数码配件等', 100],
  // 11. 医疗保健
  ['expense', '医疗保健', '药品费', '药店买药、保健品、常备药品', 110],
  ['expense', '医疗保健', '治疗费', '挂号费、检查费、门诊住院治疗费用', 111],
  // 12. 金融保险
  ['expense', '金融保险', '投资亏损', '基金股票等理财投资亏损', 120],
  ['expense', '金融保险', '按揭还款', '房贷、车贷、信用卡分期等还款', 121],
  ['expense', '金融保险', '消费税收', '各类税费、手续费支出', 122],
  ['expense', '金融保险', '保险费用', '重疾险、医疗险、车险等保费', 123],
  ['expense', '金融保险', '赔偿罚款', '违章罚款、损坏赔偿等', 124],
  // 13. 其他杂项
  ['expense', '其他杂项', '会员费', '视频、音乐、AI、云服务、88VIP/Plus 等订阅会员', 130],
  ['expense', '其他杂项', '其他支出', '无法归入上述分类的零星支出', 131],
  ['expense', '其他杂项', '意外丢失', '丢钱、物品遗失等意外损失', 132],
  // 14. 工作购买
  ['expense', '工作购买', '办公物品', '办公耗材、工具设备等工作采购', 140],
  // 15. 出差报销
  ['expense', '出差报销', '出差交通', '出差机票、高铁、打车等交通费', 150],
  ['expense', '出差报销', '出差住宿', '出差酒店民宿住宿费用', 151],
  ['expense', '出差报销', '扣税', '报销或差旅相关扣税费用', 152],
  ['expense', '出差报销', '其他', '其他出差可报销支出', 153],
  // 收入分类（保留现有 5 项）
  ['income', '礼金收入', '红包礼金', '亲友红包、节日礼金、随礼回礼', 200],
  ['income', '工资收入', '基本工资', '每月薪资、兼职劳务收入', 210],
  ['income', '工资收入', '奖金补贴', '绩效奖金、年终奖、餐补交补等', 211],
  ['income', '中奖收入', '抽奖返现', '抽奖中奖、彩票、平台返现红包', 220],
  ['income', '其他收入', '未细分', '退款、二手出闲置、其他杂项收入', 230],
];

const SCHEMA_VERSION = 'v4.5';
let seededChecked = false;

/** 幂等增量建表/加列迁移：保证老库升级后无需手动删库也能无缝兼容 V4.0 新字段与数仓表 */
async function ensureSchemaMigrated(db: D1Database): Promise<void> {
  const migrations = [
    "ALTER TABLE personal_settings ADD COLUMN chat_prompt TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE personal_settings ADD COLUMN report_prompt TEXT NOT NULL DEFAULT ''",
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
    `ALTER TABLE todos ADD COLUMN remind_at TEXT`,
    `ALTER TABLE todos ADD COLUMN reminder_status TEXT NOT NULL DEFAULT 'none'`,
    `CREATE INDEX IF NOT EXISTS idx_todos_reminder ON todos(reminder_status, todo_date, remind_at)`,
    `ALTER TABLE todos ADD COLUMN version INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE task_cards ADD COLUMN raw_input TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE task_cards ADD COLUMN tags TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE task_cards ADD COLUMN start_date TEXT`,
    `ALTER TABLE task_cards ADD COLUMN end_date TEXT`,
    `ALTER TABLE task_cards ADD COLUMN final_rate REAL`,
    `ALTER TABLE task_cards ADD COLUMN result_label TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE task_cards ADD COLUMN delete_batch_id TEXT`,
    `ALTER TABLE task_cards ADD COLUMN version INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE task_checkins ADD COLUMN rule_version INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE task_checkins ADD COLUMN action_id TEXT`,
    `ALTER TABLE task_checkins ADD COLUMN delete_batch_id TEXT`,
    `ALTER TABLE chat_messages ADD COLUMN request_id TEXT`,
    `ALTER TABLE agent_actions ADD COLUMN before_snapshot_json TEXT`,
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
    `CREATE TABLE IF NOT EXISTS app_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level TEXT NOT NULL DEFAULT 'info',
      source TEXT NOT NULL,
      event TEXT NOT NULL,
      message TEXT NOT NULL,
      stack TEXT,
      context_json TEXT,
      request_id TEXT,
      duration_ms INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_app_logs_created ON app_logs(created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_app_logs_level_created ON app_logs(level, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_app_logs_request_id ON app_logs(request_id)`,
  ];
  migrations.push('CREATE INDEX IF NOT EXISTS idx_notes_target_date ON notes(target_date, is_deleted)');
  migrations.push('CREATE INDEX IF NOT EXISTS idx_change_domain_revision ON change_log(domain, revision)');
  const settingsSchema = `CREATE TABLE IF NOT EXISTS personal_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  style TEXT NOT NULL DEFAULT 'default',
  focus TEXT NOT NULL DEFAULT '',
  weekly INTEGER NOT NULL DEFAULT 0,
  chat_prompt TEXT NOT NULL DEFAULT '',
  report_prompt TEXT NOT NULL DEFAULT '',
  report TEXT,
  version INTEGER NOT NULL DEFAULT 1
)`;
  await db.prepare(settingsSchema).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS chat_previews (
  message_id INTEGER PRIMARY KEY REFERENCES chat_messages(id) ON DELETE CASCADE,
  preview TEXT NOT NULL,
  expires_at INTEGER NOT NULL
)`).run();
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
    // 快路径哨兵：仅查 1 行 bi_meta（~0.3ms），版本一致时直接跳过 ~50 条串行迁移 SQL，冷启动直降 1.2~2s！
    try {
      const ver = await db
        .prepare(`SELECT value FROM bi_meta WHERE key = 'schema_version' LIMIT 1`)
        .first<{ value: string }>();
      if (ver?.value === SCHEMA_VERSION) {
        seededChecked = true;
        return;
      }
    } catch {
      // bi_meta 尚未创建（新库），继续走完整迁移
    }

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
    try {
      await db
        .prepare(
          `INSERT INTO bi_meta (key, value, updated_at) VALUES ('schema_version', ?, datetime('now'))
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
        )
        .bind(SCHEMA_VERSION)
        .run();
    } catch {
      // 忽略旧环境缺失 bi_meta 的极罕见情况
    }
    seededChecked = true;
  } catch {
    // 忽略未建表前异常，交由正常接口报错提示
  }
}
