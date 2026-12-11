/* Arka plan: Google önbelleği sorgusu, indirme ve tam sayfa yönlendirme koruması. */
'use strict';

const linkDetailsUrl = (docId, link) =>
  `https://docs.google.com/document/d/${encodeURIComponent(docId)}/linkdetails?linkurl=${encodeURIComponent(link)}`;

async function getDocId() {
  const { docId } = await browser.storage.local.get({ docId: XCache.DEFAULT_DOC_ID });
  return (docId || XCache.DEFAULT_DOC_ID).trim();
}

async function queryGoogle(docId, link) {
  const resp = await fetch(linkDetailsUrl(docId, link), { credentials: 'include', cache: 'no-store' });
  const text = await resp.text();
  return { resp, text, parsed: XCache.parseLinkDetails(text) };
}

/** Önbellekte olamayacak bir varyantı sorar: Google canlı çekebiliyorsa sayfa yayında demektir. */
async function liveCheck(docId, link) {
  try {
    const { parsed } = await queryGoogle(docId, XCache.cacheBusterUrl(link));
    if (parsed.kind === 'found') return 'live';
    if (parsed.kind === 'empty') return 'gone';
  } catch (_) { /* yok say */ }
  return 'unknown';
}

async function lookup(input) {
  const candidates = XCache.candidateUrls(input);
  if (!candidates.length) {
    return { status: 'error', code: 'badurl', message: 'Bu geçerli bir web adresi değil (http/https).' };
  }
  const docId = await getDocId();
  const tried = [];
  for (const link of candidates) {
    let resp, text, parsed;
    try {
      ({ resp, text, parsed } = await queryGoogle(docId, link));
    } catch (e) {
      return { status: 'error', code: 'network', message: 'Google\'a bağlanılamadı: ' + e.message };
    }
    if (parsed.kind === 'invalid') {
      const auth = /accounts\.google\.com|ServiceLogin/i.test(resp.url) || [401, 403].includes(resp.status);
      return {
        status: 'error',
        code: auth ? 'auth' : 'invalid',
        httpStatus: resp.status,
        message: auth
          ? 'Google oturumu bulunamadı ya da ayarlardaki belgeye erişiminiz yok. Firefox\'ta Google hesabınıza giriş yapın ve belge ID\'sini kontrol edin.'
          : `Google beklenmeyen bir yanıt döndürdü (HTTP ${resp.status}).`
      };
    }
    tried.push({ link, sonuc: parsed.kind === 'found' ? 'kayit_var' : `bos (kod ${parsed.code})` });
    if (parsed.kind === 'found') {
      const fetchedAt = new Date().toISOString();
      const live = await liveCheck(docId, link);
      return { status: 'found', queried: link, tried, data: parsed.data, raw: text, fetchedAt, live };
    }
  }
  return { status: 'empty', tried };
}

async function download(filename, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  try {
    await browser.downloads.download({ url, filename, saveAs: false, conflictAction: 'uniquify' });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  return true;
}

// İçerik betiğinin "gönderi yok" dediği sekmeler: tabId -> {url, at}
const missingTabs = new Map();

browser.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || typeof msg !== 'object') return undefined;
  if (msg.type === 'lookup') return lookup(msg.url);
  if (msg.type === 'download') return download(msg.filename, msg.content);
  if (msg.type === 'missing' && sender.tab) {
    missingTabs.set(sender.tab.id, { url: msg.url, at: Date.now() });
    return Promise.resolve(true);
  }
  return undefined;
});

browser.tabs.onRemoved.addListener((tabId) => missingTabs.delete(tabId));

// Google'a giden isteği belge sayfasından gelmiş gibi göster (Origin/Referer).
browser.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (details.tabId !== -1) return {};
    const m = details.url.match(/\/document\/d\/([^/]+)\/linkdetails/);
    if (!m) return {};
    const headers = details.requestHeaders.filter((h) => !/^(origin|referer)$/i.test(h.name));
    headers.push({ name: 'Referer', value: `https://docs.google.com/document/d/${m[1]}/edit` });
    return { requestHeaders: headers };
  },
  { urls: ['https://docs.google.com/document/d/*'] },
  ['blocking', 'requestHeaders']
);

// Tam sayfa yönlendirmesi: gönderi linki /explore veya /home'a yönlenirse görüntüleyiciyi aç.
const X_URLS = ['*://x.com/*', '*://twitter.com/*', '*://mobile.x.com/*', '*://mobile.twitter.com/*', '*://www.x.com/*', '*://www.twitter.com/*'];
const REDIRECT_TARGET = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:explore|home)(?:[/?#]|$)/i;
const statusRequests = new Map(); // requestId -> gönderi URL'si

browser.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (XCache.parseStatusUrl(details.url)) {
      statusRequests.set(details.requestId, details.url);
      return {};
    }
    if (!REDIRECT_TARGET.test(details.url)) return {};

    let original = statusRequests.get(details.requestId); // sunucu tarafı 30x yönlendirmesi
    if (!original) {
      const miss = missingTabs.get(details.tabId);
      const from = details.originUrl && XCache.parseStatusUrl(details.originUrl);
      const missP = miss && XCache.parseStatusUrl(miss.url);
      if (miss && from && missP && from.id === missP.id && Date.now() - miss.at < 30000) original = miss.url;
    }
    if (!original) return {};
    statusRequests.delete(details.requestId);
    return {
      redirectUrl: browser.runtime.getURL('viewer.html') + '?blocked=1&url=' + encodeURIComponent(original)
    };
  },
  { urls: X_URLS, types: ['main_frame'] },
  ['blocking']
);

const forget = (details) => statusRequests.delete(details.requestId);
browser.webRequest.onCompleted.addListener(forget, { urls: X_URLS, types: ['main_frame'] });
browser.webRequest.onErrorOccurred.addListener(forget, { urls: X_URLS, types: ['main_frame'] });
