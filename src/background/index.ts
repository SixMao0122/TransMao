import { lookupDictionary, translateBatchWithFailover } from '../shared/engines';
import { getDueVocabItems } from '../shared/srs';
import {
  getCachedTranslations,
  getSavedVocab,
  getSettings,
  setCachedTranslations,
} from '../shared/storage';
import { HfModelId, RuntimeMessage, TranslationEngineMode } from '../shared/types';

const OFFSCREEN_URL = 'offscreen.html';
const REVIEW_ALARM_NAME = 'transmao-review-check';
let creatingOffscreenPromise: Promise<void> | null = null;

async function ensureOffscreenDocument(): Promise<void> {
  if (!chrome.offscreen) {
    throw new Error('目前瀏覽器不支援 Offscreen Document API');
  }
  if (creatingOffscreenPromise) {
    return creatingOffscreenPromise;
  }

  creatingOffscreenPromise = (async () => {
    const existing = await chrome.offscreen.hasDocument();
    if (!existing) {
      await chrome.offscreen.createDocument({
        url: OFFSCREEN_URL,
        reasons: [chrome.offscreen.Reason.WORKERS],
        justification: '在本地執行 Hugging Face Transformers.js 超小翻譯模型',
      });
    }

    // 等待 Offscreen Document 內的 offscreen.js 腳本完成初始化與監聽註冊
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        const pong = (await chrome.runtime.sendMessage({
          type: 'HF_PING',
          target: 'offscreen',
        } satisfies RuntimeMessage)) as { ok?: boolean };
        if (pong?.ok) return;
      } catch {
        // 尚未就緒，等待 120ms 重試
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    throw new Error('本地模型執行環境啟動逾時');
  })();

  try {
    await creatingOffscreenPromise;
  } finally {
    creatingOffscreenPromise = null;
  }
}

/**
 * MV3 Service Worker 保活輔助函式：
 * 在執行較耗時的本機模型下載或推論期間，每 15 秒輕量觸發一次 runtime API，
 * 避免 Chrome 誤判背景閒置而強制中斷訊息通道。
 */
async function withServiceWorkerKeepAlive<T>(task: () => Promise<T>): Promise<T> {
  const timer = setInterval(() => {
    chrome.runtime.getPlatformInfo().catch(() => {});
  }, 15000);
  try {
    return await task();
  } finally {
    clearInterval(timer);
  }
}

async function translateViaOffscreenHf(texts: string[], modelId: HfModelId): Promise<string[]> {
  return withServiceWorkerKeepAlive(async () => {
    await ensureOffscreenDocument();
    const res = (await chrome.runtime.sendMessage({
      type: 'HF_TRANSLATE',
      target: 'offscreen',
      texts,
      modelId,
    } satisfies RuntimeMessage)) as { ok: boolean; translations?: string[]; error?: string };

    if (!res?.ok || !res.translations) {
      throw new Error(res?.error || 'Hugging Face 本地模型推論失敗');
    }
    return res.translations;
  });
}

async function updateReviewBadge(): Promise<void> {
  try {
    const settings = await getSettings();
    if (!settings.dailyReviewBadge) {
      await chrome.action.setBadgeText({ text: '' });
      return;
    }
    const list = await getSavedVocab();
    const dueCount = getDueVocabItems(list).length;
    await chrome.action.setBadgeBackgroundColor({ color: '#c85a32' });
    await chrome.action.setBadgeText({ text: dueCount > 0 ? (dueCount > 99 ? '99+' : String(dueCount)) : '' });
  } catch {
    // 忽略角標更新錯誤
  }
}

// 安裝或更新時建立清晰直覺的右鍵選單與定時複習檢查
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'transmao-toggle-page',
      title: '譯貓：翻譯為繁體中文 ⇄ 還原英文',
      contexts: ['page'],
    });
    chrome.contextMenus.create({
      id: 'transmao-lookup-selection',
      title: '譯貓：查詢「%s」',
      contexts: ['selection'],
    });
  });
  chrome.alarms?.create(REVIEW_ALARM_NAME, { periodInMinutes: 60 });
  void updateReviewBadge();
});

chrome.runtime.onStartup?.addListener(() => {
  void updateReviewBadge();
});

chrome.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name === REVIEW_ALARM_NAME) {
    void updateReviewBadge();
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === 'transmao-toggle-page') {
    const settings = await getSettings();
    chrome.tabs
      .sendMessage(tab.id, {
        type: 'TOGGLE_PAGE_TRANSLATE',
        displayMode: settings.displayMode,
      } satisfies RuntimeMessage)
      .catch(() => {});
  } else if (info.menuItemId === 'transmao-lookup-selection' && info.selectionText) {
    chrome.tabs
      .sendMessage(tab.id, {
        type: 'LOOKUP_WORD',
        text: info.selectionText,
      } satisfies RuntimeMessage)
      .catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((msg: RuntimeMessage, _sender, sendResponse) => {
  if (msg.type === 'TRANSLATE_BATCH') {
    handleTranslateBatch(msg.texts, msg.engine)
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    return true;
  }

  if (msg.type === 'LOOKUP_WORD') {
    handleLookupWord(msg.text, msg.engine)
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    return true;
  }

  if (msg.type === 'HF_PRELOAD' && msg.target !== 'offscreen') {
    withServiceWorkerKeepAlive(async () => {
      await ensureOffscreenDocument();
      return chrome.runtime.sendMessage({
        type: 'HF_PRELOAD',
        target: 'offscreen',
        modelId: msg.modelId,
      } satisfies RuntimeMessage);
    })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'HF_STATUS' && msg.target !== 'offscreen') {
    const defaultStatus = {
      ready: false,
      loading: false,
      progress: 0,
      modelId: 'Xenova/opus-mt-en-zh',
    };
    if (!chrome.offscreen) {
      sendResponse({ ok: true, status: defaultStatus });
      return false;
    }
    chrome.offscreen
      .hasDocument()
      .then((has) => {
        if (!has) {
          sendResponse({ ok: true, status: defaultStatus });
          return;
        }
        chrome.runtime
          .sendMessage({ type: 'HF_STATUS', target: 'offscreen' } satisfies RuntimeMessage)
          .then((res) => sendResponse(res ?? { ok: true, status: defaultStatus }))
          .catch(() => sendResponse({ ok: true, status: defaultStatus }));
      })
      .catch(() => sendResponse({ ok: true, status: defaultStatus }));
    return true;
  }

  if (msg.type === 'UPDATE_REVIEW_BADGE') {
    updateReviewBadge()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});

function resolveLocalHfFn(
  mode: TranslationEngineMode,
  modelId: HfModelId
): ((batch: string[]) => Promise<string[]>) | undefined {
  if ((mode === 'auto' || mode === 'hf-local') && Boolean(chrome.offscreen)) {
    return (batch: string[]) => translateViaOffscreenHf(batch, modelId);
  }
  return undefined;
}

async function handleTranslateBatch(texts: string[], overrideEngine?: TranslationEngineMode) {
  const settings = await getSettings();
  const mode = overrideEngine ?? settings.engine;

  // 先查詢本地快取，僅翻譯尚未命中的文字
  const cachedMap = await getCachedTranslations(texts);
  const missingIndices: number[] = [];
  const missingTexts: string[] = [];

  texts.forEach((t, idx) => {
    if (!cachedMap[t]) {
      missingIndices.push(idx);
      missingTexts.push(t);
    }
  });

  if (missingTexts.length === 0) {
    return {
      ok: true,
      translations: texts.map((t) => cachedMap[t]),
      engineUsed: '本地快取',
    };
  }

  const localHfFn = resolveLocalHfFn(mode, settings.hfModel);

  const { translations: newlyTranslated, engineUsed } = await translateBatchWithFailover(
    missingTexts,
    mode,
    localHfFn
  );

  const toCache: Record<string, string> = {};
  const finalResults = texts.map((t) => cachedMap[t] ?? '');

  missingIndices.forEach((origIdx, i) => {
    const translated = newlyTranslated[i]?.trim();
    finalResults[origIdx] = translated || texts[origIdx];
    if (translated) {
      toCache[texts[origIdx]] = translated;
    }
  });

  if (Object.keys(toCache).length > 0) {
    await setCachedTranslations(toCache);
  }

  return {
    ok: true,
    translations: finalResults,
    engineUsed,
  };
}

async function handleLookupWord(text: string, overrideEngine?: TranslationEngineMode) {
  const settings = await getSettings();
  const mode = overrideEngine ?? settings.engine;
  const localHfFn = resolveLocalHfFn(mode, settings.hfModel);

  const data = await lookupDictionary(text, mode, localHfFn);
  return { ok: true, data };
}
