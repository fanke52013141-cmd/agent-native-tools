import { ReactNode } from 'react';
import { Sparkles } from 'lucide-react';

function renderInline(text: string): ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={i} className="font-semibold text-[#0f172a]">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code key={i} className="px-1.5 py-0.5 rounded bg-[#f1f5f9] text-[#0f172a] text-xs font-mono">
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <span key={i}>{tok}</span>;
  });
}

function isTableRow(line: string): boolean {
  const t = line.trim();
  return t.startsWith('|') && t.endsWith('|') && t.includes('|');
}

function isSeparatorRow(line: string): boolean {
  const cells = line
    .trim()
    .slice(1, -1)
    .split('|')
    .map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableCells(line: string): string[] {
  return line
    .trim()
    .slice(1, -1)
    .split('|')
    .map((c) => c.trim());
}

/** 对齐 Stitch 优化版 AI 响应卡片的安全 Markdown 渲染（支持标题、列表、粗体与数据表格） */
export function MarkdownText({ content }: { content: string }) {
  const lines = content.split('\n');
  const nodes: ReactNode[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();

    // 解析标准 Markdown 表格（| 列1 | 列2 |）
    if (isTableRow(line) && i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
      const headers = parseTableCells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(parseTableCells(lines[i]));
        i++;
      }
      i--; // 抵消外层 for 循环自增
      nodes.push(
        <div key={`tbl-${i}`} className="overflow-x-auto rounded-lg border border-[#e2e8f0] my-1.5">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-[#f8fafc] text-[#475569] border-b border-[#e2e8f0]">
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="px-2.5 py-2 font-semibold whitespace-nowrap">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f1f5f9] bg-white">
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className={`px-2.5 py-2 whitespace-nowrap tabular-nums ${
                        cIdx === 0 ? 'font-medium text-[#0f172a]' : 'text-[#475569]'
                      }`}
                    >
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (!line.trim()) {
      nodes.push(<div key={`sp-${i}`} className="h-0.5" />);
      continue;
    }

    const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
    if (headingMatch) {
      nodes.push(
        <div key={`h-${i}`} className="flex items-center gap-2 font-bold text-[#0f172a] text-base pt-0.5">
          <Sparkles className="w-4 h-4 text-[#f59e0b] shrink-0" />
          <span>{renderInline(headingMatch[1])}</span>
        </div>,
      );
      continue;
    }

    const bulletMatch = line.match(/^\s*[-*•]\s+(.+)$/);
    if (bulletMatch) {
      nodes.push(
        <div key={`b-${i}`} className="flex items-start gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-[#f59e0b] mt-2 shrink-0" />
          <span className="flex-1 text-pretty">{renderInline(bulletMatch[1])}</span>
        </div>,
      );
      continue;
    }

    nodes.push(
      <div key={`p-${i}`} className="text-[#0f172a] text-pretty">
        {renderInline(line)}
      </div>,
    );
  }

  return <div className="space-y-2 text-sm leading-relaxed text-[#475569]">{nodes}</div>;
}
