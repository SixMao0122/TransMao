export type TranslationEngineMode = 'auto' | 'google' | 'mymemory' | 'hf-local';
export type DisplayMode = 'bilingual' | 'replace';
export type SelectionTriggerMode = 'icon' | 'instant';
export type HfModelId = 'Xenova/opus-mt-en-zh' | 'Xenova/nllb-200-distilled-600M';

export interface UserSettings {
  engine: TranslationEngineMode;
  hfModel: HfModelId;
  displayMode: DisplayMode;
  selectionEnabled: boolean;
  selectionTrigger: SelectionTriggerMode;
  autoSpeak: boolean;
  recordSourceUrl: boolean;
  dailyReviewBadge: boolean;
  blacklistDomains: string[];
}

export const DEFAULT_SETTINGS: UserSettings = {
  engine: 'auto',
  hfModel: 'Xenova/opus-mt-en-zh',
  displayMode: 'bilingual',
  selectionEnabled: true,
  selectionTrigger: 'icon',
  autoSpeak: false,
  recordSourceUrl: true,
  dailyReviewBadge: true,
  blacklistDomains: [],
};

export interface DictionaryExample {
  en: string;
  zh: string;
}

export interface DictionaryMeaning {
  partOfSpeech: string;
  partOfSpeechZh: string;
  definitions: Array<{
    en: string;
    zh: string;
    example?: DictionaryExample;
  }>;
}

export interface DictionaryResult {
  word: string;
  translation: string;
  phonetic?: string;
  audioUs?: string;
  audioUk?: string;
  meanings: DictionaryMeaning[];
  engineUsed: string;
  isPhrase: boolean;
}

export type SrsRating = 1 | 2 | 3 | 4;

export interface SrsState {
  level: number;          // 0 ~ 5
  reps: number;           // 連續答對次數
  easeFactor: number;     // 預設 2.5，最低 1.3
  intervalDays: number;   // 當前複習間隔天數
  nextReviewAt: number;   // 下次建議複習時間戳 (ms)
  lastReviewedAt?: number;
  lookupCount: number;    // 累計查詢次數
}

export interface SavedVocabItem {
  word: string;
  translation: string;
  phonetic?: string;
  partOfSpeech?: string;
  audioUs?: string;
  audioUk?: string;
  exampleEn?: string;
  exampleZh?: string;
  contextSentence?: string;
  sourceUrl?: string;
  sourceTitle?: string;
  savedAt: number;
  updatedAt?: number;
  srs?: SrsState;
}

export interface TranslationBatchResponse {
  ok: boolean;
  translations?: string[];
  engineUsed?: string;
  error?: string;
}

export interface DictionaryLookupResponse {
  ok: boolean;
  data?: DictionaryResult;
  error?: string;
}

export interface PageTranslationState {
  active: boolean;
  translating: boolean;
  translatedCount: number;
  totalCount: number;
  engineUsed: string;
  lastError?: string;
}

export interface HfModelStatus {
  ready: boolean;
  loading: boolean;
  progress: number;
  modelId: HfModelId;
  error?: string;
}

export type RuntimeMessage =
  | { type: 'TRANSLATE_BATCH'; texts: string[]; engine?: TranslationEngineMode }
  | { type: 'LOOKUP_WORD'; text: string; engine?: TranslationEngineMode }
  | { type: 'TOGGLE_PAGE_TRANSLATE'; displayMode?: DisplayMode }
  | { type: 'GET_PAGE_STATE' }
  | { type: 'SETTINGS_UPDATED'; settings: UserSettings }
  | { type: 'HF_PING'; target: 'offscreen' }
  | { type: 'HF_TRANSLATE'; target?: 'offscreen'; texts: string[]; modelId: HfModelId }
  | { type: 'HF_PRELOAD'; target?: 'offscreen'; modelId: HfModelId }
  | { type: 'HF_STATUS'; target?: 'offscreen' }
  | { type: 'UPDATE_REVIEW_BADGE' };
