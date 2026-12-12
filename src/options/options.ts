import { speakWord } from '../content/audio';
import {
  buildAnkiTsvExport,
  buildCsvExport,
  isSafeHttpUrl,
} from '../shared/security';
import {
  formatNextReviewLabel,
  getDueVocabItems,
  getVocabStats,
  reviewVocabSrs,
} from '../shared/srs';
import {
  clearTranslationCache,
  getSavedVocab,
  getSettings,
  saveSettings,
  toggleSavedVocab,
  updateSavedVocabItem,
} from '../shared/storage';
import {
  HfModelId,
  HfModelStatus,
  RuntimeMessage,
  SavedVocabItem,
  SrsRating,
} from '../shared/types';

const SVG_SPEAKER = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`;
const SVG_TRASH = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>`;

// Elements
const saveMsg = document.getElementById('saveMsg') as HTMLSpanElement;
const statDue = document.getElementById('statDue') as HTMLDivElement;
const statTotal = document.getElementById('statTotal') as HTMLDivElement;
const statMastered = document.getElementById('statMastered') as HTMLDivElement;
const vocabCount = document.getElementById('vocabCount') as HTMLSpanElement;
const vocabCountTab = document.getElementById('vocabCountTab') as HTMLSpanElement;
const vocabListEl = document.getElementById('vocabList') as HTMLDivElement;
const vocabSearchEl = document.getElementById('vocabSearch') as HTMLInputElement;
const flashcardContainer = document.getElementById('flashcardContainer') as HTMLDivElement;
const blindListenToggle = document.getElementById('blindListenToggle') as HTMLInputElement;
const practiceAllBtn = document.getElementById('practiceAllBtn') as HTMLButtonElement;

const exportCsvBtn = document.getElementById('exportCsvBtn') as HTMLButtonElement;
const exportAnkiBtn = document.getElementById('exportAnkiBtn') as HTMLButtonElement;
const exportVocabBtn = document.getElementById('exportVocabBtn') as HTMLButtonElement;

const hfModelEl = document.getElementById('hfModel') as HTMLSelectElement;
const hfStatusText = document.getElementById('hfStatusText') as HTMLDivElement;
const hfProgressBar = document.getElementById('hfProgressBar') as HTMLDivElement;
const preloadHfBtn = document.getElementById('preloadHfBtn') as HTMLButtonElement;
const autoSpeakEl = document.getElementById('autoSpeak') as HTMLInputElement;
const recordSourceUrlEl = document.getElementById('recordSourceUrl') as HTMLInputElement;
const dailyReviewBadgeEl = document.getElementById('dailyReviewBadge') as HTMLInputElement;
const blacklistEl = document.getElementById('blacklist') as HTMLTextAreaElement;
const saveBtn = document.getElementById('saveBtn') as HTMLButtonElement;
const clearCacheBtn = document.getElementById('clearCacheBtn') as HTMLButtonElement;

// Study state
let allVocab: SavedVocabItem[] = [];
let studyQueue: SavedVocabItem[] = [];
let studyIndex = 0;
let cardRevealed = false;
let activeTab: 'study' | 'vocab' | 'settings' = 'study';

function flashMessage(msg: string, isError = false): void {
  saveMsg.textContent = msg;
  saveMsg.style.color = isError ? '#b24b26' : '#2e6f5e';
  window.setTimeout(() => {
    if (saveMsg.textContent === msg) saveMsg.textContent = '';
  }, 3000);
}

// --- Tabs ---
document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab as 'study' | 'vocab' | 'settings';
    if (!target) return;
    activeTab = target;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${target}`));
  });
});

// --- Flashcard Study Room ---
function maskTargetWord(sentence: string, word: string): string {
  const escaped = word.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!escaped) return sentence;
  return sentence.replace(new RegExp(`\\b${escaped}\\w*\\b`, 'gi'), '_____');
}

function rebuildStudyQueue(practiceAll = false): void {
  studyQueue = practiceAll ? [...allVocab] : getDueVocabItems(allVocab);
  studyIndex = 0;
  cardRevealed = false;
  renderFlashcard();
}

function renderFlashcard(): void {
  const stats = getVocabStats(allVocab);
  statDue.textContent = String(stats.due);
  statTotal.textContent = String(stats.total);
  statMastered.textContent = String(stats.mastered);

  flashcardContainer.textContent = '';

  if (allVocab.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'flashcard-stage';
    empty.style.alignItems = 'center';
    empty.style.justifyContent = 'center';
    empty.style.textAlign = 'center';
    const title = document.createElement('div');
    title.style.fontSize = '17px';
    title.style.fontWeight = '800';
    title.textContent = '目前還沒有收藏的單字';
    const sub = document.createElement('div');
    sub.className = 'field-desc';
    sub.textContent = '在任意英文網頁反白單字並點擊卡片右下角的「收藏」，就會自動加入你的專屬複習佇列。';
    empty.append(title, sub);
    flashcardContainer.appendChild(empty);
    return;
  }

  if (studyIndex >= studyQueue.length) {
    const done = document.createElement('div');
    done.className = 'flashcard-stage';
    done.style.alignItems = 'center';
    done.style.justifyContent = 'center';
    done.style.textAlign = 'center';
    const title = document.createElement('div');
    title.style.fontSize = '19px';
    title.style.fontWeight = '800';
    title.style.color = '#2e6f5e';
    title.textContent = '太棒了！今日待複習單字已全部完成';
    const sub = document.createElement('div');
    sub.className = 'field-desc';
    sub.textContent = `目前累計收藏 ${stats.total} 個單字，已達熟練等級 ${stats.mastered} 個。`;
    const againBtn = document.createElement('button');
    againBtn.className = 'btn btn-primary';
    againBtn.textContent = '再練習全部單字一輪';
    againBtn.addEventListener('click', () => rebuildStudyQueue(true));
    done.append(title, sub, againBtn);
    flashcardContainer.appendChild(done);
    return;
  }

  const item = studyQueue[studyIndex];
  const stage = document.createElement('div');
  stage.className = 'flashcard-stage';

  // Top progress row
  const top = document.createElement('div');
  top.className = 'fc-top';
  const progressLabel = document.createElement('span');
  progressLabel.textContent = `進度 ${studyIndex + 1} / ${studyQueue.length} · 熟練度 Lv.${item.srs?.level ?? 0}/5`;
  const speakBtn = document.createElement('button');
  speakBtn.className = 'btn btn-secondary icon-btn';
  speakBtn.innerHTML = `${SVG_SPEAKER}<span>發音 (R)</span>`;
  speakBtn.addEventListener('click', () => void speakWord(item.word, 'us', item.audioUs));
  top.append(progressLabel, speakBtn);
  stage.appendChild(top);

  // Word front
  const front = document.createElement('div');
  const wordEl = document.createElement('div');
  wordEl.className = 'fc-word';
  wordEl.textContent = blindListenToggle.checked && !cardRevealed ? '•••（點擊發音盲聽）' : item.word;
  front.appendChild(wordEl);

  if (item.phonetic && (!blindListenToggle.checked || cardRevealed)) {
    const phEl = document.createElement('div');
    phEl.className = 'fc-phonetic';
    phEl.textContent = item.phonetic;
    front.appendChild(phEl);
  }
  stage.appendChild(front);

  // Context hint
  const contextText = item.contextSentence || item.exampleEn;
  if (contextText) {
    const ctxEl = document.createElement('div');
    ctxEl.className = 'fc-context';
    ctxEl.textContent = cardRevealed ? contextText : maskTargetWord(contextText, item.word);
    stage.appendChild(ctxEl);
  }

  if (!cardRevealed) {
    const revealBtn = document.createElement('button');
    revealBtn.className = 'btn btn-primary';
    revealBtn.style.marginTop = 'auto';
    revealBtn.textContent = '顯示答案 (Space)';
    revealBtn.addEventListener('click', () => {
      cardRevealed = true;
      renderFlashcard();
    });
    stage.appendChild(revealBtn);
  } else {
    const ans = document.createElement('div');
    ans.className = 'fc-answer';

    const zhEl = document.createElement('div');
    zhEl.className = 'fc-zh';
    zhEl.textContent = `${item.partOfSpeech ? `[${item.partOfSpeech}] ` : ''}${item.translation}`;
    ans.appendChild(zhEl);

    if (item.exampleZh) {
      const exZh = document.createElement('div');
      exZh.className = 'field-desc';
      exZh.style.fontSize = '13.5px';
      exZh.textContent = item.exampleZh;
      ans.appendChild(exZh);
    }

    if (item.sourceUrl && isSafeHttpUrl(item.sourceUrl)) {
      const link = document.createElement('a');
      link.className = 'vocab-source';
      link.href = item.sourceUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = `來源頁面：${item.sourceTitle || item.sourceUrl}`;
      ans.appendChild(link);
    }

    const ratings = document.createElement('div');
    ratings.className = 'fc-ratings';
    const options: Array<{ rating: SrsRating; cls: string; title: string; sub: string }> = [
      { rating: 1, cls: 'r1', title: '1 忘記了', sub: '10 分鐘後' },
      { rating: 2, cls: 'r2', title: '2 有點模糊', sub: '縮短間隔' },
      { rating: 3, cls: 'r3', title: '3 想起來了', sub: '標準記憶曲線' },
      { rating: 4, cls: 'r4', title: '4 非常熟練', sub: '加速拉長' },
    ];
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.className = `rate-btn ${opt.cls}`;
      const t = document.createElement('span');
      t.textContent = opt.title;
      const s = document.createElement('span');
      s.className = 'rate-sub';
      s.textContent = opt.sub;
      btn.append(t, s);
      btn.addEventListener('click', () => void submitFlashcardRating(opt.rating));
      ratings.appendChild(btn);
    }
    ans.appendChild(ratings);
    stage.appendChild(ans);
  }

  flashcardContainer.appendChild(stage);
  if (blindListenToggle.checked && !cardRevealed) {
    void speakWord(item.word, 'us', item.audioUs);
  }
}

async function submitFlashcardRating(rating: SrsRating): Promise<void> {
  const item = studyQueue[studyIndex];
  if (!item) return;
  const nextSrs = reviewVocabSrs(item.srs, rating);
  const updatedItem: SavedVocabItem = { ...item, srs: nextSrs };
  allVocab = await updateSavedVocabItem(updatedItem);

  if (rating === 1) {
    // 忘記了：放回本輪佇列尾端重考一次
    studyQueue.push(updatedItem);
  }
  studyIndex += 1;
  cardRevealed = false;
  renderFlashcard();
  renderVocabList();
  chrome.runtime.sendMessage({ type: 'UPDATE_REVIEW_BADGE' } satisfies RuntimeMessage).catch(() => {});
}

// Keyboard shortcuts for study room
document.addEventListener('keydown', (e) => {
  if (activeTab !== 'study') return;
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  const item = studyQueue[studyIndex];
  if (!item) return;

  if (e.code === 'Space' && !cardRevealed) {
    e.preventDefault();
    cardRevealed = true;
    renderFlashcard();
  } else if (e.key.toLowerCase() === 'r') {
    e.preventDefault();
    void speakWord(item.word, 'us', item.audioUs);
  } else if (cardRevealed && ['1', '2', '3', '4'].includes(e.key)) {
    e.preventDefault();
    void submitFlashcardRating(Number(e.key) as SrsRating);
  }
});

blindListenToggle.addEventListener('change', () => renderFlashcard());
practiceAllBtn.addEventListener('click', () => rebuildStudyQueue(true));

// --- Saved Vocab List (Safe DOM rendering, zero innerHTML XSS) ---
function renderVocabList(): void {
  vocabCount.textContent = String(allVocab.length);
  vocabCountTab.textContent = String(allVocab.length);
  const q = vocabSearchEl.value.trim().toLowerCase();
  const filtered = q
    ? allVocab.filter(
        (v) =>
          v.word.toLowerCase().includes(q) ||
          v.translation.toLowerCase().includes(q) ||
          (v.exampleEn || '').toLowerCase().includes(q)
      )
    : allVocab;

  vocabListEl.textContent = '';
  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'field-desc';
    empty.textContent =
      allVocab.length === 0
        ? '尚未收藏任何單字，在網頁反白英文單字並點擊「收藏」即可加入這裡。'
        : '找不到符合條件的單字。';
    vocabListEl.appendChild(empty);
    return;
  }

  for (const item of filtered) {
    const row = document.createElement('div');
    row.className = 'vocab-item';

    const left = document.createElement('div');
    const wordLine = document.createElement('div');
    wordLine.className = 'vocab-word';

    const wordSpan = document.createElement('span');
    wordSpan.textContent = item.word;
    wordLine.appendChild(wordSpan);

    if (item.phonetic) {
      const phSpan = document.createElement('span');
      phSpan.className = 'vocab-phonetic';
      phSpan.textContent = item.phonetic;
      wordLine.appendChild(phSpan);
    }

    const level = item.srs?.level ?? 0;
    const srsPill = document.createElement('span');
    srsPill.className = `srs-pill ${level >= 4 ? 'mastered' : ''}`;
    srsPill.textContent = `Lv.${level} · ${formatNextReviewLabel(item.srs?.nextReviewAt ?? item.savedAt)}`;
    wordLine.appendChild(srsPill);
    left.appendChild(wordLine);

    const zhDiv = document.createElement('div');
    zhDiv.className = 'vocab-zh';
    zhDiv.textContent = `${item.partOfSpeech ? `[${item.partOfSpeech}] ` : ''}${item.translation}`;
    left.appendChild(zhDiv);

    if (item.exampleEn || item.contextSentence) {
      const exDiv = document.createElement('div');
      exDiv.className = 'vocab-ex';
      exDiv.textContent = item.exampleEn
        ? `“${item.exampleEn}”${item.exampleZh ? ` — ${item.exampleZh}` : ''}`
        : `語境：「${item.contextSentence}」`;
      left.appendChild(exDiv);
    }

    if (item.sourceUrl && isSafeHttpUrl(item.sourceUrl)) {
      const link = document.createElement('a');
      link.className = 'vocab-source';
      link.href = item.sourceUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = `來源：${item.sourceTitle || item.sourceUrl}`;
      left.appendChild(link);
    }

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '6px';
    actions.style.flexShrink = '0';

    const spkBtn = document.createElement('button');
    spkBtn.className = 'btn btn-secondary icon-btn';
    spkBtn.title = '朗讀（真人 MP3 優先）';
    spkBtn.innerHTML = SVG_SPEAKER;
    spkBtn.addEventListener('click', () => void speakWord(item.word, 'us', item.audioUs));

    const delBtn = document.createElement('button');
    delBtn.className = 'btn btn-secondary icon-btn';
    delBtn.title = '移除';
    delBtn.innerHTML = SVG_TRASH;
    delBtn.addEventListener('click', async () => {
      const { list } = await toggleSavedVocab(item);
      allVocab = list;
      renderVocabList();
      rebuildStudyQueue(false);
      chrome.runtime.sendMessage({ type: 'UPDATE_REVIEW_BADGE' } satisfies RuntimeMessage).catch(() => {});
    });

    actions.append(spkBtn, delBtn);
    row.append(left, actions);
    vocabListEl.appendChild(row);
  }
}

vocabSearchEl.addEventListener('input', () => renderVocabList());

// --- Exports (Never include sync credentials) ---
function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

exportCsvBtn.addEventListener('click', () => {
  const date = new Date().toISOString().slice(0, 10);
  downloadTextFile(`transmao-vocab-${date}.csv`, buildCsvExport(allVocab), 'text/csv;charset=utf-8');
  flashMessage('已匯出 CSV 檔案');
});

exportAnkiBtn.addEventListener('click', () => {
  const date = new Date().toISOString().slice(0, 10);
  downloadTextFile(`transmao-anki-${date}.tsv`, buildAnkiTsvExport(allVocab), 'text/tab-separated-values;charset=utf-8');
  flashMessage('已匯出 Anki TSV 檔案');
});

exportVocabBtn.addEventListener('click', () => {
  const date = new Date().toISOString().slice(0, 10);
  downloadTextFile(`transmao-vocab-${date}.json`, JSON.stringify(allVocab, null, 2), 'application/json');
  flashMessage('已匯出 JSON 檔案');
});

// --- HF Local Model & General Settings ---
async function pollHfStatus(): Promise<void> {
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'HF_STATUS' } satisfies RuntimeMessage)) as {
      ok: boolean;
      status?: HfModelStatus;
    };
    if (res?.ok && res.status) {
      const st = res.status;
      hfProgressBar.style.width = `${st.progress}%`;
      if (st.ready) {
        hfStatusText.textContent = `模型已就緒：${st.modelId} (100%)`;
      } else if (st.loading) {
        hfStatusText.textContent = `正在載入模型 ${st.modelId}... (${st.progress}%)`;
      } else if (st.error) {
        hfStatusText.textContent = `模型載入失敗：${st.error}`;
      }
    }
  } catch {
    // 忽略查詢錯誤
  }
}

saveBtn.addEventListener('click', async () => {
  const domains = blacklistEl.value
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  await saveSettings({
    hfModel: hfModelEl.value as HfModelId,
    autoSpeak: autoSpeakEl.checked,
    recordSourceUrl: recordSourceUrlEl.checked,
    dailyReviewBadge: dailyReviewBadgeEl.checked,
    blacklistDomains: domains,
  });
  chrome.runtime.sendMessage({ type: 'UPDATE_REVIEW_BADGE' } satisfies RuntimeMessage).catch(() => {});
  flashMessage('設定已儲存');
});

clearCacheBtn.addEventListener('click', async () => {
  await clearTranslationCache();
  flashMessage('已清除本地翻譯快取');
});

preloadHfBtn.addEventListener('click', async () => {
  const modelId = hfModelEl.value as HfModelId;
  await saveSettings({ hfModel: modelId });
  preloadHfBtn.disabled = true;
  hfStatusText.textContent = `正在啟動並下載 ${modelId}...`;

  const timer = window.setInterval(() => void pollHfStatus(), 800);
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'HF_PRELOAD',
      modelId,
    } satisfies RuntimeMessage)) as { ok: boolean; error?: string };
    if (res?.ok) {
      hfProgressBar.style.width = '100%';
      hfStatusText.textContent = `本地模型 ${modelId} 載入完成，現在可於離線模式使用`;
    } else {
      hfStatusText.textContent = `載入失敗：${res?.error || '未知錯誤'}`;
    }
  } catch (err) {
    hfStatusText.textContent = `載入失敗：${String(err)}`;
  } finally {
    window.clearInterval(timer);
    preloadHfBtn.disabled = false;
  }
});

// --- Init ---
async function init(): Promise<void> {
  const [settings, vocab] = await Promise.all([getSettings(), getSavedVocab()]);

  allVocab = vocab;
  hfModelEl.value = settings.hfModel;
  autoSpeakEl.checked = settings.autoSpeak;
  recordSourceUrlEl.checked = settings.recordSourceUrl;
  dailyReviewBadgeEl.checked = settings.dailyReviewBadge;
  blacklistEl.value = settings.blacklistDomains.join('\n');

  renderVocabList();
  rebuildStudyQueue(false);
  await pollHfStatus();
}

void init();
