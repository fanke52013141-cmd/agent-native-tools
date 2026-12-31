import { AnalyticsDomain, buildScopeKey, METRIC_VERSION, resolveAnalyticsWindow } from './calendar';

export interface AnalyticsQueryInput {
  domain: AnalyticsDomain;
  period: string;
  asOf: string;
  startDate?: string;
  endDate?: string;
  flowType?: 'expense' | 'income' | 'all';
  majorCategory?: string | null;
  minorCategory?: string | null;
  taskId?: number | null;
  compareMode?: string;
  minRevision?: number;
  snapshotId?: string;
}

export interface AnalyticsQueryResult {
  httpStatus: 200 | 202 | 400 | 404;
  body: Record<string, unknown>;
}

/**
 * 严格只读快照查询器（A6 / W01）：
 * - 仅读取 bi_manifest 与 bi_snapshot（按键查找，零聚合计算）
 * - 不引用任何业务事实表或日汇总表
 * - 缺失快照时仅排队异步作业并返回 202 pending
 */
export async function readAnalyticsSnapshot(db: D1Database, input: AnalyticsQueryInput): Promise<AnalyticsQueryResult> {
  if (input.snapshotId) {
    const snap = await db
      .prepare(
        `SELECT snapshot_id, scope_key, metric_version, generation, domain, period_type, start_date, end_date, as_of, source_revision, current_json, comparisons_json, breakdown_json, quality_json, generated_at
         FROM bi_snapshot WHERE snapshot_id = ? LIMIT 1`,
      )
      .bind(input.snapshotId)
      .first<{
        snapshot_id: string;
        scope_key: string;
        metric_version: string;
        generation: number;
        domain: string;
        period_type: string;
        start_date: string;
        end_date: string;
        as_of: string;
        source_revision: number;
        current_json: string;
        comparisons_json: string;
        breakdown_json: string;
        quality_json: string;
        generated_at: string;
      }>();

    if (snap && input.minRevision !== undefined && snap.source_revision < input.minRevision) {
      return { httpStatus: 400, body: { ok: false, status: 'stale_snapshot', message: '指定历史快照早于所需版本' } };
    }
    if (!snap) {
      return { httpStatus: 404, body: { ok: false, status: 'not_found', message: '指定快照不存在' } };
    }
    return {
      httpStatus: 200,
      body: {
        ok: true,
        status: 'ready',
        snapshotId: snap.snapshot_id,
        scopeKey: snap.scope_key,
        sourceRevision: snap.source_revision,
        metricVersion: snap.metric_version,
        generatedAt: snap.generated_at,
        periodType: snap.period_type,
        current: JSON.parse(snap.current_json),
        comparisons: JSON.parse(snap.comparisons_json),
        breakdown: JSON.parse(snap.breakdown_json),
        quality: JSON.parse(snap.quality_json),
      },
    };
  }

  const allowedDomains = new Set(['bill', 'task', 'todo', 'note', 'overview']);
  if (!allowedDomains.has(input.domain)) {
    return { httpStatus: 400, body: { ok: false, status: 'invalid_request', message: '不支持的统计域' } };
  }
  if (!input.asOf || !/^\d{4}-\d{2}-\d{2}$/.test(input.asOf)) {
    return { httpStatus: 400, body: { ok: false, status: 'invalid_request', message: 'asOf 日期格式须为 YYYY-MM-DD' } };
  }

  const windowSpec = resolveAnalyticsWindow(input.period, input.asOf, input.startDate, input.endDate);
  if (!windowSpec) {
    return { httpStatus: 400, body: { ok: false, status: 'invalid_request', message: '周期或日期范围无效' } };
  }

  const flowType: 'expense' | 'income' | 'all' =
    input.domain === 'overview' ? 'all' : input.flowType === 'income' || input.flowType === 'all' ? input.flowType : 'expense';

  const scopeKey = buildScopeKey({
    domain: input.domain,
    periodType: windowSpec.periodType,
    start: windowSpec.current.start,
    end: windowSpec.current.end,
    asOf: input.asOf,
    flowType,
    majorCategory: input.majorCategory || null,
    minorCategory: input.minorCategory || null,
    taskId: input.taskId ?? null,
    compareMode: input.compareMode || 'default',
  });

  const manifest = await db
    .prepare(
      `SELECT snapshot_id, generation, source_revision, status FROM bi_manifest WHERE scope_key = ? AND metric_version = ? LIMIT 1`,
    )
    .bind(scopeKey, METRIC_VERSION)
    .first<{ snapshot_id: string; generation: number; source_revision: number; status: string }>();

  // A pinned snapshot is historical. Live queries must never return an older domain revision.
  const latest = db.prepare(input.domain === 'overview'
    ? 'SELECT MAX(revision) AS rev FROM change_log'
    : 'SELECT MAX(revision) AS rev FROM change_log WHERE domain = ?');
  const revision = await (input.domain === 'overview' ? latest : latest.bind(input.domain)).first<{ rev: number }>();
  if (input.minRevision !== undefined && (!Number.isSafeInteger(input.minRevision) || input.minRevision < 0)) {
    return { httpStatus: 400, body: { ok: false, status: 'invalid_request', message: '版本号无效' } };
  }
  const needRefresh =
    !manifest ||
    manifest.status !== 'ready' ||
    manifest.source_revision < Math.max(Number(revision?.rev || 0), input.minRevision || 0);

  if (needRefresh) {
    const existingJob = await db
      .prepare(`SELECT job_id, status FROM bi_job WHERE scope_key = ? AND status = 'pending' LIMIT 1`)
      .bind(scopeKey)
      .first<{ job_id: string; status: string }>();

    let jobId = existingJob?.job_id;
    if (!jobId) {
      jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      await db
        .prepare(
          `INSERT INTO bi_job (job_id, scope_key, mode, as_of, params_json, status) VALUES (?, ?, 'scope', ?, ?, 'pending')`,
        )
        .bind(jobId, scopeKey, input.asOf, JSON.stringify({ ...input, flowType }))
        .run();
    }

    return {
      httpStatus: 202,
      body: {
        ok: true,
        status: 'pending',
        jobId,
        scopeKey,
        message: '指标正在后台计算中，请稍后刷新查看',
      },
    };
  }

  const snap = await db
    .prepare(
      `SELECT snapshot_id, scope_key, metric_version, generation, domain, period_type, start_date, end_date, as_of, source_revision, current_json, comparisons_json, breakdown_json, quality_json, generated_at
       FROM bi_snapshot WHERE snapshot_id = ? LIMIT 1`,
    )
    .bind(manifest.snapshot_id)
    .first<{
      snapshot_id: string;
      scope_key: string;
      metric_version: string;
      generation: number;
      domain: string;
      period_type: string;
      start_date: string;
      end_date: string;
      as_of: string;
      source_revision: number;
      current_json: string;
      comparisons_json: string;
      breakdown_json: string;
      quality_json: string;
      generated_at: string;
    }>();

  if (!snap) {
    return {
      httpStatus: 202,
      body: { ok: true, status: 'pending', scopeKey, message: '快照正在切换，请稍后重试' },
    };
  }

  return {
    httpStatus: 200,
    body: {
      ok: true,
      status: 'ready',
      snapshotId: snap.snapshot_id,
      scopeKey: snap.scope_key,
      sourceRevision: snap.source_revision,
      metricVersion: snap.metric_version,
      generatedAt: snap.generated_at,
      periodType: snap.period_type,
      label: windowSpec.label,
      current: JSON.parse(snap.current_json),
      comparisons: JSON.parse(snap.comparisons_json),
      breakdown: JSON.parse(snap.breakdown_json),
      quality: JSON.parse(snap.quality_json),
    },
  };
}
