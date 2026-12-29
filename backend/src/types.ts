export interface Env {
  DB: D1Database;
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD?: string;
  JWT_SECRET?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_FALLBACK_MODEL?: string;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  OPENAI_MODEL?: string;
  OPENAI_FALLBACK_MODEL?: string;
  OPENAI_DISABLE_THINKING?: string;
  TIMEZONE?: string;
  CORS_ORIGINS?: string;
  ALLOW_DEV_DEFAULTS?: string;
}

export interface ClientTimeInfo {
  iso?: string;
  date: string;       // YYYY-MM-DD
  time: string;       // HH:mm
  weekday: string;    // 周一 ~ 周日
  timezone: string;   // e.g. Asia/Shanghai
}

export interface AgentCard {
  type: 'bill' | 'note' | 'reminder' | 'todo' | 'task_card' | 'checkin' | 'stats' | 'export' | 'category' | 'learning' | 'confirm';
  title: string;
  subtitle?: string;
  statusTag?: string;
  badgeColor?: 'emerald' | 'amber' | 'rose' | 'indigo' | 'slate';
  data: Record<string, unknown>;
}

export interface ToolExecutionResult {
  toolName: string;
  success: boolean;
  needConfirmation?: boolean;
  cards?: AgentCard[];
  compactSummary: string;
  directReply: string;
  needsLlmSynthesis?: boolean;
  llmPayload: Record<string, unknown>;
}

export interface AgentChatResponse {
  reply: string;
  cards: AgentCard[];
  toolCalls: string[];
  modelUsed: string;
  compressed: boolean;
  messageId: number;
  baseline: {
    todayExpense: number;
    weekExpense: number;
    monthExpense: number;
  };
}
