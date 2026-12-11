/* Arka plan: Google önbelleği sorgusu, indirme ve tam sayfa yönlendirme koruması. */
'use strict';

const linkDetailsUrl = (docId, link) =>
  `https://docs.google.com/document/d/${encodeURIComponent(docId)}/linkdetails?linkurl=${encodeURIComponent(link)}`;

async function getDocId() {
  const { docId } = await browser.storage.local.get({ docId: '' });
  return XCache.extractDocId(docId);
}

const NODOC = {
  status: 'error', code: 'nodoc',
  message: 'Kurulum gerekli: Google önbelleğini sorgulamak için ayarlardan erişebildiğiniz bir Google Docs belgesi seçin.'
};

/** Belgenin sorgu için kullanılabilir olup olmadığını dener (Google'dan geçerli bir yanıt geliyor mu). */
async function checkDoc(value) {
  const docId = XCache.extractDocId(value);
  if (!docId) return { ok: false, error: 'Bu bir Google Docs belge linki ya da kimliği gibi görünmüyor.' };
  try {
    const { resp, parsed } = await queryGoogle(docId, 'https://www.google.com/');
    if (parsed.kind === 'invalid') {
      return { ok: false, error: `Belgeye erişilemedi (HTTP ${resp.status}). Firefox'ta bu belgeyi açabilen Google hesabıyla giriş yapmış olun.` };
    }
    return { ok: true, docId };
  } catch (e) {
    return { ok: false, error: 'Google\'a bağlanılamadı: ' + e.message };
  }
}

function openSetup() {
  return browser.tabs.create({ url: browser.runtime.getURL('setup.html') }).then(() => true);
}

browser.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') openSetup();
});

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
  if (!docId) return NODOC;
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

/** Google'a sorar; Google'da kayıt yoksa ya da Google'a ulaşılamazsa yerel arşive bakar. */
async function lookupWithArchive(input) {
  const g = await lookup(input);
  let hit = null;
  try { hit = await XArchive.findLatest(input); } catch (_) { /* yok say */ }
  if (g.status === 'found') {
    if (hit) g.archivedAt = hit.savedAt;
    return g;
  }
  if (hit) {
    const rec = await XArchive.get(hit.id);
    if (rec) {
      return XArchive.asResult(rec, {
        googleNote: g.status === 'empty' ? 'Google\'da artık kayıt yok'
          : g.code === 'nodoc' ? 'Google sorgusu için kurulum gerekli' : 'Google\'a şu an ulaşılamadı'
      });
    }
  }
  return g;
}

/** Arşiv işlemleri: hata olursa {ok:false, error} döner (iki tarayıcıda da aynı biçim). */
async function archiveAction(msg) {
  try {
    switch (msg.type) {
      case 'archiveSave': return await XArchive.save(msg.result, msg.input);
      case 'archiveList': return { ok: true, items: await XArchive.list() };
      case 'archiveThumbs': return { ok: true, thumbs: await XArchive.thumbnails(msg.ids) };
      case 'archiveGet': {
        const rec = await XArchive.get(msg.id);
        return rec ? { ok: true, result: XArchive.asResult(rec) } : { ok: false, error: 'Kayıt bulunamadı.' };
      }
      case 'archiveDelete': return await XArchive.remove(msg.id);
      case 'archiveImport': {
        const results = [];
        for (const item of (msg.items || [])) {
          try { results.push(await XArchive.importRecord(item, msg.fileName)); } catch (e) { results.push({ ok: false, error: String(e.message || e) }); }
        }
        return { ok: true, results };
      }
      case 'archiveExport': return { ok: true, records: await XArchive.exportAll() };
      default: return { ok: false, error: 'Bilinmeyen işlem.' };
    }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

// İçerik betiğinin "gönderi yok" dediği sekmeler: tabId -> {url, at}
const missingTabs = new Map();

browser.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || typeof msg !== 'object') return undefined;
  if (msg.type === 'lookup') return lookupWithArchive(msg.url);
  if (msg.type === 'download') return download(msg.filename, msg.content);
  if (msg.type === 'checkDoc') return checkDoc(msg.value);
  if (msg.type === 'openSetup') return openSetup();
  if (typeof msg.type === 'string' && msg.type.startsWith('archive')) return archiveAction(msg);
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
