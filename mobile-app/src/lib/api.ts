import { clientLogger } from './logger';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export interface ClientTimePayload {
  iso: string;
  date: string;
  time: string;
  weekday: string;
  timezone: string;
}

export function buildClientTime(): ClientTimePayload {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
  return {
    iso: now.toISOString(),
    date: `${y}-${m}-${d}`,
    time: `${hh}:${mm}`,
    weekday: WEEKDAYS[now.getDay()],
    timezone: tz,
  };
}

export interface AgentCard {
  type: 'bill' | 'note' | 'reminder' | 'todo' | 'task_card' | 'checkin' | 'stats' | 'export' | 'category' | 'learning' | 'confirm' | 'feedback';
  title: string;
  subtitle?: string;
  statusTag?: string;
  badgeColor?: 'emerald' | 'amber' | 'rose' | 'indigo' | 'slate';
  data: Record<string, unknown>;
}

export interface AgentActionReceipt {
  actionId: string;
  ordinal: number;
  tool: string;
  status: 'pending' | 'succeeded' | 'failed' | 'blocked' | 'awaiting_confirmation' | 'undone' | 'needs_input';
  sourceSpan?: string;
  entity?: { type: string; id: number; version?: number };
  retryable?: boolean;
  error?: string;
}

export interface ChatMessageItem {
  isWeekly?: boolean;
  id: number;
  sessionDate: string;
  role: 'user' | 'assistant';
  content: string;
  cards: AgentCard[];
  createdAt: string;
  failed?: boolean;
  retryPrompt?: string;
  requestId?: string;
  requestStatus?: 'processing' | 'incomplete' | 'needs_input' | 'partial' | 'succeeded' | 'failed';
  actions?: AgentActionReceipt[];
}

export interface ChatContextHint {
  selectedDate?: string;
  source?: string;
  prefillType?: string;
}

export class ApiConflictError extends Error {
  status = 409;
  latest?: Record<string, unknown>;
  constructor(message: string, latest?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiConflictError';
    this.latest = latest;
  }
}

export interface DueReminder {
  id: number;
  target_date: string;
  remind_at: string | null;
  content: string;
  reminder_status: string;
}

export interface CategoryMeta {
  flow_type: 'expense' | 'income';
  major_name: string;
  minor_name: string;
}

export interface TimeQuery {
  period: string;
  start?: string;
  end?: string;
}

export interface ApiClientOptions {
  onUnauthorized?: () => void;
  onTokenRenewed?: (newToken: string) => void;
}

export type PreferencesView = {
  style: string;
  focus: string;
  weekly: boolean;
  chatPrompt?: string;
  reportPrompt?: string;
  report: { start: string; end: string; text: string } | null;
};

export class ApiClient {
  getPersonal() {
    return this.request<PreferencesView>('/api/personal', { noRetry: true });
  }

  savePersonal(value: PreferencesView | null) {
    return value ? this.request('/api/personal', { method: 'PATCH',
      body: JSON.stringify({ style: value.style, focus: value.focus, weekly: value.weekly, chatPrompt: value.chatPrompt, reportPrompt: value.reportPrompt }) })
      : this.request('/api/personal', { method: 'DELETE' });
  }

  constructor(
    public apiBase: string,
    public token: string,
    private options: ApiClientOptions = {},
  ) {}

  buildUrl(path: string): string {
    const cleanBase = this.apiBase.replace(/\/+$/, '');
    return `${cleanBase}${path}`;
  }

  private async request<T>(
    path: string,
    init?: RequestInit & { timeoutMs?: number; skipAuthIntercept?: boolean; noRetry?: boolean },
  ): Promise<T> {
    const method = (init?.method || 'GET').toUpperCase();
    const retryCheckin = method === 'POST' && /^\/api\/task-cards\/\d+\/checkins$/.test(path)
      && typeof init?.body === 'string' && !!JSON.parse(init.body).actionId;
    const canRetryGet = method === 'GET' && !init?.noRetry && !path.startsWith('/api/logs');
    const maxAttempts = canRetryGet || retryCheckin ? 2 : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(init?.headers as Record<string, string> | undefined),
      };
      if (this.token) {
        headers.Authorization = `Bearer ${this.token}`;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), init?.timeoutMs || (canRetryGet ? 18_000 : 28_000));

      let resp: Response;
      try {
        resp = await fetch(this.buildUrl(path), {
          ...init,
          headers,
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        const isLast = attempt >= maxAttempts;
        if (!isLast) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        if (err instanceof DOMException && err.name === 'AbortError') {
          if (!path.startsWith('/api/logs')) {
            clientLogger.error('api_timeout', new Error(`Timeout: ${path}`), { path, method, attempts: attempt });
          }
          throw new Error('网络响应超时，请稍后重试');
        }
        if (!path.startsWith('/api/logs')) {
          clientLogger.error('api_network_error', err, { path, method, attempts: attempt });
        }
        throw new Error('无法连接服务器，请检查网络或服务地址');
      } finally {
        clearTimeout(timer);
      }

      // 上游 502/503/504 临时波动时，只读 GET 自动轻重试一次
      if ((canRetryGet || retryCheckin) && attempt < maxAttempts && (resp.status === 502 || resp.status === 503 || resp.status === 504)) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }

      // 滑动无感续期：服务端下发新 Token 时自动持久化更新
      const renewed = resp.headers.get('X-Renewed-Token');
      if (renewed && this.options.onTokenRenewed) {
        this.token = renewed;
        this.options.onTokenRenewed(renewed);
      }

      // 全局 401 拦截：彻底消灭登录过期后假死空白页！
      if (resp.status === 401 && !init?.skipAuthIntercept && path !== '/api/auth/login') {
        this.options.onUnauthorized?.();
        throw new Error('登录已过期，请重新登录');
      }

      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; message?: string; latest?: Record<string, unknown> } & T;
      if (resp.status === 409) {
        throw new ApiConflictError(data.message || '数据刚被更新，请核对最新内容', data.latest);
      }
      if (!resp.ok || data.ok === false) {
        if (resp.status >= 500 && !path.startsWith('/api/logs')) {
          clientLogger.error('api_server_error', new Error(data.message || `HTTP ${resp.status}`), {
            path,
            method,
            status: resp.status,
            requestId: resp.headers.get('X-Request-Id') || '',
          });
        }
        throw new Error(data.message || `请求失败 (${resp.status})`);
      }
      return data;
    }

    throw new Error('网络响应超时，请稍后重试');
  }

  async checkHealth(): Promise<{ ok: boolean; version?: string; model?: string; features?: string[] }> {
    return this.request('/api/health', { timeoutMs: 8000, skipAuthIntercept: true });
  }

  async login(username: string, password: string): Promise<{ token: string; username: string }> {
    return this.request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
      skipAuthIntercept: true,
    });
  }

  async verifySession(): Promise<{ ok: boolean; username: string }> {
    return this.request('/api/auth/me', { timeoutMs: 8000 });
  }

  async getBaseline(): Promise<{ baseline: { todayExpense: number; weekExpense: number; monthExpense: number } }> {
    const ct = buildClientTime();
    return this.request(`/api/baseline?date=${encodeURIComponent(ct.date)}`);
  }

  getPreview(id: number) {
    return this.request<{preview: string | null; previews?: string[]; ttl: number}>('/api/chat/preview/' + id, { cache: 'no-store', noRetry: true });
  }

  async sendChat(message: string, options?: { requestId?: string; context?: ChatContextHint; image?: { data: string; preview: string }[] }): Promise<{
    requestId?: string;
    status?: 'processing' | 'incomplete' | 'needs_input' | 'partial' | 'succeeded' | 'failed';
    actions?: AgentActionReceipt[];
    reply: string;
    cards: AgentCard[];
    toolCalls: string[];
    modelUsed: string;
    compressed: boolean;
    messageId: number;
    userMessageId?: number;
    baseline?: { todayExpense: number; weekExpense: number; monthExpense: number };
  }> {
    return this.request('/api/chat', {
      method: 'POST',
      body: JSON.stringify({
        message,
        clientTime: buildClientTime(),
        image: options?.image,
        requestId: options?.requestId,
        selectedDate: options?.context?.selectedDate,
        source: options?.context?.source,
        prefillType: options?.context?.prefillType,
      }),
      timeoutMs: 36_000,
    });
  }

  async sendChatStream(
    message: string,
    options: { requestId?: string; context?: ChatContextHint; image?: { data: string; preview: string }[] } | undefined,
    handlers: {
      onStatus?: (phase: string, label: string) => void;
      onCards?: (cards: AgentCard[]) => void;
      onDelta?: (chunk: string) => void;
      onReset?: () => void;
    } = {},
  ): Promise<{
    requestId?: string;
    status?: 'processing' | 'incomplete' | 'needs_input' | 'partial' | 'succeeded' | 'failed';
    actions?: AgentActionReceipt[];
    reply: string;
    cards: AgentCard[];
    toolCalls: string[];
    modelUsed: string;
    compressed: boolean;
    messageId: number;
    userMessageId?: number;
    baseline?: { todayExpense: number; weekExpense: number; monthExpense: number };
  }> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    let resp: Response;
    try {
      resp = await fetch(this.buildUrl('/api/chat/stream'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message,
          clientTime: buildClientTime(),
          image: options?.image,
          requestId: options?.requestId,
          selectedDate: options?.context?.selectedDate,
          source: options?.context?.source,
          prefillType: options?.context?.prefillType,
        }),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof DOMException && err.name === 'AbortError') {
        clientLogger.error('api_timeout', new Error('Timeout: /api/chat/stream'), { path: '/api/chat/stream' });
        throw new Error('网络响应超时，请稍后重试');
      }
      return this.sendChat(message, options);
    }

    const renewed = resp.headers.get('X-Renewed-Token');
    if (renewed && this.options.onTokenRenewed) {
      this.token = renewed;
      this.options.onTokenRenewed(renewed);
    }

    if (resp.status === 401) {
      clearTimeout(timer);
      this.options.onUnauthorized?.();
      throw new Error('登录已过期，请重新登录');
    }

    const ct = (resp.headers.get('Content-Type') || '').toLowerCase();
    // 兼容旧后端未部署流式路由或古早 WebView 无 ReadableStream：无感回退到非流式接口
    if (resp.status === 404 || resp.status === 405 || !resp.body || (resp.ok && !ct.includes('text/event-stream'))) {
      clearTimeout(timer);
      return this.sendChat(message, options);
    }

    if (!resp.ok) {
      clearTimeout(timer);
      const data = (await resp.json().catch(() => ({}))) as { message?: string };
      throw new Error(data.message || `请求失败 (${resp.status})`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalPayload: Awaited<ReturnType<ApiClient['sendChat']>> | null = null;
    let streamError: Error | null = null;

    const handleEvent = (raw: string) => {
      if (!raw || raw === '[DONE]') return;
      let ev: {
        type?: string;
        phase?: string;
        label?: string;
        cards?: AgentCard[];
        text?: string;
        message?: string;
        status?: number;
        data?: Awaited<ReturnType<ApiClient['sendChat']>>;
      };
      try {
        ev = JSON.parse(raw);
      } catch {
        return;
      }
      if (ev.type === 'status') {
        handlers.onStatus?.(ev.phase || 'thinking', ev.label || '正在处理…');
      } else if (ev.type === 'cards' && Array.isArray(ev.cards)) {
        handlers.onCards?.(ev.cards);
      } else if (ev.type === 'delta' && ev.text) {
        handlers.onDelta?.(ev.text);
      } else if (ev.type === 'reset') {
        handlers.onReset?.();
      } else if (ev.type === 'done' && ev.data) {
        finalPayload = ev.data;
      } else if (ev.type === 'error') {
        if (ev.status === 409) {
          streamError = new ApiConflictError(ev.message || '请求冲突');
        } else {
          streamError = new Error(ev.message || 'AI 响应异常，请重试');
        }
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (line.startsWith('data:')) {
            handleEvent(line.slice(5).trim());
          }
        }
      }
      const tail = buffer.trim();
      if (tail.startsWith('data:')) {
        handleEvent(tail.slice(5).trim());
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('网络响应超时，请稍后重试');
      }
      throw err;
    } finally {
      clearTimeout(timer);
      reader.releaseLock();
    }

    if (streamError) throw streamError;
    if (!finalPayload) throw new Error('连接提前中断，请重试');
    return finalPayload;
  }

  async getRequestStatus(requestId: string) {
    return this.request<{
      requestId: string;
      status: string;
      actions: AgentActionReceipt[];
      result?: {
        requestId?: string;
        status?: 'processing' | 'incomplete' | 'needs_input' | 'partial' | 'succeeded' | 'failed';
        actions?: AgentActionReceipt[];
        reply: string;
        cards: AgentCard[];
        baseline?: { todayExpense: number; weekExpense: number; monthExpense: number };
      };
    }>(`/api/requests/${encodeURIComponent(requestId)}`);
  }

  async previewRollback(messageId: number) {
    return this.request<{
      targetMessageId: number;
      targetContent: string;
      roundCount: number;
      messageCount: number;
      actionCount: number;
      summary: {
        billsCreated: number;
        billsModified: number;
        billsDeleted: number;
        todosCreated: number;
        todosModified: number;
        todosDeleted: number;
        notesCreated: number;
        notesModified: number;
        notesDeleted: number;
        tasksCreated: number;
        tasksModified: number;
        tasksDeleted: number;
        checkinsCreated: number;
        checkinsUndone: number;
        feedbacksCreated: number;
        warnings: string[];
      };
    }>('/api/chat/rollback/preview', {
      method: 'POST',
      body: JSON.stringify({ messageId }),
    });
  }

  async executeRollback(messageId: number) {
    const ct = buildClientTime();
    return this.request<{
      targetMessageId: number;
      revertedRounds: number;
      revertedMessages: number;
      revertedActions: number;
      restoredText: string;
      remindersToCancel: number[];
      warnings: string[];
    }>('/api/chat/rollback', {
      method: 'POST',
      body: JSON.stringify({ messageId, today: ct.date }),
    });
  }

  async retryRequest(requestId: string, actionIds?: string[]) {
    return this.request<{
      requestId?: string;
      status?: 'processing' | 'incomplete' | 'needs_input' | 'partial' | 'succeeded' | 'failed';
      actions?: AgentActionReceipt[];
      reply: string;
      cards: AgentCard[];
      baseline?: { todayExpense: number; weekExpense: number; monthExpense: number };
    }>(`/api/requests/${encodeURIComponent(requestId)}/retry`, {
      method: 'POST',
      body: JSON.stringify({ actionIds, clientTime: buildClientTime() }),
    });
  }

  async queryAnalytics(payload: {
    domain: 'bill' | 'task' | 'todo' | 'note' | 'overview';
    period: string;
    asOf?: string;
    startDate?: string;
    endDate?: string;
    flowType?: 'expense' | 'income' | 'all';
    majorCategory?: string | null;
    minorCategory?: string | null;
  }) {
    const ct = buildClientTime();
    return this.request<{
      status: 'ready' | 'pending';
      snapshotId?: string;
      sourceRevision?: number;
      current?: Record<string, unknown>;
      comparisons?: {
        previous?: { amountFen?: number; deltaFen?: number; changeBp?: number | null; reason?: string; start?: string; end?: string };
        yearAgo?: { amountFen?: number; deltaFen?: number; changeBp?: number | null; reason?: string; start?: string; end?: string };
      };
    }>('/api/analytics/query', {
      method: 'POST',
      body: JSON.stringify({ asOf: ct.date, ...payload }),
    });
  }

  async getChatHistory(beforeId?: number, limit = 30): Promise<{
    messages: ChatMessageItem[];
    hasMore: boolean;
    baseline: { todayExpense: number; weekExpense: number; monthExpense: number };
  }> {
    const ct = buildClientTime();
    const qs = new URLSearchParams({ limit: String(limit), date: ct.date });
    if (beforeId && beforeId > 0) qs.set('beforeId', String(beforeId));
    return this.request(`/api/chat/history?${qs.toString()}`);
  }

  async getDueReminders(): Promise<{ reminders: DueReminder[]; upcomingReminders: DueReminder[] }> {
    const ct = buildClientTime();
    return this.request(`/api/reminders/due?date=${encodeURIComponent(ct.date)}&time=${encodeURIComponent(ct.time)}`);
  }

  async handleReminderAction(id: number, action: 'done' | 'convert_to_todo' | 'snooze_tomorrow' | 'snooze_1h') {
    const ct = buildClientTime();
    return this.request<{ message: string }>(`/api/reminders/${id}/action`, {
      method: 'POST',
      body: JSON.stringify({ action, today: ct.date, time: ct.time }),
    });
  }

  async getCategoryOptions(): Promise<{ categories: CategoryMeta[] }> {
    return this.request('/api/meta/categories');
  }

  // ============ 人工轻改、手勾、任务打卡与软删撤销 ============
  async updateBill(
    id: number,
    payload: {
      flowType?: 'expense' | 'income';
      majorCategory?: string;
      minorCategory?: string;
      amount?: number;
      billDate?: string;
      note?: string;
      tags?: string;
      expectedVersion?: number;
      actionId?: string;
    },
  ) {
    return this.request<{
      bill: {
        id: number;
        version?: number;
        flow_type: 'expense' | 'income';
        major_category: string;
        minor_category: string;
        amount: number | null;
        status: string;
        bill_date: string;
        note: string;
        tags?: string;
      };
    }>(`/api/bills/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
  }

  async deleteBill(id: number) {
    return this.request(`/api/bills/${id}`, { method: 'DELETE' });
  }

  async toggleTodo(id: number) {
    return this.request<{ id: number; status: 'pending' | 'completed' }>(`/api/todos/${id}/toggle`, { method: 'PATCH' });
  }

  async postponeOverdueTodos(todoId?: number) {
    const ct = buildClientTime();
    return this.request<{ postponedCount: number }>('/api/todos/postpone-overdue', {
      method: 'POST',
      body: JSON.stringify({ today: ct.date, todoId }),
    });
  }

  async updateTodo(
    id: number,
    payload: {
      title?: string;
      todoDate?: string;
      remindTime?: string | null;
      reminderStatus?: 'none' | 'pending' | 'done';
      tags?: string;
    },
  ) {
    return this.request<{ ok: boolean; id: number; tags?: string; remindAt?: string | null; reminderStatus?: 'none' | 'pending' | 'done' }>(
      `/api/todos/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    );
  }

  async deleteTodo(id: number) {
    return this.request(`/api/todos/${id}`, { method: 'DELETE' });
  }

  async updateNote(
    id: number,
    payload: {
      content?: string;
      targetDate?: string;
      noteType?: 'note' | 'reminder';
      remindTime?: string;
      reminderStatus?: 'none' | 'pending' | 'done';
      tags?: string;
    },
  ) {
    return this.request<{ ok: boolean; id: number; tags?: string }>(`/api/notes/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
  }

  async deleteNote(id: number) {
    return this.request(`/api/notes/${id}`, { method: 'DELETE' });
  }

  async checkinTaskCard(id: number, date?: string, note?: string, actionId?: string, expectedDone?: number, extra = false) {
    const ct = buildClientTime();
    return this.request<{ checkinId: number; done: number; target: number; achieved: boolean; replayed?: boolean }>(
      `/api/task-cards/${id}/checkins`,
      { method: 'POST', body: JSON.stringify({ date: date || ct.date, note: note || '', actionId, expectedDone, extra }) },
    );
  }

  async deleteTaskCheckin(taskCardId: number, checkinId: number) {
    return this.request(`/api/task-cards/${taskCardId}/checkins/${checkinId}`, { method: 'DELETE' });
  }

  async updateTaskCard(
    id: number,
    payload: {
      name?: string;
      description?: string;
      cycleType?: 'daily' | 'weekly' | 'monthly';
      targetCount?: number;
      status?: 'active' | 'archived';
      startDate?: string | null;
      endDate?: string | null;
      tags?: string;
    },
  ) {
    return this.request<{ ok: boolean; id: number; startDate?: string | null; endDate?: string | null; tags?: string }>(`/api/task-cards/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
  }

  async deleteTaskCard(id: number) {
    return this.request(`/api/task-cards/${id}`, { method: 'DELETE' });
  }

  async restoreDeleted(entity: 'bill' | 'todo' | 'note' | 'task', id: number) {
    return this.request(`/api/restore/${entity}/${id}`, { method: 'POST' });
  }

  // ============ 日程与四板块看板视图 ============
  async getScheduleView(selectedDate?: string, range: 'day' | 'week' | 'month' = 'day', cycleDate = selectedDate) {
    const ct = buildClientTime();
    const d = selectedDate || ct.date;
    return this.request<{
      today: string;
      selectedDate: string;
      cycleDate: string;
      range?: 'day' | 'week' | 'month';
      rangeStart?: string;
      rangeEnd?: string;
      todos: Array<{
        id: number;
        title: string;
        todo_date: string;
        status: 'pending' | 'completed';
        remind_at?: string | null;
        reminder_status?: 'none' | 'pending' | 'done';
        tags?: string;
        completed_at: string | null;
      }>;
      overdueTodos: Array<{
        id: number;
        title: string;
        todo_date: string;
        status: 'pending' | 'completed';
        remind_at?: string | null;
        reminder_status?: 'none' | 'pending' | 'done';
        tags?: string;
      }>;
      taskCards: Array<{
        id: number;
        name: string;
        description: string;
        cycleType: 'daily' | 'weekly' | 'monthly';
        targetCount: number;
        status: 'active' | 'archived';
        startDate?: string | null;
        endDate?: string | null;
        finalRate?: number | null;
        resultLabel?: '优秀' | '完成' | '失败' | null;
        tags?: string;
        currentCycleDone: number;
        currentCycleAchieved: boolean;
        completionRate: number;
        totalCheckins: number;
        recentDates: string[];
      }>;
      notes: Array<{
        id: number;
        note_type: 'note' | 'reminder';
        target_date: string;
        remind_at: string | null;
        content: string;
        tags?: string;
        reminder_status: 'none' | 'pending' | 'done';
      }>;
      upcomingReminders?: Array<{
        id: number;
        title: string;
        todo_date: string;
        status: 'pending' | 'completed';
        remind_at: string | null;
        reminder_status: 'none' | 'pending' | 'done';
        tags?: string;
      }>;
    }>(`/api/views/schedule?today=${encodeURIComponent(ct.date)}&date=${encodeURIComponent(d)}&range=${range}&cycleDate=${encodeURIComponent(cycleDate || d)}`);
  }

  async getTaskCardDetail(id: number, date = buildClientTime().date) {
    return this.request<{
      cycleDate: string;
      card: {
        id: number;
        name: string;
        description: string;
        cycle_type: 'daily' | 'weekly' | 'monthly';
        target_count: number;
        status: 'active' | 'archived';
        start_date?: string | null;
        end_date?: string | null;
        final_rate?: number | null;
        result_label?: string | null;
        tags?: string;
      };
      stat: {
        cycleType: 'daily' | 'weekly' | 'monthly';
        currentCycleDone: number;
        targetCount: number;
        completionRate: number;
        totalCheckins: number;
        finalRate?: number | null;
        resultLabel?: '优秀' | '完成' | '失败' | null;
      } | null;
      checkins: Array<{ id: number; suspected?: number; checkin_date: string; note: string; created_at: string }>;
    }>(`/api/views/task-cards/${id}?today=${encodeURIComponent(date)}`);
  }

  private buildTimeParams(tq: TimeQuery): URLSearchParams {
    const ct = buildClientTime();
    const qs = new URLSearchParams({ today: ct.date, period: tq.period });
    if (tq.start) qs.set('start', tq.start);
    if (tq.end) qs.set('end', tq.end);
    return qs;
  }

  async getBillStats(tq: TimeQuery, flowType: 'expense' | 'income') {
    const qs = this.buildTimeParams(tq);
    qs.set('flowType', flowType);
    return this.request<{
      periodLabel: string;
      start: string;
      end: string;
      flowType: 'expense' | 'income';
      totalAmount: number;
      otherFlowTotal: number;
      totalCount: number;
      pendingAmountCount: number;
      pendingItems: Array<{
        id: number;
        flow_type: 'expense' | 'income';
        major_category: string;
        minor_category: string;
        amount: number | null;
        status: string;
        bill_date: string;
        note: string;
        tags?: string;
      }>;
      dailyAverage: number;
      majors: Array<{
        majorCategory: string;
        amount: number;
        count: number;
        ratio: number;
        minors: Array<{
          minorCategory: string;
          amount: number;
          count: number;
          ratioOfMajor: number;
          ratioOfTotal: number;
        }>;
      }>;
      items: Array<{
        id: number;
        flow_type: 'expense' | 'income';
        major_category: string;
        minor_category: string;
        amount: number | null;
        status: string;
        bill_date: string;
        note: string;
        tags?: string;
      }>;
    }>(`/api/views/stats/bills?${qs.toString()}`);
  }

  async getTaskStats(tq: TimeQuery) {
    const qs = this.buildTimeParams(tq);
    return this.request<{
      periodLabel: string;
      start: string;
      end: string;
      activeCount: number;
      totalPeriodCheckins: number;
      overallCompletionRate: number;
      cards: Array<{
        id: number;
        name: string;
        description: string;
        cycleType: 'daily' | 'weekly' | 'monthly';
        targetCount: number;
        status: 'active' | 'archived';
        startDate?: string | null;
        endDate?: string | null;
        finalRate?: number | null;
        resultLabel?: '优秀' | '完成' | '失败' | null;
        tags?: string;
        periodCheckins: number;
        periodTarget: number;
        completionRate: number;
        currentCycleDone: number;
      }>;
    }>(`/api/views/stats/tasks?${qs.toString()}`);
  }

  async getTodoStats(tq: TimeQuery) {
    const qs = this.buildTimeParams(tq);
    return this.request<{
      periodLabel: string;
      start: string;
      end: string;
      totalCount: number;
      completedCount: number;
      pendingCount: number;
      completionRate: number;
      dailyBreakdown: Array<{
        date: string;
        total: number;
        completed: number;
        pending: number;
        completionRate: number;
        allDone: boolean;
        items: Array<{
          id: number;
          title: string;
          todo_date: string;
          status: 'pending' | 'completed';
          remind_at?: string | null;
          reminder_status?: 'none' | 'pending' | 'done';
          tags?: string;
        }>;
      }>;
    }>(`/api/views/stats/todos?${qs.toString()}`);
  }

  async getNoteStats(tq: TimeQuery) {
    const qs = this.buildTimeParams(tq);
    return this.request<{
      periodLabel: string;
      start: string;
      end: string;
      totalCount: number;
      pureNoteCount: number;
      charCount?: number;
      reminderCount: number;
      reminderDoneCount: number;
      reminderPendingCount: number;
      reminderDoneRate: number;
      dailyBreakdown: Array<{
        date: string;
        total: number;
        noteCount: number;
        reminderCount: number;
        items: Array<{
          id: number;
          note_type: 'note' | 'reminder';
          target_date: string;
          remind_at: string | null;
          content: string;
          tags?: string;
          reminder_status: 'none' | 'pending' | 'done';
        }>;
      }>;
    }>(`/api/views/stats/notes?${qs.toString()}`);
  }

  /** 导出地址：不再把长期 Token 拼在 URL Query 里，统一走 Authorization Bearer Header！ */
  getDirectExportUrl(domain: string, tq: TimeQuery): string {
    const qs = this.buildTimeParams(tq);
    qs.set('domain', domain);
    return this.buildUrl(`/api/reports/export?${qs.toString()}`);
  }

  getExportDownloadUrl(exportId: string): string {
    return this.buildUrl(`/api/exports/${encodeURIComponent(exportId)}/download`);
  }
}
