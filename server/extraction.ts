import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import type {
  ApprovalStatus,
  DocCategory,
  SourceKind,
  TextBox,
  UncertainNote,
} from '../shared/types.ts';

export interface ExtractedPage {
  pageNumber: number;
  sheetName: string | null;
  sectionPath: string;
  rawText: string;
  cleanedText: string;
  ocrUsed: boolean;
  lowConfidence: boolean;
  qualityScore: number;
  suppressedNoise: string[];
  uncertainSpans: UncertainNote[];
  mediaStartSec: number | null;
  mediaEndSec: number | null;
  width: number | null;
  height: number | null;
  textBoxes: TextBox[];
}

export interface ChunkDraft {
  pageNumber: number;
  chunkIndex: number;
  sheetName: string | null;
  sectionPath: string;
  sectionRef: string;
  rawExcerpt: string;
  cleanedExcerpt: string;
  startOffset: number;
  endOffset: number;
  bbox: { x: number; y: number; w: number; h: number } | null;
  mediaStartSec: number | null;
  mediaEndSec: number | null;
  hasException: boolean;
  hasNegation: boolean;
}

export const SUPPORTED_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.xlsx',
  '.xls',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.mp3',
  '.wav',
  '.m4a',
  '.ogg',
  '.mp4',
  '.webm',
];

export const UNSUPPORTED_FORMAT_NOTICE =
  'Unsupported formats (such as legacy .doc, .ppt/.pptx, .zip, executables, or encrypted PDFs) are rejected explicitly and never treated as processed.';

const WATERMARK_PATTERNS = [
  /^\s*(confidential|draft\s*copy|not\s+for\s+circulation|scan(?:ned)?\s+copy|watermarked|internal\s+only|controlled\s+copy|uncontrolled\s+when\s+printed|unverified\s+scan)\s*$/i,
  /^\s*page\s+\d+\s+of\s+\d+\s*$/i,
  /^\s*[-_=*]{4,}\s*$/,
  /^\s*\[signature\s+image\s*\/?\s*illegible\s+stamp\]\s*$/i,
];

/**
 * Occupation-neutral document classifier based on title and extracted content.
 */
export function classifyDocument(title: string, text: string, kind: SourceKind): DocCategory {
  if (kind === 'web') return 'web_page';
  if (kind === 'audio' || kind === 'video') return 'media_transcript';
  if (kind === 'spreadsheet') return 'spreadsheet_data';
  const sample = `${title}\n${text.slice(0, 2500)}`.toLowerCase();
  if (/(standard operating procedure|\bsop\b|work instruction|checklist|step-by-step|lockout|tagout|calibration procedure)/.test(sample)) {
    return 'sop_procedure';
  }
  if (/(specification|datasheet|tolerance|schematic|bill of materials|\bbom\b|architecture|api reference|equipment manual|safety data sheet|\bsds\b)/.test(sample)) {
    return 'technical_spec';
  }
  if (/(policy|handbook|guideline|compliance standard|iso\s*\d+|onboarding guide|code of conduct|safety bulletin|addendum)/.test(sample)) {
    return 'policy_standard';
  }
  if (/(agreement|contract|statement of work|\bsow\b|sla\b|vendor terms|lease|purchase order)/.test(sample)) {
    return 'contract_agreement';
  }
  if (/(quarterly report|analysis|findings|audit report|inspection log|incident report|summary|kpi|forecast)/.test(sample)) {
    return 'report_analysis';
  }
  if (/(email from|subject:|memo to|dear team|meeting notes|minutes of meeting|correspondence)/.test(sample)) {
    return 'correspondence';
  }
  return 'reference_note';
}

/**
 * Detect explicit document approval/draft status without guessing.
 */
export function detectApprovalStatus(text: string): ApprovalStatus {
  const lower = text.toLowerCase();
  if (
    /(approved\s+and\s+signed|approved\s+by\s+[a-z]|duly\s+executed|released\s+for\s+production|status\s*:\s*approved|digitally\s+signed)/.test(
      lower
    )
  ) {
    return 'verified';
  }
  if (
    /(draft\s*(?:—|-|for\s+review|only)|unapproved|pending\s+approval|not\s+released|preliminary\s+version|awaiting\s+sign-?off|signature\s*:\s*_{3,})/.test(
      lower
    )
  ) {
    return 'draft';
  }
  return 'unverified';
}

/**
 * Clean a single page while keeping rawText unaltered.
 * Preserves dates, units, negations, exceptions, names, and monetary figures.
 */
export function cleanPageText(
  rawText: string,
  pageNumber: number,
  repeatedHeaders: Set<string> = new Set()
): {
  cleanedText: string;
  suppressedNoise: string[];
  uncertainSpans: UncertainNote[];
  lowConfidence: boolean;
  qualityScore: number;
} {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const kept: string[] = [];
  const suppressedNoise: string[] = [];
  const uncertainSpans: UncertainNote[] = [];

  for (const originalLine of lines) {
    const trimmed = originalLine.trim();
    if (!trimmed) {
      if (kept.length > 0 && kept[kept.length - 1] !== '') kept.push('');
      continue;
    }

    const normHeader = trimmed.toLowerCase().replace(/\d+/g, '#');
    if (repeatedHeaders.has(normHeader)) {
      suppressedNoise.push(`Repeated header/footer suppressed: "${trimmed.slice(0, 60)}"`);
      continue;
    }

    if (WATERMARK_PATTERNS.some((re) => re.test(trimmed))) {
      suppressedNoise.push(`Watermark/noise suppressed: "${trimmed.slice(0, 60)}"`);
      continue;
    }

    if (trimmed.length <= 3 && /^[^a-zA-Z0-9₹€£$%°]+$/.test(trimmed)) {
      suppressedNoise.push(`Broken OCR fragment suppressed: "${trimmed}"`);
      continue;
    }

    kept.push(trimmed.replace(/\s{2,}/g, ' '));

    if (/(\[\?[^\]]*\]|\[unclear\]|\[illegible\]|(?:$|€|£|₹|usd|eur|inr)\s*[\d,]*_[\d,_]*|\b\d+_\d*\s*(?:mm|cm|kg|g|bar|psi|°c|c|f|%|v|a|hz|hrs?|days?)\b)/i.test(trimmed)) {
      uncertainSpans.push({
        field: 'Unclear figure or scan mark',
        rawText: trimmed.slice(0, 120),
        reason: 'Possible illegible number, unit, or scan artefact — verify against the original source before acting.',
        pageNumber,
      });
    }
    if (/(price\s*:\s*\[?\s*(tbd|to be decided|blank|omitted|not stated|_{2,})|budget\s*:\s*_{2,}|limit\s*:\s*_{2,}|value\s*:\s*tbd|owner\s*:\s*tbd)/i.test(trimmed)) {
      uncertainSpans.push({
        field: 'Missing or unstated value',
        rawText: trimmed.slice(0, 120),
        reason: 'A required figure, budget, or owner is missing in the source. Knowlix AI will not invent it.',
        pageNumber,
      });
    }
  }

  const cleanedText = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const alphaNum = (cleanedText.match(/[a-zA-Z0-9\u0900-\u097F]/g) || []).length;
  const garbage = (rawText.match(/[~`|\\^]/g) || []).length;
  const densityScore = cleanedText.length > 0 ? Math.min(1, alphaNum / Math.max(cleanedText.length * 0.72, 1)) : 0;
  const lengthBonus = cleanedText.length >= 120 ? 1 : cleanedText.length / 120;
  const penalty = Math.min(0.45, garbage * 0.04 + (uncertainSpans.length > 0 ? 0.08 : 0));
  const qualityScore = Math.max(0.05, Math.min(1, Number((densityScore * 0.55 + lengthBonus * 0.45 - penalty).toFixed(3))));
  const lowConfidence = qualityScore < 0.6 || uncertainSpans.length > 0;

  return { cleanedText, suppressedNoise, uncertainSpans, lowConfidence, qualityScore };
}

function detectHeadingPath(text: string, fallback: string): string {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const line of lines.slice(0, 5)) {
    const mdMatch = line.match(/^#{1,3}\s+(.{2,80})$/);
    if (mdMatch) return mdMatch[1].trim();
    if (/^(section|chapter|appendix|step|clause|part|sheet)\s+[A-Za-z0-9.()-]+/i.test(line) && line.length <= 90) {
      return line;
    }
    if (/^[A-Z][A-Z0-9\s&/:-]{5,64}$/.test(line)) {
      return line;
    }
  }
  return fallback;
}

function detectRepeatedHeaders(pageTexts: string[]): Set<string> {
  if (pageTexts.length < 2) return new Set();
  const counts = new Map<string, number>();
  for (const text of pageTexts) {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const edges = new Set<string>();
    for (const edgeLine of [...lines.slice(0, 2), ...lines.slice(-2)]) {
      if (edgeLine.length >= 6 && edgeLine.length <= 100) {
        edges.add(edgeLine.toLowerCase().replace(/\d+/g, '#'));
      }
    }
    for (const e of edges) counts.set(e, (counts.get(e) || 0) + 1);
  }
  const repeated = new Set<string>();
  for (const [line, count] of counts.entries()) {
    if (count >= 2 && count >= Math.ceil(pageTexts.length * 0.6)) {
      repeated.add(line);
    }
  }
  return repeated;
}

export async function extractPdfPages(buffer: Buffer): Promise<ExtractedPage[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(buffer);
  const loadingTask = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
  });
  const doc = await loadingTask.promise;
  const rawPages: Array<{
    pageNumber: number;
    rawText: string;
    width: number;
    height: number;
    textBoxes: TextBox[];
  }> = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const viewport = page.getViewport({ scale: 1.0 });
    const textContent = await page.getTextContent();
    const textBoxes: TextBox[] = [];
    let currentLineY: number | null = null;
    const lines: string[] = [];
    let lineBuffer = '';

    for (const item of textContent.items) {
      if (!('str' in item) || !item.str) continue;
      const tx = item.transform as number[];
      const x = tx[4];
      const yFromBottom = tx[5];
      const itemH = Math.max(8, Math.abs(tx[3]) || item.height || 10);
      const itemW = Math.max(4, item.width || item.str.length * 5);
      const yTop = viewport.height - yFromBottom - itemH;

      textBoxes.push({
        text: item.str,
        x: Math.max(0, Math.min(1, x / viewport.width)),
        y: Math.max(0, Math.min(1, yTop / viewport.height)),
        w: Math.max(0.01, Math.min(1, itemW / viewport.width)),
        h: Math.max(0.01, Math.min(1, (itemH * 1.2) / viewport.height)),
      });

      if (currentLineY === null || Math.abs(yTop - currentLineY) > 6) {
        if (lineBuffer.trim()) lines.push(lineBuffer.trim());
        lineBuffer = item.str;
        currentLineY = yTop;
      } else {
        lineBuffer += (lineBuffer.endsWith(' ') || item.str.startsWith(' ') ? '' : ' ') + item.str;
      }
    }
    if (lineBuffer.trim()) lines.push(lineBuffer.trim());

    rawPages.push({
      pageNumber: p,
      rawText: lines.join('\n'),
      width: viewport.width,
      height: viewport.height,
      textBoxes: textBoxes.slice(0, 600),
    });
  }

  await loadingTask.destroy();
  const repeatedHeaders = detectRepeatedHeaders(rawPages.map((rp) => rp.rawText));

  return rawPages.map((rp) => {
    const cleaned = cleanPageText(rp.rawText, rp.pageNumber, repeatedHeaders);
    return {
      pageNumber: rp.pageNumber,
      sheetName: null,
      sectionPath: detectHeadingPath(cleaned.cleanedText, `Page ${rp.pageNumber}`),
      rawText: rp.rawText,
      cleanedText: cleaned.cleanedText,
      ocrUsed: false,
      lowConfidence: cleaned.lowConfidence,
      qualityScore: cleaned.qualityScore,
      suppressedNoise: cleaned.suppressedNoise,
      uncertainSpans: cleaned.uncertainSpans,
      mediaStartSec: null,
      mediaEndSec: null,
      width: rp.width,
      height: rp.height,
      textBoxes: rp.textBoxes,
    };
  });
}

export async function extractDocxPages(buffer: Buffer): Promise<ExtractedPage[]> {
  const result = await mammoth.extractRawText({ buffer });
  const text = (result.value || '').trim();
  const segments = splitLongTextIntoPages(text, 2400);
  const repeated = detectRepeatedHeaders(segments);
  return segments.map((raw, idx) => {
    const cleaned = cleanPageText(raw, idx + 1, repeated);
    return {
      pageNumber: idx + 1,
      sheetName: null,
      sectionPath: detectHeadingPath(cleaned.cleanedText, `Section ${idx + 1}`),
      rawText: raw,
      cleanedText: cleaned.cleanedText,
      ocrUsed: false,
      lowConfidence: cleaned.lowConfidence,
      qualityScore: cleaned.qualityScore,
      suppressedNoise: cleaned.suppressedNoise,
      uncertainSpans: cleaned.uncertainSpans,
      mediaStartSec: null,
      mediaEndSec: null,
      width: null,
      height: null,
      textBoxes: [],
    };
  });
}

export async function extractSpreadsheetPages(buffer: Buffer, fileName = ''): Promise<ExtractedPage[]> {
  if (fileName.toLowerCase().endsWith('.csv')) {
    const text = buffer.toString('utf8').replace(/\r\n/g, '\n');
    const lines = text.split('\n').filter((l) => l.trim().length > 0);
    const header = lines[0] || '';
    const rows = lines.slice(1);
    const pages: ExtractedPage[] = [];
    const chunkSize = 40;
    for (let i = 0; i < Math.max(rows.length, 1); i += chunkSize) {
      const slice = rows.slice(i, i + chunkSize);
      const raw = [`Columns: ${header}`, ...slice].join('\n').trim();
      const pageNumber = Math.floor(i / chunkSize) + 1;
      const cleaned = cleanPageText(raw, pageNumber);
      pages.push({
        pageNumber,
        sheetName: 'CSV',
        sectionPath: `CSV / Rows ${i + 1}-${Math.min(i + chunkSize, rows.length || 1)}`,
        rawText: raw,
        cleanedText: cleaned.cleanedText,
        ocrUsed: false,
        lowConfidence: cleaned.lowConfidence,
        qualityScore: cleaned.qualityScore,
        suppressedNoise: cleaned.suppressedNoise,
        uncertainSpans: cleaned.uncertainSpans,
        mediaStartSec: null,
        mediaEndSec: null,
        width: null,
        height: null,
        textBoxes: [],
      });
    }
    return pages;
  }

  const workbook = new ExcelJS.Workbook();
  const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  await workbook.xlsx.load(ab);
  const pages: ExtractedPage[] = [];
  workbook.worksheets.forEach((sheet, idx) => {
    const rowLines: string[] = [];
    let headerText = '';
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      const rowText = values.map((v) => (v === null || v === undefined ? '' : String(v))).join(' | ');
      if (!rowText.trim()) return;
      if (rowNumber === 1) {
        headerText = rowText;
        rowLines.push(`Headers: ${rowText}`);
      } else {
        rowLines.push(`Row ${rowNumber}: ${rowText}`);
      }
    });
    const raw = [`Sheet: ${sheet.name}`, headerText ? '' : '', ...rowLines].filter(Boolean).join('\n').trim();
    const cleaned = cleanPageText(raw, idx + 1);
    pages.push({
      pageNumber: idx + 1,
      sheetName: sheet.name,
      sectionPath: `Sheet: ${sheet.name}`,
      rawText: raw,
      cleanedText: cleaned.cleanedText,
      ocrUsed: false,
      lowConfidence: cleaned.lowConfidence,
      qualityScore: cleaned.qualityScore,
      suppressedNoise: cleaned.suppressedNoise,
      uncertainSpans: cleaned.uncertainSpans,
      mediaStartSec: null,
      mediaEndSec: null,
      width: null,
      height: null,
      textBoxes: [],
    });
  });
  return pages.length > 0 ? pages : extractPlainTextPages('');
}

export function extractPlainTextPages(text: string): ExtractedPage[] {
  const segments = splitLongTextIntoPages(text.trim(), 2400);
  const repeated = detectRepeatedHeaders(segments);
  return segments.map((raw, idx) => {
    const cleaned = cleanPageText(raw, idx + 1, repeated);
    return {
      pageNumber: idx + 1,
      sheetName: null,
      sectionPath: detectHeadingPath(cleaned.cleanedText, `Page ${idx + 1}`),
      rawText: raw,
      cleanedText: cleaned.cleanedText,
      ocrUsed: false,
      lowConfidence: cleaned.lowConfidence,
      qualityScore: cleaned.qualityScore,
      suppressedNoise: cleaned.suppressedNoise,
      uncertainSpans: cleaned.uncertainSpans,
      mediaStartSec: null,
      mediaEndSec: null,
      width: null,
      height: null,
      textBoxes: [],
    };
  });
}

function splitLongTextIntoPages(text: string, targetChars: number): string[] {
  if (!text) return [''];
  if (text.includes('\f')) {
    return text.split('\f').map((s) => s.trim()).filter(Boolean);
  }
  if (text.length <= targetChars) return [text];
  const paragraphs = text.split(/\n{2,}/);
  const pages: string[] = [];
  let buf = '';
  for (const para of paragraphs) {
    if (buf.length + para.length > targetChars && buf.length > 0) {
      pages.push(buf.trim());
      buf = para;
    } else {
      buf += (buf ? '\n\n' : '') + para;
    }
  }
  if (buf.trim()) pages.push(buf.trim());
  return pages.length > 0 ? pages : [text];
}

export function locateQuoteBBox(
  quote: string,
  textBoxes: TextBox[]
): { x: number; y: number; w: number; h: number } | null {
  if (!quote || textBoxes.length === 0) return null;
  const tokens = quote
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3)
    .slice(0, 8);
  if (tokens.length === 0) return null;

  const matched = textBoxes.filter((box) => {
    const bt = box.text.toLowerCase();
    return tokens.some((tk) => bt.includes(tk));
  });
  if (matched.length === 0) return null;

  const sorted = [...matched].sort((a, b) => a.y - b.y);
  let bestCluster = [sorted[0]];
  let current = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].y - sorted[i - 1].y <= 0.08) {
      current.push(sorted[i]);
    } else {
      if (current.length > bestCluster.length) bestCluster = current;
      current = [sorted[i]];
    }
  }
  if (current.length > bestCluster.length) bestCluster = current;

  const minX = Math.min(...bestCluster.map((b) => b.x));
  const minY = Math.min(...bestCluster.map((b) => b.y));
  const maxX = Math.max(...bestCluster.map((b) => b.x + b.w));
  const maxY = Math.max(...bestCluster.map((b) => b.y + b.h));
  return {
    x: Math.max(0, minX - 0.006),
    y: Math.max(0, minY - 0.004),
    w: Math.min(1 - Math.max(0, minX - 0.006), maxX - minX + 0.012),
    h: Math.min(1 - Math.max(0, minY - 0.004), maxY - minY + 0.008),
  };
}

/**
 * Heading- and semantic-boundary-aware chunking preserving table context, exceptions, and negations.
 */
export function buildSemanticChunks(
  pages: ExtractedPage[],
  options: { targetMaxChars?: number; minMergeChars?: number } = {}
): ChunkDraft[] {
  const targetMaxChars = options.targetMaxChars ?? 1400;
  const minMergeChars = options.minMergeChars ?? 240;
  const chunks: ChunkDraft[] = [];
  let globalIdx = 0;

  for (const page of pages) {
    const text = page.cleanedText || page.rawText;
    if (!text.trim()) continue;

    // Split on Markdown headings, numbered sections, steps, clauses, or blank lines
    const blocks = text.split(
      /\n(?=(?:#{1,3}\s|Section|Step|Clause|Article|Appendix|Schedule|Note|Table|\d+\.\d*\.?\s)|\n)/i
    );
    const merged: string[] = [];

    for (const block of blocks) {
      const trimmed = block.trim();
      if (!trimmed) continue;

      if (
        merged.length > 0 &&
        /^(provided\s+that|subject\s+to|except\s+where|exception:|notwithstanding|however,|warning:|important:|caution:)/i.test(
          trimmed
        )
      ) {
        merged[merged.length - 1] += '\n' + trimmed;
      } else if (
        merged.length > 0 &&
        merged[merged.length - 1].length < minMergeChars &&
        merged[merged.length - 1].length + trimmed.length <= targetMaxChars
      ) {
        merged[merged.length - 1] += '\n\n' + trimmed;
      } else if (trimmed.length > targetMaxChars) {
        // Soft split overly long paragraphs at sentence boundaries with small overlap
        const sentences = trimmed.match(/[^.!?]+[.!?]*\s*/g) || [trimmed];
        let buf = '';
        for (const sent of sentences) {
          if (buf.length + sent.length > targetMaxChars && buf.trim()) {
            merged.push(buf.trim());
            const tail = buf.trim().slice(-140);
            buf = `${tail} ${sent}`;
          } else {
            buf += sent;
          }
        }
        if (buf.trim()) merged.push(buf.trim());
      } else {
        merged.push(trimmed);
      }
    }

    let cursor = 0;
    let activeHeading = page.sectionPath || `Page ${page.pageNumber}`;
    for (const piece of merged) {
      const start = text.indexOf(piece, cursor);
      const safeStart = start >= 0 ? start : cursor;
      const safeEnd = safeStart + piece.length;
      cursor = Math.max(cursor, Math.min(safeEnd, text.length));

      const headingMatch = piece.match(
        /^(?:#{1,3}\s+)?((?:Section|Step|Clause|Article|Appendix|Schedule|Sheet:|Table)\s+[A-Za-z0-9.() -]{1,40}|\d+(?:\.\d+){0,2}\s+[A-Za-z][^\n]{0,40})/i
      );
      if (headingMatch) {
        activeHeading = headingMatch[1].trim().replace(/\s+/g, ' ');
      }
      const sectionRef = page.sheetName ? `${page.sheetName} · ${activeHeading}` : activeHeading;
      const bbox = locateQuoteBBox(piece.slice(0, 140), page.textBoxes);

      chunks.push({
        pageNumber: page.pageNumber,
        chunkIndex: globalIdx++,
        sheetName: page.sheetName,
        sectionPath: page.sectionPath || sectionRef,
        sectionRef,
        rawExcerpt: page.rawText.slice(safeStart, safeEnd) || piece,
        cleanedExcerpt: piece,
        startOffset: safeStart,
        endOffset: safeEnd,
        bbox,
        mediaStartSec: page.mediaStartSec,
        mediaEndSec: page.mediaEndSec,
        hasException: /\b(provided\s+that|subject\s+to|notwithstanding|except|unless|warning|caution|override)\b/i.test(piece),
        hasNegation: /\b(not|never|no|neither|nor|without|do\s+not|cannot|forbidden|prohibited|disabled)\b/i.test(piece),
      });
    }
  }

  return chunks;
}
