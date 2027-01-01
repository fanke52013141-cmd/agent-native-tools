-- AI 随手记 Cloudflare D1 (SQLite) 全量数据库结构（V4.0 Agent 原生可靠执行 + 轻量数仓版）

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  flow_type TEXT NOT NULL CHECK (flow_type IN ('expense', 'income')),
  major_name TEXT NOT NULL,
  minor_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 100,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(flow_type, major_name, minor_name)
);

CREATE TABLE IF NOT EXISTS bills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  flow_type TEXT NOT NULL DEFAULT 'expense' CHECK (flow_type IN ('expense', 'income')),
  major_category TEXT NOT NULL,
  minor_category TEXT NOT NULL DEFAULT '未细分',
  category_id INTEGER,
  amount REAL,
  amount_fen INTEGER,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'pending_amount', 'deleted')),
  classification_status TEXT NOT NULL DEFAULT 'classified' CHECK (classification_status IN ('classified', 'unclassified')),
  bill_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  note_source TEXT NOT NULL DEFAULT 'auto' CHECK (note_source IN ('auto', 'user')),
  tags TEXT NOT NULL DEFAULT '',
  raw_input TEXT NOT NULL DEFAULT '',
  source_text TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bills_date_status ON bills(bill_date, status);
CREATE INDEX IF NOT EXISTS idx_bills_cat ON bills(flow_type, major_category, minor_category);

-- 通用 AI 反面示例反馈表：人工修改 AI 记下的记录时静默留痕，供每周定时自优化提示词
CREATE TABLE IF NOT EXISTS ai_feedback_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('bill', 'note', 'todo', 'task')),
  entity_id INTEGER NOT NULL,
  raw_input TEXT NOT NULL DEFAULT '',
  ai_output TEXT NOT NULL,
  user_corrected TEXT NOT NULL,
  week_key TEXT NOT NULL,
  optimized INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_feedback_opt ON ai_feedback_samples(optimized, created_at);

-- 每周自优化生成的提示词补丁（含提炼习惯规则 + 精选反面示例，静默注入 System Prompt）
CREATE TABLE IF NOT EXISTS weekly_prompt_patches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  week_key TEXT NOT NULL,
  sample_count INTEGER NOT NULL DEFAULT 0,
  prompt_patch TEXT NOT NULL,
  negative_examples_text TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_type TEXT NOT NULL DEFAULT 'note' CHECK (note_type IN ('note', 'reminder')),
  target_date TEXT NOT NULL,
  remind_at TEXT,
  content TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '',
  raw_input TEXT NOT NULL DEFAULT '',
  reminder_status TEXT NOT NULL DEFAULT 'none' CHECK (reminder_status IN ('none', 'pending', 'done')),
  is_deleted INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notes_date ON notes(target_date, is_deleted);
CREATE INDEX IF NOT EXISTS idx_notes_target_date ON notes(target_date, is_deleted);
CREATE INDEX IF NOT EXISTS idx_notes_reminder ON notes(note_type, reminder_status, target_date);

CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  todo_date TEXT NOT NULL,
  original_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  remind_at TEXT,
  reminder_status TEXT NOT NULL DEFAULT 'none' CHECK (reminder_status IN ('none', 'pending', 'done')),
  completed_at TEXT,
  postpone_count INTEGER NOT NULL DEFAULT 0,
  reopen_count INTEGER NOT NULL DEFAULT 0,
  tags TEXT NOT NULL DEFAULT '',
  raw_input TEXT NOT NULL DEFAULT '',
  is_deleted INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_todos_date_status ON todos(todo_date, status, is_deleted);
CREATE INDEX IF NOT EXISTS idx_todos_reminder ON todos(reminder_status, todo_date, remind_at);

CREATE TABLE IF NOT EXISTS task_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  cycle_type TEXT NOT NULL CHECK (cycle_type IN ('daily', 'weekly', 'monthly')),
  target_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  start_date TEXT,
  end_date TEXT,
  final_rate REAL,
  result_label TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  raw_input TEXT NOT NULL DEFAULT '',
  delete_batch_id TEXT,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS task_rule_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_card_id INTEGER NOT NULL,
  version INTEGER NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  cycle_type TEXT NOT NULL CHECK (cycle_type IN ('daily', 'weekly', 'monthly')),
  target_count INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  source TEXT NOT NULL DEFAULT 'user',
  quality TEXT NOT NULL DEFAULT 'exact' CHECK (quality IN ('exact', 'estimated')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(task_card_id, version),
  FOREIGN KEY (task_card_id) REFERENCES task_cards(id)
);
CREATE INDEX IF NOT EXISTS idx_task_rules_lookup ON task_rule_versions(task_card_id, effective_from);

CREATE TABLE IF NOT EXISTS task_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_card_id INTEGER NOT NULL,
  checkin_date TEXT NOT NULL,
  cycle_key TEXT NOT NULL,
  rule_version INTEGER NOT NULL DEFAULT 1,
  action_id TEXT,
  delete_batch_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (task_card_id) REFERENCES task_cards(id)
);
CREATE INDEX IF NOT EXISTS idx_checkins_card_cycle ON task_checkins(task_card_id, cycle_key, is_deleted);
CREATE INDEX IF NOT EXISTS idx_checkins_date ON task_checkins(checkin_date, is_deleted);
CREATE UNIQUE INDEX IF NOT EXISTS idx_checkins_action_id ON task_checkins(action_id) WHERE action_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_date TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  compact_context TEXT NOT NULL DEFAULT '',
  cards_json TEXT NOT NULL DEFAULT '[]',
  request_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_chat_session ON chat_messages(session_date, id);

CREATE TABLE IF NOT EXISTS chat_summaries (
  session_date TEXT PRIMARY KEY,
  summary_text TEXT NOT NULL DEFAULT '',
  last_compressed_msg_id INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS exports (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  domain TEXT NOT NULL,
  period_label TEXT NOT NULL,
  content_type TEXT NOT NULL CHECK (content_type IN ('detail', 'analysis', 'both')),
  summary_text TEXT NOT NULL DEFAULT '',
  file_base64 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_exports_created ON exports(created_at DESC);

-- 服务端高危删除二次确认表（防止模型绕过确认误删）
CREATE TABLE IF NOT EXISTS pending_confirmations (
  action_key TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL
);

-- 登录防爆破记录表
CREATE TABLE IF NOT EXISTS login_rate_limits (
  client_key TEXT PRIMARY KEY,
  fail_count INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

-- ==================== A1: 请求幂等、逐项动作与审计变更流 ====================
CREATE TABLE IF NOT EXISTS agent_requests (
  request_id TEXT PRIMARY KEY,
  request_fingerprint TEXT NOT NULL,
  raw_message TEXT NOT NULL,
  client_time_json TEXT NOT NULL,
  context_json TEXT NOT NULL DEFAULT '{}',
  plan_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'incomplete', 'needs_input', 'partial', 'succeeded', 'failed')),
  cursor INTEGER NOT NULL DEFAULT 0,
  lease_until TEXT,
  result_json TEXT,
  message_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS agent_actions (
  action_id TEXT PRIMARY KEY,
  request_id TEXT,
  ordinal INTEGER NOT NULL DEFAULT 1,
  source_span TEXT NOT NULL DEFAULT '',
  tool_name TEXT NOT NULL,
  args_json TEXT NOT NULL DEFAULT '{}',
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'blocked', 'awaiting_confirmation', 'undone', 'needs_input')),
  entity_type TEXT,
  entity_id INTEGER,
  before_version INTEGER,
  after_version INTEGER,
  before_snapshot_json TEXT,
  result_json TEXT,
  error_code TEXT,
  error_message TEXT,
  retryable INTEGER NOT NULL DEFAULT 0,
  retry_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_actions_req_ord ON agent_actions(request_id, ordinal) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_agent_actions_req ON agent_actions(request_id, ordinal);

CREATE TABLE IF NOT EXISTS change_log (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  action_id TEXT,
  domain TEXT NOT NULL CHECK (domain IN ('bill', 'todo', 'note', 'task')),
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  op TEXT NOT NULL,
  affected_dates_json TEXT NOT NULL DEFAULT '[]',
  affected_dims_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_change_domain_revision ON change_log(domain, revision);
CREATE INDEX IF NOT EXISTS idx_change_log_rev ON change_log(revision);

CREATE TABLE IF NOT EXISTS todo_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  todo_id INTEGER NOT NULL,
  action_id TEXT,
  event_type TEXT NOT NULL CHECK (event_type IN ('created', 'rescheduled', 'completed', 'reopened', 'deleted', 'restored')),
  from_date TEXT,
  to_date TEXT,
  event_date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_todo_events_todo ON todo_events(todo_id, id);

CREATE TABLE IF NOT EXISTS reminder_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL,
  action_id TEXT,
  event_type TEXT NOT NULL CHECK (event_type IN ('scheduled', 'triggered', 'confirmed', 'snoozed', 'converted_to_todo', 'deleted', 'restored')),
  event_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reminder_events_note ON reminder_events(note_id, id);

-- ==================== A5: D1 轻量数据仓库物化表 ====================
CREATE TABLE IF NOT EXISTS bi_day (
  domain TEXT NOT NULL,
  business_date TEXT NOT NULL,
  dimension_key TEXT NOT NULL,
  metric_version TEXT NOT NULL DEFAULT 'v1',
  payload_json TEXT NOT NULL,
  source_revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (domain, business_date, dimension_key, metric_version)
);
CREATE INDEX IF NOT EXISTS idx_bi_day_lookup ON bi_day(domain, business_date, dimension_key);

CREATE TABLE IF NOT EXISTS bi_cycle (
  task_id INTEGER NOT NULL,
  rule_version INTEGER NOT NULL,
  cycle_start TEXT NOT NULL,
  cycle_end TEXT NOT NULL,
  cycle_type TEXT NOT NULL CHECK (cycle_type IN ('daily', 'weekly', 'monthly')),
  target_count INTEGER NOT NULL,
  actual_count INTEGER NOT NULL,
  effective_count INTEGER NOT NULL,
  achieved INTEGER NOT NULL,
  settled INTEGER NOT NULL,
  quality TEXT NOT NULL DEFAULT 'exact',
  source_revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (task_id, rule_version, cycle_start)
);
CREATE INDEX IF NOT EXISTS idx_bi_cycle_lookup ON bi_cycle(task_id, cycle_start);

CREATE TABLE IF NOT EXISTS bi_snapshot (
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
);
CREATE INDEX IF NOT EXISTS idx_bi_snapshot_scope ON bi_snapshot(scope_key, generation);

CREATE TABLE IF NOT EXISTS bi_manifest (
  scope_key TEXT NOT NULL,
  metric_version TEXT NOT NULL DEFAULT 'v1',
  snapshot_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  source_revision INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ready',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (scope_key, metric_version)
);

CREATE TABLE IF NOT EXISTS bi_dirty (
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
);
CREATE INDEX IF NOT EXISTS idx_bi_dirty_status ON bi_dirty(status, next_retry_at);

CREATE TABLE IF NOT EXISTS bi_job (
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
);
CREATE INDEX IF NOT EXISTS idx_bi_job_scope ON bi_job(scope_key, status);

CREATE TABLE IF NOT EXISTS bi_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ==================== 用户反馈收集表（通过 Agent 工具触发，供后台定期清理与编程优化） ====================
CREATE TABLE IF NOT EXISTS user_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'bug' CHECK (category IN ('bug', 'ux', 'feature', 'other')),
  severity TEXT NOT NULL DEFAULT 'normal' CHECK (severity IN ('low', 'normal', 'high')),
  page_context TEXT NOT NULL DEFAULT '',
  raw_input TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cleaned', 'resolved')),
  resolution_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  cleaned_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_user_feedback_status ON user_feedback(status, id DESC);

-- ==================== 全链路错误与运行日志表 ====================
CREATE TABLE IF NOT EXISTS app_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warn', 'error')),
  source TEXT NOT NULL,
  event TEXT NOT NULL,
  message TEXT NOT NULL,
  stack TEXT,
  context_json TEXT,
  request_id TEXT,
  duration_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_app_logs_created ON app_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_logs_level_created ON app_logs(level, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_logs_request_id ON app_logs(request_id);

CREATE TABLE IF NOT EXISTS personal_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  style TEXT NOT NULL DEFAULT 'default',
  focus TEXT NOT NULL DEFAULT '',
  weekly INTEGER NOT NULL DEFAULT 0,
  chat_prompt TEXT NOT NULL DEFAULT '',
  report_prompt TEXT NOT NULL DEFAULT '',
  report TEXT,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS chat_previews (
  message_id INTEGER PRIMARY KEY REFERENCES chat_messages(id) ON DELETE CASCADE,
  preview TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
