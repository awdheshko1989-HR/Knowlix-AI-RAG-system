import React from 'react';
import type { CitationItem } from '../../shared/types.ts';

interface MarkdownBodyProps {
  content: string;
  citations?: CitationItem[];
  onCitationClick?: (citation: CitationItem) => void;
}

function renderInline(
  text: string,
  citations: CitationItem[],
  onCitationClick?: (citation: CitationItem) => void
): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\d+\])/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-[#26334A] dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="rounded-lg bg-[#536DFE]/10 dark:bg-white/10 px-1.5 py-0.5 font-mono text-[12px] text-[#26334A] dark:text-[#85DDD5]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    const citMatch = part.match(/^\[(\d+)\]$/);
    if (citMatch && citations.length > 0) {
      const num = Number(citMatch[1]);
      const found = citations.find((c) => c.index === num);
      if (found && onCitationClick) {
        return (
          <button
            key={idx}
            type="button"
            onClick={() => onCitationClick(found)}
            title={`${found.sourceTitle} — ${found.sheetName ? `Sheet ${found.sheetName}` : `Page ${found.pageNumber}`}`}
            className="mx-0.5 inline-flex items-center align-baseline rounded-full bg-[#536DFE]/14 dark:bg-[#85DDD5]/20 px-1.5 py-0.2 font-mono text-[11px] font-semibold text-[#536DFE] dark:text-[#85DDD5] hover:bg-[#536DFE] hover:text-white dark:hover:bg-[#85DDD5] dark:hover:text-[#0E1428] transition-colors cursor-pointer tabular-nums"
          >
            [{num}]
          </button>
        );
      }
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const MarkdownBody: React.FC<MarkdownBodyProps> = ({
  content,
  citations = [],
  onCitationClick,
}) => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('|') && i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i += 1;
      }
      const rows = tableLines
        .filter((l) => !/^\|[\s:|-]+\|$/.test(l))
        .map((l) =>
          l
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((cell) => cell.trim())
        );

      if (rows.length > 0) {
        const header = rows[0];
        const body = rows.slice(1);
        blocks.push(
          <div key={`tbl-${i}`} className="my-3 overflow-x-auto rounded-2xl border border-white/75 dark:border-white/15 glass-sub">
            <table className="w-full text-left text-[13px] border-collapse">
              <thead className="bg-[#536DFE]/8 dark:bg-white/10 text-[#26334A] dark:text-[#F4F6FF]">
                <tr>
                  {header.map((cell, ci) => (
                    <th key={ci} className="px-3.5 py-2.5 font-semibold border-b border-white/60 dark:border-white/10 whitespace-nowrap">
                      {renderInline(cell, citations, onCitationClick)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/50 dark:divide-white/10">
                {body.map((row, ri) => (
                  <tr key={ri} className="hover:bg-white/40 dark:hover:bg-white/5">
                    {row.map((cell, ci) => (
                      <td key={ci} className="px-3.5 py-2.5 align-top text-[#26334A] dark:text-[#D5DCF4]">
                        {renderInline(cell, citations, onCitationClick)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      continue;
    }

    const hMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      blocks.push(
        <h4
          key={`h-${i}`}
          className={
            level === 1
              ? 'mt-4 mb-1.5 font-display text-[17px] font-bold text-[#26334A] dark:text-white'
              : 'mt-3.5 mb-1 font-semibold text-[14.5px] text-[#26334A] dark:text-white'
          }
        >
          {renderInline(hMatch[2], citations, onCitationClick)}
        </h4>
      );
      i += 1;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 list-disc pl-5 space-y-1.5 text-[14.5px] leading-relaxed text-[#26334A] dark:text-[#DCE2F6]">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, citations, onCitationClick)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-2 list-decimal pl-5 space-y-1.5 text-[14.5px] leading-relaxed text-[#26334A] dark:text-[#DCE2F6]">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, citations, onCitationClick)}</li>
          ))}
        </ol>
      );
      continue;
    }

    blocks.push(
      <p key={`p-${i}`} className="my-2 text-[14.5px] leading-[1.65] text-[#26334A] dark:text-[#DCE2F6] max-w-[74ch]">
        {renderInline(trimmed, citations, onCitationClick)}
      </p>
    );
    i += 1;
  }

  return <div className="space-y-0.5">{blocks}</div>;
};
