import { parseAmountInput } from '../utils/money';
import { distillBillNote } from '../utils/note';
import { normalizeTags, parseTags } from '../utils/tags';
import { getNextCycleStart, getShanghaiDateTime, getTaskCycleKey, toShanghaiDateStr } from '../utils/time';

export interface ActionEnvelope<T = Record<string, unknown>> {
  ok: boolean;
  replayed?: boolean;
  conflict?: boolean;
  status?: number;
  errorCode?: string;
  message?: string;
  latest?: Record<string, unknown>;
  entityType?: 'bill' | 'todo' | 'note' | 'task' | 'checkin';
  entityId?: number;
  beforeVersion?: number;
  afterVersion?: number;
  data?: T;
}

export async function findActionResult<T = Record<string, unknown>>(
  db: D1Database,
  actionId?: string,
): Promise<ActionEnvelope<T> | null> {
  if (!actionId) return null;
  const row = await db
    .prepare(`SELECT status, entity_type, entity_id, before_version, after_version, result_json FROM agent_actions WHERE action_id = ?`)
    .bind(actionId)
    .first<{
      status: string;
      entity_type: string | null;
      entity_id: number | null;
      before_version: number | null;
      after_version: number | null;
      result_json: string | null;
    }>();
  if (!row || row.status !== 'succeeded' || !row.result_json) return null;
  try {
    const parsed = JSON.parse(row.result_json) as T;
    return {
      ok: true,
      replayed: true,
      entityType: (row.entity_type || undefined) as ActionEnvelope['entityType'],
      entityId: row.entity_id ?? undefined,
      beforeVersion: row.before_version ?? undefined,
      afterVersion: row.after_version ?? undefined,
      data: parsed,
    };
  } catch {
    return null;
  }
}

export function buildChangeLogStmt(
  db: D1Database,
  params: {
    actionId?: string;
    domain: 'bill' | 'todo' | 'note' | 'task';
    entityType: string;
    entityId: number | null;
    op: string;
    affectedDates: string[];
    affectedDims?: Record<string, unknown>;
  },
) {
  return db
    .prepare(
      `INSERT INTO change_log (action_id, domain, entity_type, entity_id, op, affected_dates_json, affected_dims_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      params.actionId || null,
      params.domain,
      params.entityType,
      params.entityId,
      params.op,
      JSON.stringify(Array.from(new Set(params.affectedDates.filter(Boolean)))),
      JSON.stringify(params.affectedDims || {}),
    );
}

/** 严格白名单分类解析：返回 category_id 与分类状态，绝不默认胡乱取大类下第一个小类 */
export async function resolveCategoryStrict(
  db: D1Database,
  flowType: 'expense' | 'income',
  majorInput: string,
  minorInput?: string,
): Promise<{
  id: number | null;
  major: string;
  minor: string;
  classificationStatus: 'classified' | 'unclassified';
}> {
  const res = await db
    .prepare(`SELECT id, major_name, minor_name FROM categories WHERE is_active = 1 AND flow_type = ? ORDER BY sort_order ASC, id ASC`)
    .bind(flowType)
    .all<{ id: number; major_name: string; minor_name: string }>();
  const rows = res.results || [];
  const majorTrim = (majorInput || '').trim();
  const minorTrim = (minorInput || '').trim();

  // 1. 精确大类 + 小类
  const exact = rows.find((r) => r.major_name === majorTrim && r.minor_name === minorTrim);
  if (exact) return { id: exact.id, major: exact.major_name, minor: exact.minor_name, classificationStatus: 'classified' };

  // 2. 精确或模糊大类
  let matchedMajorName = rows.find((r) => r.major_name === majorTrim)?.major_name;
  if (!matchedMajorName && majorTrim) {
    matchedMajorName = rows.find((r) => r.major_name.includes(majorTrim) || majorTrim.includes(r.major_name))?.major_name;
  }
  if (matchedMajorName) {
    const majorRows = rows.filter((r) => r.major_name === matchedMajorName);
    if (minorTrim) {
      const exactMin = majorRows.find((r) => r.minor_name === minorTrim);
      if (exactMin) return { id: exactMin.id, major: matchedMajorName, minor: exactMin.minor_name, classificationStatus: 'classified' };
      const fuzzyMin = majorRows.find((r) => r.minor_name.includes(minorTrim) || minorTrim.includes(r.minor_name));
      if (fuzzyMin) return { id: fuzzyMin.id, major: matchedMajorName, minor: fuzzyMin.minor_name, classificationStatus: 'classified' };
    }
    const defaultMin = majorRows.find((r) => r.minor_name.includes('其他') || r.minor_name.includes('未细分'));
    if (defaultMin) {
      return { id: defaultMin.id, major: matchedMajorName, minor: defaultMin.minor_name, classificationStatus: 'classified' };
    }
    // 无通用兜底项时绝不默认塞到第一个无关小类，标为 unclassified！
    return { id: null, major: matchedMajorName, minor: '未细分', classificationStatus: 'unclassified' };
  }

  // 3. 反向通过小类定位大类
  if (majorTrim || minorTrim) {
    const needle = majorTrim || minorTrim;
    const byMinor =
      rows.find((r) => r.minor_name === needle) ||
      rows.find((r) => r.minor_name.includes(needle) || needle.includes(r.minor_name));
    if (byMinor) return { id: byMinor.id, major: byMinor.major_name, minor: byMinor.minor_name, classificationStatus: 'classified' };
  }

  // 4. 最终兜底
  const fallbackMajor = flowType === 'income' ? '其他收入' : '其他';
  const fallbackRow = rows.find((r) => r.major_name === fallbackMajor);
  if (fallbackRow) {
    return { id: fallbackRow.id, major: fallbackRow.major_name, minor: fallbackRow.minor_name, classificationStatus: 'classified' };
  }
  return { id: null, major: fallbackMajor, minor: '未细分', classificationStatus: 'unclassified' };
}

export interface BillRecordDTO {
  id: number;
  flow_type: 'expense' | 'income';
  major_category: string;
  minor_category: string;
  category_id: number | null;
  amount: number | null;
  amount_fen: number | null;
  status: 'confirmed' | 'pending_amount' | 'deleted';
  classification_status: 'classified' | 'unclassified';
  bill_date: string;
  note: string;
  note_source: 'auto' | 'user';
  tags: string;
  source_text: string;
  version: number;
}

export async function createBillRecord(
  db: D1Database,
  params: {
    actionId?: string;
    requestId?: string;
    flowType?: 'expense' | 'income';
    majorCategory: string;
    minorCategory?: string;
    amountRaw: unknown;
    billDate: string;
    note?: string;
    explicitNote?: boolean;
    tags?: unknown;
    rawInput: string;
    sourceText?: string;
  },
): Promise<ActionEnvelope<BillRecordDTO>> {
  const replay = await findActionResult<BillRecordDTO>(db, params.actionId);
  if (replay) return replay;

  const parsedAmt = parseAmountInput(params.amountRaw);
  if (parsedAmt.kind === 'invalid') {
    return { ok: false, status: 400, errorCode: 'invalid_amount', message: parsedAmt.reason };
  }

  const flowType: 'expense' | 'income' = params.flowType === 'income' ? 'income' : 'expense';
  const resolvedCat = await resolveCategoryStrict(db, flowType, params.majorCategory, params.minorCategory);
  const noteRes = distillBillNote({
    note: params.note,
    explicitNote: params.explicitNote,
    sourceText: params.sourceText,
    rawInput: params.rawInput,
    minorCategory: resolvedCat.minor,
  });

  const amountFen = parsedAmt.kind === 'ok' ? parsedAmt.fen : null;
  const amountYuan = parsedAmt.kind === 'ok' ? parsedAmt.yuan : null;
  const status: 'confirmed' | 'pending_amount' = parsedAmt.kind === 'ok' ? 'confirmed' : 'pending_amount';
  const tags = normalizeTags(params.tags, [resolvedCat.minor, resolvedCat.major]);
  const srcText = (params.sourceText || params.rawInput || '').trim().slice(0, 200);

  const ins = await db
    .prepare(
      `INSERT INTO bills (flow_type, major_category, minor_category, category_id, amount, amount_fen, status, classification_status, bill_date, note, note_source, tags, raw_input, source_text, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    )
    .bind(
      flowType,
      resolvedCat.major,
      resolvedCat.minor,
      resolvedCat.id,
      amountYuan,
      amountFen,
      status,
      resolvedCat.classificationStatus,
      params.billDate,
      noteRes.note,
      noteRes.noteSource,
      tags,
      params.rawInput.slice(0, 200),
      srcText,
    )
    .run();

  const id = Number(ins.meta.last_row_id);
  const dto: BillRecordDTO = {
    id,
    flow_type: flowType,
    major_category: resolvedCat.major,
    minor_category: resolvedCat.minor,
    category_id: resolvedCat.id,
    amount: amountYuan,
    amount_fen: amountFen,
    status,
    classification_status: resolvedCat.classificationStatus,
    bill_date: params.billDate,
    note: noteRes.note,
    note_source: noteRes.noteSource,
    tags,
    source_text: srcText,
    version: 1,
  };

  await db.batch([
    buildChangeLogStmt(db, {
      actionId: params.actionId,
      domain: 'bill',
      entityType: 'bill',
      entityId: id,
      op: 'create',
      affectedDates: [params.billDate],
      affectedDims: { flowType, major: resolvedCat.major, minor: resolvedCat.minor },
    }),
    ...(params.actionId
      ? [
          db
            .prepare(
              `INSERT OR REPLACE INTO agent_actions (action_id, request_id, ordinal, source_span, tool_name, args_json, status, entity_type, entity_id, before_version, after_version, result_json)
               VALUES (?, ?, 1, ?, 'add_bill', ?, 'succeeded', 'bill', ?, NULL, 1, ?)`,
            )
            .bind(params.actionId, params.requestId || null, srcText, JSON.stringify({ major: resolvedCat.major, minor: resolvedCat.minor }), id, JSON.stringify(dto)),
        ]
      : []),
  ]);

  return { ok: true, entityType: 'bill', entityId: id, afterVersion: 1, data: dto };
}

export async function updateBillRecord(
  db: D1Database,
  params: {
    id: number;
    actionId?: string;
    expectedVersion?: number;
    flowType?: 'expense' | 'income';
    majorCategory?: string;
    minorCategory?: string;
    amountRaw?: unknown;
    hasAmountField?: boolean;
    billDate?: string;
    note?: string;
    tags?: unknown;
  },
): Promise<ActionEnvelope<BillRecordDTO & { prev: BillRecordDTO; diffOld: string[]; diffNew: string[] }>> {
  const replay = await findActionResult<BillRecordDTO & { prev: BillRecordDTO; diffOld: string[]; diffNew: string[] }>(db, params.actionId);
  if (replay) return replay;

  if (params.hasAmountField) {
    const parsed = parseAmountInput(params.amountRaw);
    if (parsed.kind === 'invalid') {
      return { ok: false, status: 400, errorCode: 'invalid_amount', message: parsed.reason };
    }
  }

  const existing = await db
    .prepare(
      `SELECT id, flow_type, major_category, minor_category, category_id, amount, amount_fen, status, classification_status, bill_date, note, note_source, tags, raw_input, source_text, version, created_at
       FROM bills WHERE id = ? AND status != 'deleted'`,
    )
    .bind(params.id)
    .first<BillRecordDTO & { raw_input: string; created_at: string }>();

  if (!existing) {
    return { ok: false, status: 404, errorCode: 'bill_not_found', message: '账单不存在' };
  }

  if (params.expectedVersion !== undefined && params.expectedVersion !== existing.version) {
    return {
      ok: false,
      conflict: true,
      status: 409,
      errorCode: 'version_conflict',
      message: '这条账单刚被更新过，请核对最新内容后再保存',
      latest: { ...existing },
    };
  }

  const nextFlow: 'expense' | 'income' =
    params.flowType === 'income' || params.flowType === 'expense' ? params.flowType : existing.flow_type;
  const flowChanged = nextFlow !== existing.flow_type;

  let nextCatId = existing.category_id;
  let nextMajor = existing.major_category;
  let nextMinor = existing.minor_category;
  let nextClassStatus = existing.classification_status || 'classified';
  if (flowChanged || params.majorCategory !== undefined || params.minorCategory !== undefined) {
    const resolved = await resolveCategoryStrict(
      db,
      nextFlow,
      params.majorCategory ?? (flowChanged ? '' : existing.major_category),
      params.minorCategory ?? (flowChanged ? '' : existing.minor_category),
    );
    nextCatId = resolved.id;
    nextMajor = resolved.major;
    nextMinor = resolved.minor;
    nextClassStatus = resolved.classificationStatus;
  }

  let nextAmountFen = existing.amount_fen ?? (existing.amount !== null ? Math.round(existing.amount * 100) : null);
  let nextAmount = existing.amount;
  if (params.hasAmountField) {
    const parsed = parseAmountInput(params.amountRaw);
    if (parsed.kind === 'ok') {
      nextAmountFen = parsed.fen;
      nextAmount = parsed.yuan;
    }
  }
  const nextStatus: 'confirmed' | 'pending_amount' = nextAmountFen !== null ? 'confirmed' : 'pending_amount';
  const nextDate =
    params.billDate && /^\d{4}-\d{2}-\d{2}$/.test(params.billDate) ? params.billDate : existing.bill_date;
  const nextNote = params.note !== undefined ? String(params.note).trim() || existing.note : existing.note;
  const nextNoteSource = params.note !== undefined ? 'user' : existing.note_source || 'auto';
  const nextTags = params.tags !== undefined ? normalizeTags(params.tags) : existing.tags || '';
  const nextVersion = existing.version + 1;

  const upd = await db
    .prepare(
      `UPDATE bills
       SET flow_type = ?, major_category = ?, minor_category = ?, category_id = ?, amount = ?, amount_fen = ?, status = ?, classification_status = ?, bill_date = ?, note = ?, note_source = ?, tags = ?, version = ?, updated_at = datetime('now')
       WHERE id = ? AND version = ? AND status != 'deleted'`,
    )
    .bind(
      nextFlow,
      nextMajor,
      nextMinor,
      nextCatId,
      nextAmount,
      nextAmountFen,
      nextStatus,
      nextClassStatus,
      nextDate,
      nextNote,
      nextNoteSource,
      nextTags,
      nextVersion,
      params.id,
      existing.version,
    )
    .run();

  if (!upd.meta.changes) {
    const fresh = await db.prepare(`SELECT * FROM bills WHERE id = ?`).bind(params.id).first<Record<string, unknown>>();
    return {
      ok: false,
      conflict: true,
      status: 409,
      errorCode: 'version_conflict',
      message: '这条账单刚被其他人或页面更新过',
      latest: fresh || undefined,
    };
  }

  const diffOld: string[] = [];
  const diffNew: string[] = [];
  if (flowChanged) {
    diffOld.push(existing.flow_type === 'income' ? '收入' : '支出');
    diffNew.push(nextFlow === 'income' ? '收入' : '支出');
  }
  if (nextMajor !== existing.major_category || nextMinor !== existing.minor_category) {
    diffOld.push(`${existing.major_category}/${existing.minor_category}`);
    diffNew.push(`${nextMajor}/${nextMinor}`);
  }
  if (nextDate !== existing.bill_date) {
    diffOld.push(existing.bill_date);
    diffNew.push(nextDate);
  }
  if (nextNote !== existing.note) {
    diffOld.push(`备注:${existing.note}`);
    diffNew.push(`备注:${nextNote}`);
  }

  const dto: BillRecordDTO = {
    id: params.id,
    flow_type: nextFlow,
    major_category: nextMajor,
    minor_category: nextMinor,
    category_id: nextCatId,
    amount: nextAmount,
    amount_fen: nextAmountFen,
    status: nextStatus,
    classification_status: nextClassStatus,
    bill_date: nextDate,
    note: nextNote,
    note_source: nextNoteSource,
    tags: nextTags,
    source_text: existing.source_text || '',
    version: nextVersion,
  };

  await db.batch([
    buildChangeLogStmt(db, {
      actionId: params.actionId,
      domain: 'bill',
      entityType: 'bill',
      entityId: params.id,
      op: 'update',
      affectedDates: [existing.bill_date, nextDate],
      affectedDims: {
        oldFlow: existing.flow_type,
        oldMajor: existing.major_category,
        oldMinor: existing.minor_category,
        newFlow: nextFlow,
        newMajor: nextMajor,
        newMinor: nextMinor,
      },
    }),
    ...(params.actionId
      ? [
          db
            .prepare(
              `INSERT OR REPLACE INTO agent_actions (action_id, request_id, ordinal, source_span, tool_name, args_json, status, entity_type, entity_id, before_version, after_version, result_json)
               VALUES (?, NULL, 1, '', 'update_bill', ?, 'succeeded', 'bill', ?, ?, ?, ?)`,
            )
            .bind(params.actionId, JSON.stringify({ id: params.id }), params.id, existing.version, nextVersion, JSON.stringify({ ...dto, diffOld, diffNew })),
        ]
      : []),
  ]);

  return {
    ok: true,
    entityType: 'bill',
    entityId: params.id,
    beforeVersion: existing.version,
    afterVersion: nextVersion,
    data: { ...dto, prev: existing, diffOld, diffNew },
  };
}

export async function createTaskCardRecord(
  db: D1Database,
  params: {
    actionId?: string;
    name: string;
    description: string;
    cycleType: string;
    targetCount: unknown;
    createdDate: string;
    startDate?: string | null;
    endDate?: string | null;
    tags?: unknown;
    rawInput: string;
  },
): Promise<
  ActionEnvelope<{
    id: number;
    name: string;
    description: string;
    cycle_type: 'daily' | 'weekly' | 'monthly';
    target_count: number;
    status: 'active';
    start_date: string | null;
    end_date: string | null;
    tags: string;
    version: number;
  }>
> {
  const replay = await findActionResult<{
    id: number;
    name: string;
    description: string;
    cycle_type: 'daily' | 'weekly' | 'monthly';
    target_count: number;
    status: 'active';
    start_date: string | null;
    end_date: string | null;
    tags: string;
    version: number;
  }>(db, params.actionId);
  if (replay) return replay;

  const name = params.name.trim().slice(0, 40);
  if (!name) {
    return { ok: false, status: 400, errorCode: 'missing_name', message: '请告诉我习惯的名称和周期（每天/每周/每月）。' };
  }

  // T03: 严格校验仅支持 daily / weekly / monthly，绝不把 yearly 静默回退成 weekly！
  const ctRaw = String(params.cycleType || '').trim().toLowerCase();
  if (ctRaw !== 'daily' && ctRaw !== 'weekly' && ctRaw !== 'monthly') {
    return {
      ok: false,
      status: 400,
      errorCode: 'unsupported_cycle',
      message: '习惯仅支持「每天 / 每周 / 每月」三种打卡周期，暂不支持按年或其他周期。请改选日/周/月目标。',
    };
  }

  const rawTarget = params.targetCount === undefined || params.targetCount === null || params.targetCount === '' ? 1 : Number(params.targetCount);
  if (!Number.isInteger(rawTarget) || rawTarget < 1 || rawTarget > 99) {
    return {
      ok: false,
      status: 400,
      errorCode: 'invalid_target_count',
      message: '每打卡周期目标次数需为 1~99 的整数。',
    };
  }

  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const cleanStart = params.startDate && dateRe.test(String(params.startDate).trim()) ? String(params.startDate).trim() : null;
  const cleanEnd = params.endDate && dateRe.test(String(params.endDate).trim()) ? String(params.endDate).trim() : null;
  if (cleanStart && cleanEnd && cleanEnd < cleanStart) {
    return {
      ok: false,
      status: 400,
      errorCode: 'invalid_date_range',
      message: '任务结束日期不能早于开始日期。',
    };
  }

  const effectiveStart = cleanStart || (cleanEnd ? params.createdDate : null);
  const tags = normalizeTags(params.tags, [name.slice(0, 6), '习惯']);
  const ins = await db
    .prepare(
      `INSERT INTO task_cards (name, description, cycle_type, target_count, status, start_date, end_date, tags, raw_input, version)
       VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, 1)`,
    )
    .bind(name, params.description.trim().slice(0, 200), ctRaw, rawTarget, effectiveStart, cleanEnd, tags, params.rawInput.slice(0, 200))
    .run();

  const id = Number(ins.meta.last_row_id);
  const dto = {
    id,
    name,
    description: params.description.trim().slice(0, 200),
    cycle_type: ctRaw as 'daily' | 'weekly' | 'monthly',
    target_count: rawTarget,
    status: 'active' as const,
    start_date: effectiveStart,
    end_date: cleanEnd,
    tags,
    version: 1,
  };

  await db.batch([
    db
      .prepare(
        `INSERT INTO task_rule_versions (task_card_id, version, effective_from, effective_to, cycle_type, target_count, status, source, quality)
         VALUES (?, 1, ?, NULL, ?, ?, 'active', 'user', 'exact')`,
      )
      .bind(id, params.createdDate, ctRaw, rawTarget),
    buildChangeLogStmt(db, {
      actionId: params.actionId,
      domain: 'task',
      entityType: 'task_card',
      entityId: id,
      op: 'create',
      affectedDates: [params.createdDate],
      affectedDims: { taskId: id },
    }),
    ...(params.actionId
      ? [
          db
            .prepare(
              `INSERT OR REPLACE INTO agent_actions (action_id, request_id, ordinal, source_span, tool_name, args_json, status, entity_type, entity_id, before_version, after_version, result_json)
               VALUES (?, NULL, 1, '', 'create_task_card', ?, 'succeeded', 'task', ?, NULL, 1, ?)`,
            )
            .bind(params.actionId, JSON.stringify({ name, cycleType: ctRaw, targetCount: rawTarget }), id, JSON.stringify(dto)),
        ]
      : []),
  ]);

  return { ok: true, entityType: 'task', entityId: id, afterVersion: 1, data: dto };
}

export async function resolveTaskRuleForDate(
  db: D1Database,
  card: { id: number; cycle_type: 'daily' | 'weekly' | 'monthly'; target_count: number; status: string; created_at: string },
  dateYmd: string,
): Promise<{ version: number; cycleType: 'daily' | 'weekly' | 'monthly'; targetCount: number; status: string; quality: 'exact' | 'estimated' }> {
  const row = await db
    .prepare(
      `SELECT version, cycle_type, target_count, status, quality
       FROM task_rule_versions
       WHERE task_card_id = ? AND effective_from <= ? AND (effective_to IS NULL OR effective_to > ?)
       ORDER BY effective_from DESC, version DESC LIMIT 1`,
    )
    .bind(card.id, dateYmd, dateYmd)
    .first<{ version: number; cycle_type: 'daily' | 'weekly' | 'monthly'; target_count: number; status: string; quality: 'exact' | 'estimated' }>();

  if (row) {
    return {
      version: row.version,
      cycleType: row.cycle_type,
      targetCount: row.target_count,
      status: row.status,
      quality: row.quality,
    };
  }

  return {
    version: 1,
    cycleType: card.cycle_type,
    targetCount: card.target_count,
    status: card.status,
    quality: 'estimated',
  };
}

export async function undoTaskCheckin(db: D1Database, cardId: number, hitId: number) {
  const [update] = await db.batch([
    db.prepare('UPDATE task_checkins SET is_deleted=1 WHERE id=? AND task_card_id=? AND is_deleted=0')
      .bind(hitId,cardId),
    db.prepare(`INSERT INTO change_log(domain,entity_type,entity_id,op,affected_dates_json,affected_dims_json)
      SELECT 'task','task_checkin',id,'undo_checkin',json_array(checkin_date),
        json_object('taskId', task_card_id, 'cycleKey', cycle_key)
      FROM task_checkins WHERE id=? AND task_card_id=? AND changes()=1`).bind(hitId,cardId),
  ]);
  return Boolean(update.meta.changes);
}

export async function checkinTaskCardRecord(
  db: D1Database,
  params: {
    taskCardId: number;
    checkinDate: string;
    today: string;
    expectedDone?: number;
    extra?: boolean;
    note?: string;
    actionId?: string;
  },
): Promise<ActionEnvelope<{ checkinId: number; done: number; target: number; achieved: boolean; ruleVersion: number; cycleKey: string }>> {
  const date = new Date(params.checkinDate + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== params.checkinDate) {
    return { ok:false, status:400, errorCode:'invalid_date', message:'打卡日期无效，请重新选择' };
  }
  if (params.checkinDate > params.today) {
    return { ok: false, status: 400, errorCode: 'future_date', message: '未来日期暂不支持提前打卡' };
  }

  const card = await db
    .prepare(`SELECT id, name, cycle_type, target_count, status, created_at FROM task_cards WHERE id = ? AND is_deleted = 0`)
    .bind(params.taskCardId)
    .first<{ id: number; name: string; cycle_type: 'daily' | 'weekly' | 'monthly'; target_count: number; status: string; created_at: string }>();

  if (!card) return { ok: false, status: 404, errorCode: 'task_not_found', message: '习惯不存在' };
  if (card.status === 'archived') return { ok: false, status: 400, errorCode: 'task_archived', message: '任务已归档，请先恢复后再打卡' };

  const rule = await resolveTaskRuleForDate(db, card, params.checkinDate);
  const cycleKey = getTaskCycleKey(rule.cycleType, params.checkinDate);
  const note = (params.note || '').trim().slice(0, 120);

  const actionId = params.actionId || crypto.randomUUID();
  const expected = params.expectedDone ?? null;
  const extra = params.extra === true && expected !== null;
  // D1 batch serializes the conditional write, its change event and the authoritative count.
  const [inserted, , hits, totals] = await db.batch([
    db.prepare(`INSERT INTO task_checkins(task_card_id,checkin_date,cycle_key,rule_version,action_id,note)
      SELECT ?,?,?,?,?,? FROM (
        SELECT COUNT(*) AS done FROM task_checkins WHERE task_card_id=? AND cycle_key=? AND is_deleted=0
      ) WHERE (? IS NULL OR done=?) AND (done < ? OR ?=1)
      AND EXISTS (SELECT 1 FROM task_cards WHERE id=? AND is_deleted=0 AND status='active')
      ON CONFLICT(action_id) WHERE action_id IS NOT NULL DO NOTHING`)
      .bind(card.id,params.checkinDate,cycleKey,rule.version,actionId,note,
        card.id,cycleKey,expected,expected,rule.targetCount,Number(extra),card.id),
    db.prepare(`INSERT INTO change_log(action_id,domain,entity_type,entity_id,op,affected_dates_json,affected_dims_json)
      SELECT ?, 'task','task_checkin',last_insert_rowid(),'checkin',?,? WHERE changes()=1`)
      .bind(actionId, JSON.stringify([params.checkinDate]), JSON.stringify({taskId:card.id,cycleKey})),
    db.prepare('SELECT id, task_card_id, checkin_date, note, is_deleted FROM task_checkins WHERE action_id=?').bind(actionId),
    db.prepare('SELECT COUNT(*) AS done FROM task_checkins WHERE task_card_id=? AND cycle_key=? AND is_deleted=0')
      .bind(card.id,cycleKey),
  ]);
  const hit = hits.results[0] as {id:number;task_card_id:number;checkin_date:string;note:string;is_deleted:number} | undefined;
  const done = Number((totals.results[0] as {done:number}).done);
  if (!hit) {
    const full = done >= rule.targetCount;
    return {ok:false, status:409, errorCode:full ? 'target_reached' : 'progress_changed',
      message:full ? '本周期已达标，未重复打卡' : '进度已变化，请刷新后再试'};
  }
  if (hit.task_card_id !== card.id || hit.checkin_date !== params.checkinDate || hit.is_deleted || (hit.note || '') !== note) {
    return {ok:false,status:409,errorCode:'action_conflict',message:'本次请求已撤销或与原记录不符'};
  }
  const checkinId = hit.id;
  return {
    replayed: !inserted.meta.changes,
    ok: true,
    entityType: 'checkin',
    entityId: checkinId,
    data: {
      checkinId,
      done,
      target: rule.targetCount,
      achieved: done >= rule.targetCount,
      ruleVersion: rule.version,
      cycleKey,
    },
  };
}

/**
 * T04: 修改任务卡目标或周期时，默认在下周期起新增一条规则版本，绝不改写过去已结算周期的目标！
 */
export async function updateTaskCardRecord(
  db: D1Database,
  params: {
    id: number;
    actionId?: string;
    expectedVersion?: number;
    today: string;
    name?: string;
    description?: string;
    cycleType?: string;
    targetCount?: unknown;
    status?: 'active' | 'archived';
    startDate?: string | null;
    endDate?: string | null;
    tags?: unknown;
  },
): Promise<ActionEnvelope<{ id: number; name: string; description: string; cycle_type: 'daily' | 'weekly' | 'monthly'; target_count: number; status: 'active' | 'archived'; start_date: string | null; end_date: string | null; tags: string; version: number; effectiveFrom: string }>> {
  const existing = await db
    .prepare(`SELECT id, name, description, cycle_type, target_count, status, start_date, end_date, tags, version, raw_input, created_at FROM task_cards WHERE id = ? AND is_deleted = 0`)
    .bind(params.id)
    .first<{
      id: number;
      name: string;
      description: string;
      cycle_type: 'daily' | 'weekly' | 'monthly';
      target_count: number;
      status: 'active' | 'archived';
      start_date: string | null;
      end_date: string | null;
      tags: string;
      version: number;
      raw_input: string;
      created_at: string;
    }>();

  if (!existing) return { ok: false, status: 404, errorCode: 'task_not_found', message: '习惯不存在' };
  if (params.expectedVersion !== undefined && params.expectedVersion !== existing.version) {
    return { ok: false, conflict: true, status: 409, errorCode: 'version_conflict', message: '习惯刚被更新过，请刷新后再保存', latest: existing };
  }

  let nextCycle = existing.cycle_type;
  if (params.cycleType !== undefined) {
    const ctRaw = String(params.cycleType).trim().toLowerCase();
    if (ctRaw !== 'daily' && ctRaw !== 'weekly' && ctRaw !== 'monthly') {
      return { ok: false, status: 400, errorCode: 'unsupported_cycle', message: '习惯仅支持「每天 / 每周 / 每月」三种打卡周期' };
    }
    nextCycle = ctRaw;
  }

  let nextTarget = existing.target_count;
  if (params.targetCount !== undefined && params.targetCount !== null && params.targetCount !== '') {
    const n = Number(params.targetCount);
    if (!Number.isInteger(n) || n < 1 || n > 99) {
      return { ok: false, status: 400, errorCode: 'invalid_target_count', message: '目标次数需为 1~99 的整数' };
    }
    nextTarget = n;
  }

  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const nextStart =
    params.startDate === undefined
      ? existing.start_date
      : params.startDate && dateRe.test(String(params.startDate).trim())
        ? String(params.startDate).trim()
        : null;
  const nextEnd =
    params.endDate === undefined
      ? existing.end_date
      : params.endDate && dateRe.test(String(params.endDate).trim())
        ? String(params.endDate).trim()
        : null;
  if (nextStart && nextEnd && nextEnd < nextStart) {
    return { ok: false, status: 400, errorCode: 'invalid_date_range', message: '任务结束日期不能早于开始日期' };
  }

  const nextName = params.name !== undefined ? String(params.name).trim().slice(0, 40) : existing.name;
  const nextDesc = params.description !== undefined ? String(params.description).trim().slice(0, 200) : existing.description;
  const nextStatus = params.status === 'active' || params.status === 'archived' ? params.status : existing.status;
  const nextTags = params.tags !== undefined ? normalizeTags(params.tags) : existing.tags || '';
  const nextVersion = existing.version + 1;

  const ruleChanged = nextCycle !== existing.cycle_type || nextTarget !== existing.target_count || nextStatus !== existing.status;
  const effectiveFrom = ruleChanged
    ? getNextCycleStart(existing.cycle_type, params.today)
    : toShanghaiDateStr(existing.created_at);
  const resetGrade = nextStatus === 'active' && existing.status === 'archived';

  const stmts = [
    resetGrade
      ? db
          .prepare(
            `UPDATE task_cards SET name = ?, description = ?, cycle_type = ?, target_count = ?, status = ?, start_date = ?, end_date = ?, final_rate = NULL, result_label = '', tags = ?, version = ?, updated_at = datetime('now')
             WHERE id = ? AND version = ? AND is_deleted = 0`,
          )
          .bind(nextName, nextDesc, nextCycle, nextTarget, nextStatus, nextStart, nextEnd, nextTags, nextVersion, existing.id, existing.version)
      : db
          .prepare(
            `UPDATE task_cards SET name = ?, description = ?, cycle_type = ?, target_count = ?, status = ?, start_date = ?, end_date = ?, tags = ?, version = ?, updated_at = datetime('now')
             WHERE id = ? AND version = ? AND is_deleted = 0`,
          )
          .bind(nextName, nextDesc, nextCycle, nextTarget, nextStatus, nextStart, nextEnd, nextTags, nextVersion, existing.id, existing.version),
    buildChangeLogStmt(db, {
      actionId: params.actionId,
      domain: 'task',
      entityType: 'task_card',
      entityId: existing.id,
      op: 'update',
      affectedDates: [params.today, effectiveFrom],
      affectedDims: { taskId: existing.id },
    }),
  ];

  if (ruleChanged) {
    const latestRule = await db
      .prepare(`SELECT id, version, effective_from FROM task_rule_versions WHERE task_card_id = ? ORDER BY version DESC LIMIT 1`)
      .bind(existing.id)
      .first<{ id: number; version: number; effective_from: string }>();

    if (!latestRule) {
      // 旧数据补齐历史估算版本（从创建日到下周期前）
      const originDate = toShanghaiDateStr(existing.created_at);
      stmts.push(
        db
          .prepare(
            `INSERT INTO task_rule_versions (task_card_id, version, effective_from, effective_to, cycle_type, target_count, status, source, quality)
             VALUES (?, 1, ?, ?, ?, ?, ?, 'migration', 'estimated')`,
          )
          .bind(existing.id, originDate, effectiveFrom, existing.cycle_type, existing.target_count, existing.status),
        db
          .prepare(
            `INSERT INTO task_rule_versions (task_card_id, version, effective_from, effective_to, cycle_type, target_count, status, source, quality)
             VALUES (?, 2, ?, NULL, ?, ?, ?, 'user', 'exact')`,
          )
          .bind(existing.id, effectiveFrom, nextCycle, nextTarget, nextStatus),
      );
    } else if (latestRule.effective_from >= effectiveFrom) {
      // 同周期内重复改规则时覆盖未生效的未来版本
      stmts.push(
        db
          .prepare(
            `UPDATE task_rule_versions SET cycle_type = ?, target_count = ?, status = ? WHERE id = ?`,
          )
          .bind(nextCycle, nextTarget, nextStatus, latestRule.id),
      );
    } else {
      stmts.push(
        db
          .prepare(`UPDATE task_rule_versions SET effective_to = ? WHERE id = ?`)
          .bind(effectiveFrom, latestRule.id),
        db
          .prepare(
            `INSERT INTO task_rule_versions (task_card_id, version, effective_from, effective_to, cycle_type, target_count, status, source, quality)
             VALUES (?, ?, ?, NULL, ?, ?, ?, 'user', 'exact')`,
          )
          .bind(existing.id, latestRule.version + 1, effectiveFrom, nextCycle, nextTarget, nextStatus),
      );
    }
  }

  await db.batch(stmts);
  return {
    ok: true,
    entityType: 'task',
    entityId: existing.id,
    beforeVersion: existing.version,
    afterVersion: nextVersion,
    data: {
      id: existing.id,
      name: nextName,
      description: nextDesc,
      cycle_type: nextCycle,
      target_count: nextTarget,
      status: nextStatus,
      start_date: nextStart,
      end_date: nextEnd,
      tags: nextTags,
      version: nextVersion,
      effectiveFrom,
    },
  };
}

/** T05: 删除任务卡使用独立 delete_batch_id，恢复时绝不复活此前用户主动撤销的打卡记录！ */
export async function softDeleteTaskCard(db: D1Database, cardId: number): Promise<void> {
  const batchId = `del_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  await db.batch([
    db
      .prepare(`UPDATE task_cards SET is_deleted = 1, delete_batch_id = ?, updated_at = datetime('now') WHERE id = ? AND is_deleted = 0`)
      .bind(batchId, cardId),
    db
      .prepare(`UPDATE task_checkins SET is_deleted = 1, delete_batch_id = ? WHERE task_card_id = ? AND is_deleted = 0`)
      .bind(batchId, cardId),
    buildChangeLogStmt(db, {
      domain: 'task',
      entityType: 'task_card',
      entityId: cardId,
      op: 'delete',
      affectedDates: [],
      affectedDims: { taskId: cardId },
    }),
  ]);
}

export async function restoreTaskCard(db: D1Database, cardId: number): Promise<void> {
  const card = await db
    .prepare(`SELECT delete_batch_id FROM task_cards WHERE id = ?`)
    .bind(cardId)
    .first<{ delete_batch_id: string | null }>();
  const batchId = card?.delete_batch_id;
  const stmts = [
    db
      .prepare(`UPDATE task_cards SET is_deleted = 0, delete_batch_id = NULL, updated_at = datetime('now') WHERE id = ?`)
      .bind(cardId),
  ];
  if (batchId) {
    stmts.push(
      db
        .prepare(`UPDATE task_checkins SET is_deleted = 0, delete_batch_id = NULL WHERE task_card_id = ? AND delete_batch_id = ?`)
        .bind(cardId, batchId),
    );
  }
  stmts.push(
    buildChangeLogStmt(db, {
      domain: 'task',
      entityType: 'task_card',
      entityId: cardId,
      op: 'restore',
      affectedDates: [],
      affectedDims: { taskId: cardId },
    }),
  );
  await db.batch(stmts);
}

export async function setTodoStatusRecord(
  db: D1Database,
  params: { id: number; completed: boolean; actionId?: string; eventDate?: string },
): Promise<ActionEnvelope<{ id: number; title: string; todoDate: string; status: 'pending' | 'completed'; version: number }>> {
  const row = await db
    .prepare(`SELECT id, title, todo_date, status, reopen_count, version FROM todos WHERE id = ? AND is_deleted = 0`)
    .bind(params.id)
    .first<{ id: number; title: string; todo_date: string; status: 'pending' | 'completed'; reopen_count: number; version: number }>();
  if (!row) return { ok: false, status: 404, errorCode: 'todo_not_found', message: '待办不存在' };

  const targetStatus: 'pending' | 'completed' = params.completed ? 'completed' : 'pending';
  if (row.status === targetStatus) {
    return {
      ok: true,
      replayed: true,
      entityType: 'todo',
      entityId: row.id,
      data: { id: row.id, title: row.title, todoDate: row.todo_date, status: targetStatus, version: row.version },
    };
  }

  const nowStr = getShanghaiDateTime();
  const evDate = params.eventDate || nowStr.slice(0, 10);
  const nextReopen = targetStatus === 'pending' && row.status === 'completed' ? (row.reopen_count || 0) + 1 : row.reopen_count || 0;
  const nextVersion = row.version + 1;

  await db.batch([
    db
      .prepare(`UPDATE todos SET status = ?, completed_at = ?, reopen_count = ?, version = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(targetStatus, targetStatus === 'completed' ? nowStr : null, nextReopen, nextVersion, row.id),
    db
      .prepare(`INSERT INTO todo_events (todo_id, action_id, event_type, from_date, to_date, event_date) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(row.id, params.actionId || null, targetStatus === 'completed' ? 'completed' : 'reopened', row.todo_date, row.todo_date, evDate),
    buildChangeLogStmt(db, {
      actionId: params.actionId,
      domain: 'todo',
      entityType: 'todo',
      entityId: row.id,
      op: targetStatus === 'completed' ? 'complete' : 'reopen',
      affectedDates: [row.todo_date, evDate],
    }),
  ]);

  return {
    ok: true,
    entityType: 'todo',
    entityId: row.id,
    beforeVersion: row.version,
    afterVersion: nextVersion,
    data: { id: row.id, title: row.title, todoDate: row.todo_date, status: targetStatus, version: nextVersion },
  };
}

export function tagListFromString(tags?: string | null): string[] {
  return parseTags(tags);
}


// Manual edits and tool calls must update facts and their invalidation log together.
export async function saveNoteEdit(db: D1Database, id: number, previous: string, date: string, content: string, tags?: string) {
  await db.batch([
    db.prepare(`UPDATE notes SET note_type = 'note', target_date = ?, remind_at = NULL,
      content = ?, tags = COALESCE(?, tags), reminder_status = 'none', version = version + 1,
      updated_at = datetime('now') WHERE id = ? AND is_deleted = 0`).bind(date, content, tags ?? null, id),
    buildChangeLogStmt(db, { domain: 'note', entityType: 'note', entityId: id,
      op: 'update', affectedDates: [previous, date] }),
  ]);
}

export async function removeRecord(db: D1Database, domain: 'bill' | 'note' | 'todo', id: number,
  dates: string[], dims?: Record<string, unknown>) {
  const [table, change, guard] = {
    bill: ['bills', "status = 'deleted'", "status != 'deleted'"],
    note: ['notes', 'is_deleted = 1', 'is_deleted = 0'],
    todo: ['todos', 'is_deleted = 1', 'is_deleted = 0'],
  }[domain];
  await db.batch([
    db.prepare(`UPDATE ${table} SET ${change}, version = version + 1, updated_at = datetime('now')
                WHERE id = ? AND ${guard}`).bind(id),
    buildChangeLogStmt(db, { domain, entityType: domain, entityId: id, op: 'delete',
      affectedDates: dates, affectedDims: dims }),
  ]);
}

export async function saveTodoEdit(db: D1Database, id: number,
  previous: { todo_date: string; original_date?: string | null },
  title: string, date: string, remindAt: string | null, reminderStatus: string,
  eventDate: string, tags?: string) {
  const later = date > previous.todo_date;
  const stmts = [
    db.prepare(`UPDATE todos SET title = ?, todo_date = ?,
      original_date = CASE WHEN original_date = '' THEN todo_date ELSE original_date END,
      remind_at = ?, reminder_status = ?, tags = COALESCE(?, tags),
      postpone_count = postpone_count + ?, version = version + 1, updated_at = datetime('now')
      WHERE id = ? AND is_deleted = 0`).bind(title, date, remindAt, reminderStatus, tags ?? null, later ? 1 : 0, id),
    buildChangeLogStmt(db, { domain: 'todo', entityType: 'todo', entityId: id,
      op: later ? 'reschedule' : 'update', affectedDates: [previous.original_date || previous.todo_date, previous.todo_date, date] }),
  ];
  if (date !== previous.todo_date) {
    stmts.push(db.prepare(`INSERT INTO todo_events (todo_id, event_type, from_date, to_date, event_date)
      VALUES (?, 'rescheduled', ?, ?, ?)`).bind(id, previous.todo_date, date, eventDate));
  }
  await db.batch(stmts);
}


// The change event follows its insert in the same D1 transaction.
export function trackedInsert(db: D1Database, statement: D1PreparedStatement,
  domain: 'note' | 'todo', date: string, op = 'create') {
  return [statement, db.prepare(`INSERT INTO change_log
    (domain, entity_type, entity_id, op, affected_dates_json, affected_dims_json)
    VALUES (?, ?, last_insert_rowid(), ?, ?, '{}')`).bind(domain, domain, op, JSON.stringify([date]))];
}

export function newTodo(db: D1Database, title: string, date: string, remindAt: string | null, tags: string, raw: string,
  op = 'create') {
  return trackedInsert(db, db.prepare(`INSERT INTO todos
    (title, todo_date, original_date, status, remind_at, reminder_status, tags, raw_input)
    VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)`)
    .bind(title.slice(0, 120), date, date, remindAt, remindAt ? 'pending' : 'none', tags, raw.slice(0, 200)),
    'todo', date, op);
}
