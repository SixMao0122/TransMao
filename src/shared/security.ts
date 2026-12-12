import { SavedVocabItem } from './types';

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * 防試算表公式注入 (CSV / TSV Formula Injection)
 * 凡是以 =, +, -, @, \t, \r 開頭的欄位值，前置單引號強制視為純文字。
 */
export function sanitizeSpreadsheetCell(value: string | undefined | null): string {
  if (!value) return '';
  const cleaned = String(value).replace(/\r\n/g, '\n').trim();
  if (!cleaned) return '';
  return FORMULA_PREFIX_RE.test(cleaned) ? `'${cleaned}` : cleaned;
}

/**
 * 來源網址自動去敏
 * 僅允許 http/https，並自動剝除 Query String (?token=...) 與 Hash (#...)，保護隱私。
 */
export function sanitizeSourceUrl(rawUrl: string | undefined | null): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return undefined;
  }
}

/**
 * 安全外部連結協定檢查（封鎖 javascript: / data: 等 XSS 攻擊）
 */
export function isSafeHttpUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function escapeCsvCell(raw: string): string {
  const safe = sanitizeSpreadsheetCell(raw);
  if (/[",\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * 產生帶 UTF-8 BOM 的安全 CSV（Excel / Google Sheets 開啟繁體中文絕不亂碼，且已防公式注入）
 */
export function buildCsvExport(items: SavedVocabItem[]): string {
  const header = [
    'word',
    'phonetic',
    'partOfSpeech',
    'translation',
    'exampleEn',
    'exampleZh',
    'contextSentence',
    'sourceUrl',
    'srsLevel',
    'nextReviewAt',
    'savedAt',
  ];

  const rows = items.map((item) => {
    const nextReview = item.srs?.nextReviewAt
      ? new Date(item.srs.nextReviewAt).toISOString().slice(0, 10)
      : '';
    return [
      item.word,
      item.phonetic ?? '',
      item.partOfSpeech ?? '',
      item.translation,
      item.exampleEn ?? '',
      item.exampleZh ?? '',
      item.contextSentence ?? '',
      item.sourceUrl ?? '',
      String(item.srs?.level ?? 0),
      nextReview,
      new Date(item.savedAt).toISOString().slice(0, 10),
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return `\uFEFF${header.join(',')}\r\n${rows.join('\r\n')}`;
}

/**
 * 產生 Anki 通用匯入 TSV（Tab 分隔：正面 | 背面 | 標籤），所有欄位經公式注入與換行消毒
 */
export function buildAnkiTsvExport(items: SavedVocabItem[]): string {
  const cleanField = (s: string) =>
    sanitizeSpreadsheetCell(s)
      .replace(/\t/g, ' ')
      .replace(/\n/g, ' ');

  return items
    .map((item) => {
      const frontParts = [cleanField(item.word)];
      if (item.phonetic) frontParts.push(cleanField(item.phonetic));
      const front = frontParts.join(' ');

      const backParts: string[] = [];
      const posPrefix = item.partOfSpeech ? `[${cleanField(item.partOfSpeech)}] ` : '';
      backParts.push(`${posPrefix}${cleanField(item.translation)}`);
      if (item.exampleEn) {
        backParts.push(`Ex: ${cleanField(item.exampleEn)}`);
        if (item.exampleZh) backParts.push(cleanField(item.exampleZh));
      } else if (item.contextSentence) {
        backParts.push(`Context: ${cleanField(item.contextSentence)}`);
      }

      return `${front}\t${backParts.join(' | ')}\tTransMao`;
    })
    .join('\n');
}
