import { createBillRecord, updateBillRecord } from '../../services/domain';
import { getBillStats } from '../../services/stats';
import { ClientTimeInfo, Env, ToolExecutionResult } from '../../types';
import { formatTagsInline, parseTags } from '../../utils/tags';
import { getPreviousPeriodRange, resolvePeriodRange } from '../../utils/time';
import { recordNegativeFeedback } from '../optimizer';

/**
 * 严格白名单分类解析（绝不放行 AI 编造的非法小类，同时支持大类/小类口语子串模糊匹配如「买菜」->「买菜菜」）
 */
export async function resolveValidCategory(
  db: D1Database,
  flowType: 'expense' | 'income',
  majorInput: string,
  minorInput?: string,
): Promise<{ major: string; minor: string }> {
  const res = await db
    .prepare(`SELECT major_name, minor_name FROM categories WHERE is_active = 1 AND flow_type = ? ORDER BY sort_order ASC, id ASC`)
    .bind(flowType)
    .all<{ major_name: string; minor_name: string }>();

  const rows = res.results || [];
  const majorTrim = (majorInput || '').trim();
  const minorTrim = (minorInput || '').trim();

  // 1. 精确命中大类 + 小类
  const exact = rows.find((r) => r.major_name === majorTrim && r.minor_name === minorTrim);
  if (exact) return { major: exact.major_name, minor: exact.minor_name };

  // 2. 精确或模糊命中大类（如口语传“买菜”命中“买菜菜”）
  let matchedMajorName = rows.find((r) => r.major_name === majorTrim)?.major_name;
  if (!matchedMajorName && majorTrim) {
    matchedMajorName = rows.find((r) => r.major_name.includes(majorTrim) || majorTrim.includes(r.major_name))?.major_name;
  }

  if (matchedMajorName) {
    const majorRows = rows.filter((r) => r.major_name === matchedMajorName);
    if (minorTrim) {
      const exactMin = majorRows.find((r) => r.minor_name === minorTrim);
      if (exactMin) return { major: matchedMajorName, minor: exactMin.minor_name };
      const fuzzyMin = majorRows.find((r) => r.minor_name.includes(minorTrim) || minorTrim.includes(r.minor_name));
      if (fuzzyMin) return { major: matchedMajorName, minor: fuzzyMin.minor_name };
    }
    // 严格白名单：未命中任何合法小类时，绝不放行编造词，落到该大类的兜底项（含“其他/未细分”）或第一项
    const defaultMin =
      majorRows.find((r) => r.minor_name.includes('其他') || r.minor_name.includes('未细分')) || majorRows[0];
    return { major: matchedMajorName, minor: defaultMin?.minor_name || '未细分' };
  }

  // 3. 万一模型把小类名填进了 major_category（如“早餐”“奶茶”），反向定位所属合法大类
  if (majorTrim || minorTrim) {
    const needle = majorTrim || minorTrim;
    const byMinor =
      rows.find((r) => r.minor_name === needle) ||
      rows.find((r) => r.minor_name.includes(needle) || needle.includes(r.minor_name));
    if (byMinor) return { major: byMinor.major_name, minor: byMinor.minor_name };
  }

  // 4. 最终合法兜底
  const fallbackMajor = flowType === 'income' ? '其他收入' : '其他';
  const fallbackRow = rows.find((r) => r.major_name === fallbackMajor);
  return { major: fallbackRow?.major_name || fallbackMajor, minor: fallbackRow?.minor_name || '未细分' };
}

/** 查账时的模糊大类/小类映射（如用户问“买菜花了多少”匹配到“买菜菜”，避免返回 0） */
async function resolveQueryFilterCategory(
  db: D1Database,
  flowType: 'expense' | 'income',
  majorInput?: string,
  minorInput?: string,
): Promise<{ major?: string; minor?: string; availableMajors: string[] }> {
  const res = await db
    .prepare(`SELECT major_name, minor_name FROM categories WHERE is_active = 1 AND flow_type = ? ORDER BY sort_order ASC`)
    .bind(flowType)
    .all<{ major_name: string; minor_name: string }>();
  const rows = res.results || [];
  const availableMajors = Array.from(new Set(rows.map((r) => r.major_name)));

  let resolvedMajor: string | undefined;
  let resolvedMinor: string | undefined;

  if (majorInput && majorInput.trim()) {
    const m = majorInput.trim();
    resolvedMajor =
      rows.find((r) => r.major_name === m)?.major_name ||
      rows.find((r) => r.major_name.includes(m) || m.includes(r.major_name))?.major_name;
    if (!resolvedMajor) {
      const byMinor = rows.find((r) => r.minor_name === m || r.minor_name.includes(m) || m.includes(r.minor_name));
      if (byMinor) {
        resolvedMajor = byMinor.major_name;
        resolvedMinor = byMinor.minor_name;
      }
    }
  }

  if (minorInput && minorInput.trim()) {
    const s = minorInput.trim();
    const scope = resolvedMajor ? rows.filter((r) => r.major_name === resolvedMajor) : rows;
    const hit = scope.find((r) => r.minor_name === s) || scope.find((r) => r.minor_name.includes(s) || s.includes(r.minor_name));
    if (hit) {
      resolvedMajor = hit.major_name;
      resolvedMinor = hit.minor_name;
    }
  }

  return { major: resolvedMajor, minor: resolvedMinor, availableMajors };
}

export async function toolAddBill(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
  rawInput: string,
): Promise<ToolExecutionResult> {
  const flowType: 'expense' | 'income' = args.flow_type === 'income' ? 'income' : 'expense';
  const billDate =
    typeof args.bill_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.bill_date) ? args.bill_date : ct.date;

  const res = await createBillRecord(env.DB, {
    actionId: typeof args._actionId === 'string' ? args._actionId : undefined,
    requestId: typeof args._requestId === 'string' ? args._requestId : undefined,
    flowType,
    majorCategory: String(args.major_category || ''),
    minorCategory: args.minor_category ? String(args.minor_category) : undefined,
    amountRaw: args.amount,
    billDate,
    note: args.note !== undefined ? String(args.note) : undefined,
    explicitNote: args.explicit_note === true,
    tags: args.tags,
    rawInput,
    sourceText: typeof args.source_text === 'string' ? args.source_text : undefined,
  });

  if (!res.ok || !res.data) {
    return {
      toolName: 'add_bill',
      success: false,
      compactSummary: `[记账失败: ${res.errorCode || 'invalid'}]`,
      directReply: res.message || '记账参数有误，请重新说明。',
      llmPayload: { error: res.errorCode || 'invalid_bill', message: res.message },
    };
  }

  const b = res.data;
  const hasAmount = b.status === 'confirmed' && b.amount !== null;
  const flowLabel = b.flow_type === 'income' ? '收入' : '支出';
  const amountText = hasAmount ? `¥${b.amount!.toFixed(2)}` : '待补金额';
  const tagText = formatTagsInline(b.tags);

  return {
    toolName: 'add_bill',
    success: true,
    cards: [
      {
        type: 'bill',
        title: `${b.major_category} · ${b.minor_category}`,
        subtitle: `${b.bill_date} · ${b.note}`,
        statusTag: hasAmount ? `${flowLabel} ${amountText}` : '待补金额',
        badgeColor: hasAmount ? (b.flow_type === 'income' ? 'emerald' : 'amber') : 'rose',
        data: {
          id: b.id,
          shortId: `B${b.id}`,
          version: b.version,
          flowType: b.flow_type,
          majorCategory: b.major_category,
          minorCategory: b.minor_category,
          amount: b.amount,
          amountFen: b.amount_fen,
          status: b.status,
          classificationStatus: b.classification_status,
          billDate: b.bill_date,
          note: b.note,
          tags: parseTags(b.tags),
        },
      },
    ],
    compactSummary: `[记账 B${b.id}: ${b.bill_date} ${b.major_category}/${b.minor_category} ${amountText} (${b.note})${tagText ? ` ${tagText}` : ''}]`,
    directReply: hasAmount
      ? `已记下${flowLabel}：${b.major_category} · ${b.minor_category} ${amountText}（${b.note}）${tagText ? ` ${tagText}` : ''}。`
      : `已记下 ${b.major_category} · ${b.minor_category}（${b.note}）${tagText ? ` ${tagText}` : ''}，花了多少钱？回个数字或点卡片补填就行。`,
    needsLlmSynthesis: false,
    llmPayload: { id: b.id, version: b.version, major: b.major_category, minor: b.minor_category, amount: b.amount, amountFen: b.amount_fen, status: b.status, billDate: b.bill_date, note: b.note, tags: parseTags(b.tags) },
  };
}

export async function toolUpdateBill(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
): Promise<ToolExecutionResult> {
  let billId = args.bill_id ? Number(args.bill_id) : 0;

  if (!billId) {
    const preferPending = args.amount !== undefined && args.major_category === undefined && args.flow_type === undefined;
    const recentPendingRows = preferPending
      ? (
          await env.DB.prepare(
            `SELECT id, note, bill_date FROM bills WHERE status = 'pending_amount' AND created_at >= datetime('now', '-15 minutes') ORDER BY id DESC LIMIT 3`,
          ).all<{ id: number; note: string; bill_date: string }>()
        ).results || []
      : [];
    if (recentPendingRows.length > 1) {
      return {
        toolName: 'update_bill',
        success: false,
        needConfirmation: true,
        compactSummary: '[补金额待澄清: 多笔待补账单]',
        directReply: `有 ${recentPendingRows.length} 笔待补金额的账单：${recentPendingRows.map((x) => `「${x.note}」(#B${x.id})`).join('、')}，你想补哪一笔？`,
        llmPayload: { error: 'multiple_targets', candidates: recentPendingRows },
      };
    }
    if (recentPendingRows.length === 1) {
      billId = recentPendingRows[0].id;
    } else {
      const latest = await env.DB.prepare(`SELECT id FROM bills WHERE status != 'deleted' ORDER BY id DESC LIMIT 1`).first<{ id: number }>();
      billId = latest?.id || 0;
    }
  }

  const res = await updateBillRecord(env.DB, {
    id: billId,
    actionId: typeof args._actionId === 'string' ? args._actionId : undefined,
    expectedVersion: typeof args.expected_version === 'number' ? args.expected_version : undefined,
    flowType: args.flow_type === 'income' || args.flow_type === 'expense' ? args.flow_type : undefined,
    majorCategory: args.major_category !== undefined ? String(args.major_category) : undefined,
    minorCategory: args.minor_category !== undefined ? String(args.minor_category) : undefined,
    amountRaw: args.amount,
    hasAmountField: args.amount !== undefined,
    billDate: typeof args.bill_date === 'string' ? args.bill_date : undefined,
    note: args.note !== undefined ? String(args.note) : undefined,
    tags: args.tags,
  });

  if (!res.ok || !res.data) {
    return {
      toolName: 'update_bill',
      success: false,
      compactSummary: `[改账失败: ${res.errorCode || 'failed'}]`,
      directReply: res.message || '没找到要修改的账单记录。',
      llmPayload: { error: res.errorCode || 'bill_not_found' },
    };
  }

  const u = res.data;
  if (u.diffOld.length > 0 && !res.replayed) {
    await recordNegativeFeedback({
      db: env.DB,
      entityType: 'bill',
      entityId: billId,
      rawInput: u.source_text || u.note,
      aiOutput: u.diffOld.join(' '),
      userCorrected: u.diffNew.join(' '),
      today: ct.date,
    });
  }

  const flowLabel = u.flow_type === 'income' ? '收入' : '支出';
  const amtStr = u.amount !== null ? `¥${u.amount.toFixed(2)}` : '待补金额';

  return {
    toolName: 'update_bill',
    success: true,
    cards: [
      {
        type: 'bill',
        title: `${u.major_category} · ${u.minor_category}`,
        subtitle: `${u.bill_date} · ${u.note}`,
        statusTag: u.amount !== null ? `已更新 · ${flowLabel} ${amtStr}` : '已更新 · 待补金额',
        badgeColor: 'emerald',
        data: {
          id: u.id,
          shortId: `B${u.id}`,
          version: u.version,
          flowType: u.flow_type,
          majorCategory: u.major_category,
          minorCategory: u.minor_category,
          amount: u.amount,
          prevAmount: u.prev.amount,
          amountFen: u.amount_fen,
          billDate: u.bill_date,
          note: u.note,
          tags: parseTags(u.tags),
        },
      },
    ],
    compactSummary: `[改账 B${u.id}: ${u.flow_type === 'income' ? '收入' : '支出'} ${u.major_category}/${u.minor_category} ${amtStr}]`,
    directReply: `已更新：${u.major_category} · ${u.minor_category} ${amtStr}（${u.note}）。`,
    needsLlmSynthesis: false,
    llmPayload: { id: u.id, version: u.version, nextFlow: u.flow_type, nextMajor: u.major_category, nextMinor: u.minor_category, nextAmount: u.amount, tags: parseTags(u.tags) },
  };
}

export async function toolDeleteBill(env: Env, args: Record<string, unknown>): Promise<ToolExecutionResult> {
  const billId = args.bill_id ? Number(args.bill_id) : 0;

  // B05: 未指定明确 ID 且存在多笔未删候选时，严禁默认删除最后一笔，必须先列出候选请用户确认！
  if (!billId) {
    const candidates = (
      await env.DB.prepare(
        `SELECT id, bill_date, major_category, minor_category, amount, note
         FROM bills WHERE status != 'deleted' ORDER BY id DESC LIMIT 5`,
      ).all<{ id: number; bill_date: string; major_category: string; minor_category: string; amount: number | null; note: string }>()
    ).results || [];

    if (candidates.length === 0) {
      return {
        toolName: 'delete_bill',
        success: false,
        compactSummary: '[删账失败: 无记录]',
        directReply: '没有找到可删除的账单。',
        llmPayload: { error: 'bill_not_found' },
      };
    }
    if (candidates.length > 1) {
      const desc = candidates
        .map((c) => `#B${c.id}（${c.bill_date} ${c.minor_category} ${c.amount !== null ? `¥${c.amount}` : '待补'} ${c.note}）`)
        .join('、');
      return {
        toolName: 'delete_bill',
        success: false,
        needConfirmation: true,
        compactSummary: `[删账待澄清: 存在 ${candidates.length} 笔候选]`,
        directReply: `找到了多笔账单，请确认要删除哪一笔：${desc}`,
        llmPayload: { error: 'multiple_targets', candidates },
      };
    }
    return toolDeleteBill(env, { bill_id: candidates[0].id });
  }

  const existing = await env.DB.prepare(
    `SELECT id, major_category, minor_category, amount, bill_date, note FROM bills WHERE id = ? AND status != 'deleted'`,
  )
    .bind(billId)
    .first<{ id: number; major_category: string; minor_category: string; amount: number | null; bill_date: string; note: string }>();

  if (!existing) {
    return {
      toolName: 'delete_bill',
      success: false,
      compactSummary: '[删账失败: 未找到]',
      directReply: '没有找到对应的账单。',
      llmPayload: { error: 'bill_not_found' },
    };
  }

  await env.DB.batch([
    env.DB.prepare(`UPDATE bills SET status = 'deleted', version = version + 1, updated_at = datetime('now') WHERE id = ?`).bind(billId),
    env.DB.prepare(
      `INSERT INTO change_log (domain, entity_type, entity_id, op, affected_dates_json, affected_dims_json)
       VALUES ('bill', 'bill', ?, 'delete', ?, ?)`,
    ).bind(billId, JSON.stringify([existing.bill_date]), JSON.stringify({ major: existing.major_category, minor: existing.minor_category })),
  ]);

  return {
    toolName: 'delete_bill',
    success: true,
    cards: [
      {
        type: 'bill',
        title: `已删除 #B${billId}`,
        subtitle: `${existing.major_category} · ${existing.note}`,
        statusTag: '已删除',
        badgeColor: 'slate',
        data: { id: billId, deleted: true },
      },
    ],
    compactSummary: `[删账 B${billId}]`,
    directReply: `已删除该笔账单（${existing.major_category} · ${existing.note}）。`,
    needsLlmSynthesis: false,
    llmPayload: { deletedId: billId },
  };
}

export async function toolQueryBillsStats(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
): Promise<ToolExecutionResult> {
  const flowRaw = String(args.flow_type || 'expense');
  const flowType: 'expense' | 'income' = flowRaw === 'income' ? 'income' : 'expense';
  const range = resolvePeriodRange(
    args.period ? String(args.period) : 'month',
    ct.date,
    args.start_date ? String(args.start_date) : undefined,
    args.end_date ? String(args.end_date) : undefined,
  );

  // 模糊映射大类/小类，避免口语“买菜”不匹配“买菜菜”而返回 ¥0.00
  const rawMajor = args.major_category ? String(args.major_category) : undefined;
  const rawMinor = args.minor_category ? String(args.minor_category) : undefined;
  const filterResolved =
    rawMajor || rawMinor
      ? await resolveQueryFilterCategory(env.DB, flowType, rawMajor, rawMinor)
      : { major: undefined, minor: undefined, availableMajors: [] };

  if (rawMajor && !filterResolved.major) {
    return {
      toolName: 'query_bills_stats',
      success: false,
      compactSummary: `[查账未命中分类: ${rawMajor}]`,
      directReply: `未找到「${rawMajor}」分类，可用分类包括：${filterResolved.availableMajors.join('、')}。`,
      needsLlmSynthesis: true,
      llmPayload: { error: 'category_not_found', requested: rawMajor, availableMajors: filterResolved.availableMajors },
    };
  }

  const prevRange = getPreviousPeriodRange(range.start, range.end);

  const [stats, prevStats, otherStats] = await Promise.all([
    getBillStats(env.DB, range.start, range.end, flowType, ct.date, filterResolved.major, filterResolved.minor),
    getBillStats(env.DB, prevRange.start, prevRange.end, flowType, ct.date, filterResolved.major, filterResolved.minor),
    !filterResolved.major
      ? getBillStats(env.DB, range.start, range.end, flowType === 'expense' ? 'income' : 'expense', ct.date)
      : Promise.resolve(null),
  ]);

  const topMajors = stats.majors.slice(0, 8).map((m) => ({
    name: m.majorCategory,
    amount: m.amount,
    ratio: m.ratio,
    count: m.count,
    minors: m.minors.slice(0, 5),
  }));

  // 过滤空金额，提供按金额降序的 Top 8 大额单笔 + 最近 5 笔，让 AI 精准定位“为啥变贵了”
  const confirmedItems = stats.items.filter((i) => i.status === 'confirmed' && i.amount !== null);
  const topExpensiveItems = [...confirmedItems]
    .sort((a, b) => Number(b.amount) - Number(a.amount))
    .slice(0, 8)
    .map((i) => ({
      id: `B${i.id}`,
      date: i.bill_date,
      major: i.major_category,
      minor: i.minor_category,
      amount: i.amount,
      note: i.note,
    }));

  const diffFromPrev = Math.round((stats.totalAmount - prevStats.totalAmount) * 100) / 100;
  const prevTop3 = prevStats.majors.slice(0, 3).map((m) => `${m.majorCategory}:¥${m.amount}`);

  return {
    toolName: 'query_bills_stats',
    success: true,
    cards: [
      {
        type: 'stats',
        title: `${range.label}${filterResolved.major ? ` · ${filterResolved.major}` : ''}${flowType === 'income' ? '收入' : '支出'}`,
        subtitle: `${stats.totalCount} 笔 · 日均 ¥${stats.dailyAverage.toFixed(2)}`,
        statusTag: `¥${stats.totalAmount.toFixed(2)}`,
        badgeColor: flowType === 'income' ? 'emerald' : 'amber',
        data: {
          periodLabel: range.label,
          flowType,
          totalAmount: stats.totalAmount,
          totalCount: stats.totalCount,
          majors: topMajors,
        },
      },
    ],
    compactSummary: `[查账 ${range.label}${filterResolved.major ? `(${filterResolved.major})` : ''}: ${flowType} ¥${stats.totalAmount.toFixed(2)}, 较上期${diffFromPrev >= 0 ? '+' : ''}¥${diffFromPrev}]`,
    directReply: `${range.label}共${flowType === 'income' ? '收入' : '支出'} ¥${stats.totalAmount.toFixed(2)}（${stats.totalCount} 笔）。`,
    needsLlmSynthesis: true,
    llmPayload: {
      period: range.label,
      flowType,
      filterMajor: filterResolved.major || null,
      filterMinor: filterResolved.minor || null,
      totalAmount: stats.totalAmount,
      totalCount: stats.totalCount,
      pendingAmountCount: stats.pendingAmountCount,
      otherFlowTotal: otherStats?.totalAmount ?? 0,
      dailyAverage: stats.dailyAverage,
      previousPeriod: {
        label: prevRange.label,
        totalAmount: prevStats.totalAmount,
        diffAmount: diffFromPrev,
        topMajors: prevTop3,
      },
      majors: topMajors,
      topExpensiveItems,
      recentItems: confirmedItems.slice(0, 5).map((i) => ({
        id: `B${i.id}`,
        date: i.bill_date,
        major: i.major_category,
        minor: i.minor_category,
        amount: i.amount,
        note: i.note,
      })),
    },
  };
}
