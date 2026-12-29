import { ExportDomain, generateDualSheetExcel } from '../../services/excel';
import { ClientTimeInfo, Env, ToolExecutionResult } from '../../types';
import { resolvePeriodRange } from '../../utils/time';

/**
 * 聊天触发导出纯数据双 Sheet Excel（Sheet1: 分类汇总, Sheet2: 原始明细）
 */
export async function toolExportReport(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
): Promise<ToolExecutionResult> {
  const domainRaw = String(args.domain || 'all');
  const domain: ExportDomain =
    domainRaw === 'bill' || domainRaw === 'task' || domainRaw === 'todo' || domainRaw === 'note' ? domainRaw : 'all';

  const range = resolvePeriodRange(
    args.period ? String(args.period) : 'month',
    ct.date,
    args.start_date ? String(args.start_date) : undefined,
    args.end_date ? String(args.end_date) : undefined,
  );

  const report = await generateDualSheetExcel({
    db: env.DB,
    domain,
    contentType: 'both',
    start: range.start,
    end: range.end,
    periodLabel: range.label,
    today: ct.date,
  });

  const exportId = `exp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  await env.DB.prepare(
    `INSERT INTO exports (id, filename, domain, period_label, content_type, summary_text, file_base64, size_bytes)
     VALUES (?, ?, ?, ?, 'both', ?, ?, ?)`,
  )
    .bind(exportId, report.filename, domain, range.label, report.summaryText, report.base64, report.sizeBytes)
    .run();

  await env.DB.prepare(
    `DELETE FROM exports WHERE id NOT IN (SELECT id FROM exports ORDER BY created_at DESC LIMIT 30)`,
  ).run();

  const kb = Math.max(1, Math.round(report.sizeBytes / 1024));

  return {
    toolName: 'export_report',
    success: true,
    cards: [
      {
        type: 'export',
        title: report.filename,
        subtitle: report.summaryText,
        statusTag: `${kb} KB`,
        badgeColor: 'emerald',
        data: {
          exportId,
          filename: report.filename,
          sheets: report.sheets,
          sizeBytes: report.sizeBytes,
          downloadPath: `/api/exports/${exportId}/download`,
        },
      },
    ],
    compactSummary: `[导出报表: ${report.filename}]`,
    directReply: `${range.label}报表已生成，点击下方即可下载 Excel。`,
    needsLlmSynthesis: false,
    llmPayload: { exportId, filename: report.filename, sheets: report.sheets },
  };
}
