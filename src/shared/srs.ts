import { SavedVocabItem, SrsRating, SrsState } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
const TEN_MIN_MS = 10 * 60 * 1000;

export function createDefaultSrsState(now = Date.now()): SrsState {
  return {
    level: 0,
    reps: 0,
    easeFactor: 2.5,
    intervalDays: 0,
    nextReviewAt: now,
    lookupCount: 1,
  };
}

/**
 * 向後相容遷移：補齊 v0.1.0 舊單字資料缺少的 updatedAt 與 srs 狀態
 */
export function normalizeVocabItem(item: SavedVocabItem): SavedVocabItem {
  const savedAt = typeof item.savedAt === 'number' ? item.savedAt : Date.now();
  const srs: SrsState = item.srs
    ? {
        level: Math.max(0, Math.min(5, Math.round(item.srs.level ?? 0))),
        reps: Math.max(0, Math.round(item.srs.reps ?? 0)),
        easeFactor: Math.max(1.3, Number(item.srs.easeFactor ?? 2.5)),
        intervalDays: Math.max(0, Math.round(item.srs.intervalDays ?? 0)),
        nextReviewAt: typeof item.srs.nextReviewAt === 'number' ? item.srs.nextReviewAt : savedAt,
        lastReviewedAt: item.srs.lastReviewedAt,
        lookupCount: Math.max(1, Math.round(item.srs.lookupCount ?? 1)),
      }
    : createDefaultSrsState(savedAt);

  return {
    ...item,
    savedAt,
    updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : savedAt,
    srs,
  };
}

/**
 * 簡化版 SM-2 間隔重複演算法
 * - 1 (Again / 忘記了): 重置連續答對次數，10 分鐘後重考
 * - 2 (Hard / 有點模糊): 微幅增加間隔 (x1.2)，降低難易度係數
 * - 3 (Good / 想起來了): 1 天 → 6 天 → interval * easeFactor
 * - 4 (Easy / 非常熟練): 加速拉長間隔 (x1.3)，提高難易度係數
 */
export function reviewVocabSrs(
  prevState: SrsState | undefined,
  rating: SrsRating,
  now = Date.now()
): SrsState {
  const cur = prevState ?? createDefaultSrsState(now);
  let { level, reps, easeFactor, intervalDays } = cur;

  if (rating === 1) {
    reps = 0;
    intervalDays = 0;
    level = Math.max(0, level - 1);
    easeFactor = Math.max(1.3, Number((easeFactor - 0.2).toFixed(2)));
    return {
      ...cur,
      level,
      reps,
      easeFactor,
      intervalDays,
      nextReviewAt: now + TEN_MIN_MS,
      lastReviewedAt: now,
    };
  }

  if (rating === 2) {
    reps = Math.max(1, reps);
    intervalDays = Math.max(1, Math.round((intervalDays || 1) * 1.2));
    easeFactor = Math.max(1.3, Number((easeFactor - 0.15).toFixed(2)));
    level = Math.min(5, Math.max(1, level));
  } else if (rating === 3) {
    reps += 1;
    if (reps === 1) intervalDays = 1;
    else if (reps === 2) intervalDays = 6;
    else intervalDays = Math.max(1, Math.round(intervalDays * easeFactor));
    level = Math.min(5, level + 1);
  } else {
    // rating === 4 (Easy)
    reps += 1;
    if (reps === 1) intervalDays = 4;
    else intervalDays = Math.max(4, Math.round((intervalDays || 4) * easeFactor * 1.3));
    easeFactor = Math.min(3.2, Number((easeFactor + 0.15).toFixed(2)));
    level = Math.min(5, level + 2);
  }

  return {
    ...cur,
    level,
    reps,
    easeFactor,
    intervalDays,
    nextReviewAt: now + intervalDays * DAY_MS,
    lastReviewedAt: now,
  };
}

export function isVocabDue(item: SavedVocabItem, now = Date.now()): boolean {
  const normalized = normalizeVocabItem(item);
  return (normalized.srs?.nextReviewAt ?? 0) <= now;
}

export function getDueVocabItems(items: SavedVocabItem[], now = Date.now()): SavedVocabItem[] {
  return items
    .map(normalizeVocabItem)
    .filter((item) => isVocabDue(item, now))
    .sort((a, b) => (a.srs?.nextReviewAt ?? 0) - (b.srs?.nextReviewAt ?? 0));
}

export function getVocabStats(items: SavedVocabItem[], now = Date.now()): {
  total: number;
  due: number;
  mastered: number;
  learning: number;
} {
  let due = 0;
  let mastered = 0;
  for (const raw of items) {
    const item = normalizeVocabItem(raw);
    const level = item.srs?.level ?? 0;
    if (level >= 4) mastered++;
    if (isVocabDue(item, now)) due++;
  }
  return {
    total: items.length,
    due,
    mastered,
    learning: Math.max(0, items.length - mastered),
  };
}

export function formatNextReviewLabel(nextReviewAt: number, now = Date.now()): string {
  const diffMs = nextReviewAt - now;
  if (diffMs <= 0) return '今日待複習';
  const diffHours = Math.ceil(diffMs / (60 * 60 * 1000));
  if (diffHours < 24) return `${diffHours} 小時後`;
  const diffDays = Math.ceil(diffMs / DAY_MS);
  return `${diffDays} 天後`;
}
