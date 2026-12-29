-- AI 随手记 Cloudflare D1 (SQLite) 全量数据库结构（V3.1 终审加固版）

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
  amount REAL,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'pending_amount', 'deleted')),
  bill_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  raw_input TEXT NOT NULL DEFAULT '',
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
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notes_date ON notes(target_date, is_deleted);
CREATE INDEX IF NOT EXISTS idx_notes_reminder ON notes(note_type, reminder_status, target_date);

CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  todo_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  completed_at TEXT,
  tags TEXT NOT NULL DEFAULT '',
  raw_input TEXT NOT NULL DEFAULT '',
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_todos_date_status ON todos(todo_date, status, is_deleted);

CREATE TABLE IF NOT EXISTS task_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  cycle_type TEXT NOT NULL CHECK (cycle_type IN ('daily', 'weekly', 'monthly')),
  target_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  tags TEXT NOT NULL DEFAULT '',
  raw_input TEXT NOT NULL DEFAULT '',
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS task_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_card_id INTEGER NOT NULL,
  checkin_date TEXT NOT NULL,
  cycle_key TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (task_card_id) REFERENCES task_cards(id)
);
CREATE INDEX IF NOT EXISTS idx_checkins_card_cycle ON task_checkins(task_card_id, cycle_key, is_deleted);
CREATE INDEX IF NOT EXISTS idx_checkins_date ON task_checkins(checkin_date, is_deleted);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_date TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  compact_context TEXT NOT NULL DEFAULT '',
  cards_json TEXT NOT NULL DEFAULT '[]',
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
